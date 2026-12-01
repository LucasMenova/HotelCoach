#!/usr/bin/env bash
# Prova executável do endurecimento de segurança (migration 115).
#
#   scripts/db-local/security-check.sh            # usa o banco já montado
#   scripts/db-local/security-check.sh --rebuild  # recria o banco antes
#
# Variáveis: MH_CHECK_DB (default mh_sec), MH_BASE_MAX (106), MH_INCLUDE ("115")
#            só valem com --rebuild. MH_SKIP_REST=1 pula a parte HTTP.
#
# 1) aplica fixtures LOCAIS de personas (scripts/db-local/fixtures/security-personas.sql);
# 2) SQL: cada teste roda como o PostgREST roda uma requisição (SET ROLE
#    anon|authenticated + request.jwt.claims da persona), tudo em ROLLBACK;
# 3) REST: sobe o mini-supabase numa porta própria e faz as mesmas tentativas
#    por HTTP (GET /rest/v1/…, POST /rest/v1/rpc/…) com JWTs de cada persona.
# Sai com código 1 se qualquer verificação falhar.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
export PGHOST="${PGHOST:-/home/postgres/mhdb}" PGPORT="${PGPORT:-54329}" PGUSER="${PGUSER:-postgres}"
DB="${MH_CHECK_DB:-mh_sec}"
REST_PORT="${MH_SEC_REST_PORT:-54398}"

if [ "${1:-}" = "--rebuild" ]; then
  MH_CHECK_DB="$DB" MH_BASE_MAX="${MH_BASE_MAX:-106}" MH_INCLUDE="${MH_INCLUDE:-115}" \
    "$ROOT/scripts/db-local/check-migrations.sh" || exit 2
fi

psql -X -q -v ON_ERROR_STOP=1 -d "$DB" -f "$ROOT/scripts/db-local/fixtures/security-personas.sql" >/dev/null \
  || { echo "fixtures falharam"; exit 2; }

fail=0
total=0

echo "── SQL · papéis do PostgREST por persona (banco $DB)"
sql_out="$(psql -X -q -v ON_ERROR_STOP=1 -d "$DB" -f "$ROOT/scripts/db-local/security-check.sql" 2>&1)" \
  || { echo "$sql_out" | tail -20; echo "security-check.sql abortou"; exit 2; }
echo "$sql_out" | grep -E '^(✓|✗)'
sql_total=$(echo "$sql_out" | sed -n 's/^SQL_CHECK total=\([0-9]*\) fail=\([0-9]*\)$/\1/p')
sql_fail=$(echo "$sql_out" | sed -n 's/^SQL_CHECK total=\([0-9]*\) fail=\([0-9]*\)$/\2/p')
total=$((total + ${sql_total:-0}))
fail=$((fail + ${sql_fail:-1}))

if [ "${MH_SKIP_REST:-}" != "1" ]; then
  echo
  echo "── REST · mini-supabase em :$REST_PORT (mesmo banco)"
  MINI_SUPABASE_PORT="$REST_PORT" MH_CHECK_DB="$DB" node "$ROOT/scripts/db-local/mini-supabase.mjs" >/dev/null 2>&1 &
  srv=$!
  trap 'kill $srv 2>/dev/null' EXIT
  for _ in $(seq 1 50); do
    curl -s -o /dev/null "http://localhost:$REST_PORT/auth/v1/settings" && break
    sleep 0.1
  done

  b64url() { printf '%s' "$1" | base64 -w0 | tr '+/' '-_' | tr -d '='; }
  jwt() { echo "$(b64url '{"alg":"HS256","typ":"JWT"}').$(b64url "$1").local"; }
  T_STAFF=$(jwt '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated","app_metadata":{"role":"staff"}}')
  T_MGR02=$(jwt '{"sub":"aaaaaaaa-0000-4000-8000-000000000002","role":"authenticated","app_metadata":{"role":"manager"}}')
  T_MGR01=$(jwt '{"sub":"07e6b10e-b0a3-49e9-b570-107a0aa93ba1","role":"authenticated","app_metadata":{"role":"manager"}}')
  T_ADMIN=$(jwt '{"sub":"07e6b10e-b0a3-49e9-b570-107a0aa93ba1","role":"authenticated","app_metadata":{"role":"manager","admin_access":true}}')
  T_ANON="local-anon"

  # rest <nome> <token> <método> <caminho> <corpo|-> <status esperado> [<trecho esperado no corpo>]
  rest() {
    local name="$1" tok="$2" method="$3" path="$4" body="$5" want="$6" grepfor="${7:-}"
    local out code resp args=(-s -X "$method" -H "Authorization: Bearer $tok" -H "Content-Type: application/json")
    [ "$body" != "-" ] && args+=(--data "$body")
    out="$(curl "${args[@]}" -w $'\n%{http_code}' "http://localhost:$REST_PORT$path")"
    code="${out##*$'\n'}"
    resp="${out%$'\n'*}"
    total=$((total + 1))
    if [ "$code" = "$want" ] && { [ -z "$grepfor" ] || printf '%s' "$resp" | grep -qF -- "$grepfor"; }; then
      echo "✓ [REST] $name — $method $path → $code"
    else
      fail=$((fail + 1))
      echo "✗ [REST] $name — $method $path → $code (esperado $want${grepfor:+ com '$grepfor'}) · ${resp:0:160}"
    fi
  }

  rest "anon não lê secrets de integração"        "$T_ANON"  GET  "/rest/v1/property_integrations?select=secrets" - 403
  rest "anon não lê perfis"                       "$T_ANON"  GET  "/rest/v1/profiles?select=id,email" - 403
  rest "anon não lê dashboard admin"              "$T_ANON"  POST "/rest/v1/rpc/admin_health_snapshot" '{}' 403
  rest "anon não lê event_log global"             "$T_ANON"  POST "/rest/v1/rpc/admin_recent_events" '{"p_limit":5}' 403
  rest "anon não dispara cron"                    "$T_ANON"  POST "/rest/v1/rpc/call_platform_cron" '{"job_name":"monthly-digest"}' 403
  rest "anon não usa o console SQL"               "$T_ANON"  POST "/rest/v1/rpc/admin_run_query" '{"p_sql":"select secrets from property_integrations"}' 403
  rest "staff não lê PIN do MyAllocator"          "$T_STAFF" GET  "/rest/v1/channel_connections?select=credentials" - 403
  rest "staff não lê despesas"                    "$T_STAFF" GET  "/rest/v1/expenses?select=id" - 200 '[]'
  rest "staff não vira admin"                     "$T_STAFF" PATCH "/rest/v1/profiles?id=eq.sec-staff-01" '{"is_admin":true}' 403
  rest "staff não aprova compra"                  "$T_STAFF" PATCH "/rest/v1/purchase_approvals?id=eq.sec-pa-01" '{"status":"approved"}' 204
  rest "staff não grava pagamento"                "$T_STAFF" POST "/rest/v1/payments" '{"id":"sec-rest-pay","property_id":"hc-demo-01","amount":10}' 403
  rest "staff não usa o console SQL"              "$T_STAFF" POST "/rest/v1/rpc/admin_run_query" '{"p_sql":"select 1"}' 200 '"42501"'
  rest "gerente não lê secrets de integração"     "$T_MGR01" GET  "/rest/v1/property_integrations?select=secrets" - 403
  rest "gerente lê integração sem segredo (+)"    "$T_MGR01" GET  "/rest/v1/property_integrations?select=kind,provider&kind=eq.payments" - 200 '"payments"'
  rest "gerente não lê PIN do MyAllocator"        "$T_MGR01" GET  "/rest/v1/channel_connections?select=credentials&id=eq.sec-cc-01" - 403
  rest "is_admin sem admin_access não usa console" "$T_MGR01" POST "/rest/v1/rpc/admin_run_query" '{"p_sql":"select 1"}' 200 '"42501"'
  rest "admin: console não lê secrets"            "$T_ADMIN" POST "/rest/v1/rpc/admin_run_query" '{"p_sql":"select secrets from property_integrations"}' 200 '"42501"'
  rest "admin: console não lê credenciais"        "$T_ADMIN" POST "/rest/v1/rpc/admin_run_query" '{"p_sql":"select credentials from channel_connections"}' 200 '"42501"'
  rest "admin: console não lê vault"              "$T_ADMIN" POST "/rest/v1/rpc/admin_run_query" '{"p_sql":"select * from vault.decrypted_secrets"}' 200 '"42501"'
  rest "admin: console não lê auth.users"         "$T_ADMIN" POST "/rest/v1/rpc/admin_run_query" '{"p_sql":"select encrypted_password from auth.users"}' 200 '"42501"'
  rest "admin: console não escreve"               "$T_ADMIN" POST "/rest/v1/rpc/admin_run_query" "{\"p_sql\":\"select submit_pre_checkin('sec-token-precheckin-0001', '{}')\"}" 200 '"25006"'
  rest "admin: console lê o resto (+)"            "$T_ADMIN" POST "/rest/v1/rpc/admin_run_query" '{"p_sql":"select kind, provider from property_integrations where property_id = '"'"'hc-demo-01'"'"' order by kind"}' 200 '"channel_manager"'
  rest "outro hotel não lê despesas"              "$T_MGR02" GET  "/rest/v1/expenses?select=id&property_id=eq.hc-demo-01" - 200 '[]'
  rest "outro hotel não lê conexões"              "$T_MGR02" GET  "/rest/v1/channel_connections?select=id&property_id=eq.hc-demo-01" - 200 '[]'
  rest "outro hotel não lista integrações"        "$T_MGR02" POST "/rest/v1/rpc/integration_list" '{"p_property_id":"hc-demo-01"}' 403

  # Efeito colateral: nada do que foi negado mudou o banco.
  state="$(psql -X -At -d "$DB" -c "select (select status from purchase_approvals where id='sec-pa-01') || '|' || (select is_admin from profiles where id='sec-staff-01')::text || '|' || (select count(*) from payments where id='sec-rest-pay')::text")"
  total=$((total + 1))
  if [ "$state" = "pending|false|0" ]; then
    echo "✓ [REST] tentativas negadas não alteraram o banco — compra=pending is_admin=false pagamento=0"
  else
    fail=$((fail + 1)); echo "✗ [REST] estado alterado: $state"
  fi
  audit="$(psql -X -At -d "$DB" -c "select count(*) from sec_admin_sql_audit where created_at > now() - interval '5 minutes'")"
  total=$((total + 1))
  if [ "${audit:-0}" -ge 8 ]; then
    echo "✓ [REST] console auditado no banco — $audit execuções registradas"
  else
    fail=$((fail + 1)); echo "✗ [REST] auditoria do console: $audit linhas"
  fi
fi

echo
echo "SECURITY_CHECK total=$total fail=$fail"
[ "$fail" -eq 0 ]
