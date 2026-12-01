#!/usr/bin/env bash
# Valida supabase/migrations em um Postgres 16 local descartável.
#   PGHOST/PGPORT apontam para um cluster local (default socket /home/postgres/mhdb:54329).
#   Uso: scripts/db-local/check-migrations.sh
#   Variáveis:
#     MH_CHECK_DB=nome    database descartável (default mh_check). Agentes em
#                         paralelo DEVEM usar nomes distintos.
#     MH_BASE_MAX=105     aplica só migrations com número <= este…
#     MH_INCLUDE="106 110" …mais estes números (ignora trabalho alheio em andamento)
# Recria o database `mh_check`, aplica o stub do Supabase e todas as
# migrations em ordem, parando na primeira que falhar.
#
# Limitação conhecida: parte dos dados-base (room_types, rooms, rate_plans,
# guests…) vem dos seeds TypeScript (scripts/seeds/*.ts, via API), não de
# migrations. Por isso as migrations rodam com session_replication_role =
# replica: FKs não são checadas, mas DDL, tipos, NOT NULL, CHECK, UNIQUE e
# a compilação de funções são. Use scripts/db-local/smoke-rpcs.sql para
# executar RPCs (plpgsql só falha em runtime).
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
export PGOPTIONS="${PGOPTIONS:--c session_replication_role=replica}"
export PGHOST="${PGHOST:-/home/postgres/mhdb}" PGPORT="${PGPORT:-54329}" PGUSER="${PGUSER:-postgres}"
DB="${MH_CHECK_DB:-mh_check}"
PGOPTIONS= psql -q -d postgres -c "DROP DATABASE IF EXISTS $DB WITH (FORCE);" -c "CREATE DATABASE $DB;" >/dev/null
psql -q -v ON_ERROR_STOP=1 -d "$DB" -f "$ROOT/scripts/db-local/supabase-stub.sql" >/dev/null 2>&1 || { echo "stub falhou"; exit 2; }
ok=0
for f in "$ROOT"/supabase/migrations/*.sql; do
  name="$(basename "$f")"
  num="${name%%_*}"
  if [ -n "${MH_BASE_MAX:-}" ]; then
    n=$((10#$num))
    if [ "$n" -gt "$MH_BASE_MAX" ] && [[ " ${MH_INCLUDE:-} " != *" $n "* ]]; then continue; fi
  fi
  fixture="$ROOT/scripts/db-local/fixtures/before-$num.sql"
  if [ -f "$fixture" ]; then
    psql -q -v ON_ERROR_STOP=1 -d "$DB" -f "$fixture" >/dev/null 2>&1 || { echo "fixture before-$num falhou"; psql -v ON_ERROR_STOP=1 -d "$DB" -f "$fixture" 2>&1 | grep ERROR | head -3; exit 1; }
  fi
  if out=$(psql -q -v ON_ERROR_STOP=1 -d "$DB" -f "$f" 2>&1); then
    ok=$((ok+1))
  else
    echo "✗ $name"; echo "$out" | grep -E "ERROR|LINE|DETAIL|HINT" | head -8
    echo "aplicadas com sucesso antes da falha: $ok"; exit 1
  fi
done
echo "✓ $ok migrations aplicadas sem erro em Postgres $(psql -tAc 'show server_version' -d "$DB")"
