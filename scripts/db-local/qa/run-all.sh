#!/usr/bin/env bash
# Suíte QA de integração e segurança (Mobius Hotel) — banco local descartável.
#
#   scripts/db-local/qa/run-all.sh                 # recria o banco e roda tudo
#   MH_QA_SKIP_APP=1 scripts/db-local/qa/run-all.sh   # só SQL + REST (sem next dev)
#   MH_QA_NO_REBUILD=1 …                           # reaproveita o banco atual
#
# Variáveis:
#   MH_CHECK_DB    banco (default mh_qa_full)          MH_BASE_MAX  (default 120)
#   MH_INCLUDE     migrations extras (default "122")  ex.: "121 122"
#   MH_QA_REST_PORT mini-supabase (default 54397)     MH_QA_APP_PORT next dev (default 3200)
#   MH_QA_SKIP_APP=1  pula rotas HTTP do Next e Playwright
#   MH_QA_SKIP_SWEEP=1 pula a varredura de todas as rotas (mais rápida)
#
# Passos: check-migrations → fixtures de personas (security-check) →
#   01 inventário de schema · 02 matriz de isolamento · 03 matriz de RPCs ·
#   04 integração entre módulos · 05 injeção/escalonamento (SQL, ROLLBACK)
#   → REST no mini-supabase → rotas HTTP do Next + XSS (Playwright).
# Imprime ✓/✗ e o veredito; sai 1 se algo falhar. Nunca aponta para produção.
set -uo pipefail
QA_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$QA_DIR/../../.." && pwd)"
export PGHOST="${PGHOST:-/home/postgres/mhdb}" PGPORT="${PGPORT:-54329}" PGUSER="${PGUSER:-postgres}"
export MH_CHECK_DB="${MH_CHECK_DB:-mh_qa_full}"
DB="$MH_CHECK_DB"
REST_PORT="${MH_QA_REST_PORT:-54397}"
APP_PORT="${MH_QA_APP_PORT:-3200}"
CRON_SECRET_QA="qa-cron-secret-$(date +%s)"
OUT="$QA_DIR/out"; mkdir -p "$OUT"

case "$PGHOST" in /*|localhost|127.0.0.1) ;; *) echo "PGHOST=$PGHOST não é local — recusado."; exit 2 ;; esac

total=0; fail=0
declare -a SUMMARY
add_counts() { # <rótulo> <arquivo de saída>
  local label="$1" file="$2" t f
  t=$(sed -n 's/^.*QA_CHECK total=\([0-9]*\) fail=\([0-9]*\).*$/\1/p' "$file" | tail -1)
  f=$(sed -n 's/^.*QA_CHECK total=\([0-9]*\) fail=\([0-9]*\).*$/\2/p' "$file" | tail -1)
  if [ -z "$t" ]; then t=0; f=1; echo "✗ [$label] abortou — ver $file"; tail -5 "$file"; fi
  total=$((total + t)); fail=$((fail + f))
  SUMMARY+=("$(printf '%-28s %4s checks · %3s falhas' "$label" "$t" "$f")")
}

if [ "${MH_QA_NO_REBUILD:-}" != "1" ]; then
  echo "── Banco $DB · migrations ≤ ${MH_BASE_MAX:-120} + [${MH_INCLUDE-122}]"
  MH_BASE_MAX="${MH_BASE_MAX:-120}" MH_INCLUDE="${MH_INCLUDE-122}" "$ROOT/scripts/db-local/check-migrations.sh" || exit 2
fi
psql -X -q -v ON_ERROR_STOP=1 -d "$DB" -f "$ROOT/scripts/db-local/fixtures/security-personas.sql" >/dev/null || { echo "fixtures falharam"; exit 2; }

for f in 01-schema-inventory 02-isolation-matrix 03-rpc-matrix 04-integration 05-injection; do
  echo; echo "── SQL · $f"
  psql -X -q -d "$DB" -v qa_dir="$QA_DIR" -f "$QA_DIR/$f.sql" > "$OUT/$f.txt" 2>&1
  grep -E '^(✓|✗|·)' "$OUT/$f.txt"
  add_counts "SQL $f" "$OUT/$f.txt"
done

# Matriz de schema em TSV (gerada do catálogo) para o relatório
psql -X -q -d "$DB" -A -F $'\t' -c "
  SELECT c.relname AS tabela, c.relrowsecurity AS rls,
         EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'property_id' AND NOT a.attisdropped) AS tem_property_id,
         (SELECT count(*) FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname AND NOT p.roles @> '{mh_sql_console}') AS policies,
         coalesce((SELECT bool_or(coalesce(p.qual, '') || coalesce(p.with_check, '') ~ '(user_property_ids|sec_property_ids_with_role|user_role_for|pms_|sec_|staff_is_self)')
                     FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname AND NOT p.roles @> '{mh_sql_console}'), false) AS escopo_por_propriedade,
         has_table_privilege('anon', c.oid, 'SELECT') AS anon_select,
         EXISTS (SELECT 1 FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0]
                  WHERE i.indrelid = c.oid AND a.attname = 'property_id') AS indice_property_id
    FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') ORDER BY 1" > "$OUT/schema-matrix.tsv"

srv=""; app=""
cleanup() { [ -n "$app" ] && kill "$app" 2>/dev/null; [ -n "$srv" ] && kill "$srv" 2>/dev/null; pkill -f "next dev -p $APP_PORT" 2>/dev/null; true; }
trap cleanup EXIT

echo; echo "── REST · mini-supabase em :$REST_PORT"
MINI_SUPABASE_PORT="$REST_PORT" MH_CHECK_DB="$DB" node "$ROOT/scripts/db-local/mini-supabase.mjs" > "$OUT/mini.log" 2>&1 &
srv=$!
for _ in $(seq 1 50); do curl -s -o /dev/null "http://localhost:$REST_PORT/auth/v1/settings" && break; sleep 0.2; done
MINI_URL="http://localhost:$REST_PORT" node "$QA_DIR/rest-checks.mjs" > "$OUT/rest.txt" 2>&1
grep -E '^(✓|✗)' "$OUT/rest.txt" | grep -E '^✗|embed|colunas|filtros|rpc|estado'
echo "   (linhas ✓ por tabela/módulo em $OUT/rest.txt)"
add_counts "REST mini-supabase" "$OUT/rest.txt"

if [ "${MH_QA_SKIP_APP:-}" != "1" ]; then
  echo; echo "── HTTP · next dev em :$APP_PORT (VERCEL_ENV=preview: webhooks exigem assinatura)"
  ( cd "$ROOT" && NEXT_PUBLIC_SUPABASE_URL="http://localhost:$REST_PORT" NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=local-anon \
      SUPABASE_SECRET_KEY=local-service CRON_SECRET="$CRON_SECRET_QA" VERCEL_ENV=preview \
      MYALLOCATOR_VENDOR_PASSWORD=qa-vendor-secret CHANNEX_WEBHOOK_TOKEN=qa-channex-token NEXT_TELEMETRY_DISABLED=1 \
      exec npx next dev -p "$APP_PORT" ) > "$OUT/next.log" 2>&1 &
  app=$!
  for _ in $(seq 1 120); do curl -s -o /dev/null "http://localhost:$APP_PORT/api/push/vapid-public-key" && break; sleep 1; done
  APP_URL="http://localhost:$APP_PORT" MINI_URL="http://localhost:$REST_PORT" CRON_SECRET="$CRON_SECRET_QA" \
    QA_SKIP_SWEEP="${MH_QA_SKIP_SWEEP:-}" node "$QA_DIR/http-checks.mjs" > "$OUT/http.txt" 2>&1
  grep -E '^(✓|✗)' "$OUT/http.txt" | grep -v 'varredura' ; grep -E '^✗.*varredura' "$OUT/http.txt"
  echo "   (varredura completa em $OUT/http.txt)"
  add_counts "HTTP rotas Next" "$OUT/http.txt"
  echo; echo "── XSS armazenado · Playwright"
  APP_URL="http://localhost:$APP_PORT" MINI_URL="http://localhost:$REST_PORT" node "$QA_DIR/xss-check.mjs" > "$OUT/xss.txt" 2>&1
  grep -E '^(✓|✗)' "$OUT/xss.txt"
  add_counts "XSS Playwright" "$OUT/xss.txt"
  echo; echo "── grep: dangerouslySetInnerHTML com dado de usuário"
  n_all=$(grep -rn "dangerouslySetInnerHTML" "$ROOT/src" "$ROOT/admin/src" --include=*.tsx 2>/dev/null | wc -l)
  total=$((total + 1)); g_fail=0
  if grep -rn -A3 "dangerouslySetInnerHTML" "$ROOT/src" "$ROOT/admin/src" --include=*.tsx 2>/dev/null | grep -E "__html: *[a-zA-Z_]+[.(\[]" | grep -vq "BOOT_SCRIPT"; then
    fail=$((fail + 1)); g_fail=1; echo "✗ dangerouslySetInnerHTML recebe variável — revisar"
  else
    echo "✓ $n_all usos de dangerouslySetInnerHTML, todos com conteúdo estático (CSS/JS fixo)"
  fi
  SUMMARY+=("$(printf '%-28s %4s checks · %3s falhas' "grep innerHTML" 1 "$g_fail")")
fi

echo
echo "════════ Resumo"
for s in "${SUMMARY[@]}"; do echo "  $s"; done
echo "QA_RUN_ALL total=$total fail=$fail"
if [ "$fail" -eq 0 ]; then echo "VEREDITO: ✓ verde"; else echo "VEREDITO: ✗ $fail falha(s) — ver $OUT/*.txt"; fi
[ "$fail" -eq 0 ]
