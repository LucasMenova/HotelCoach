#!/usr/bin/env bash
# Executa SQL no banco local de validação como o gerente demo autenticado
# (auth.uid() = 07e6b10e-…, membro de hc-demo-01), em transação com ROLLBACK.
#   scripts/db-local/rpc.sh "select my_rpc('hc-demo-01');"
# Rode scripts/db-local/check-migrations.sh antes (recria o banco mh_check).
set -euo pipefail
export PGHOST="${PGHOST:-/home/postgres/mhdb}" PGPORT="${PGPORT:-54329}" PGUSER="${PGUSER:-postgres}"
DB="${MH_CHECK_DB:-mh_check}"
psql -v ON_ERROR_STOP=1 -d "$DB" <<SQL
BEGIN;
SELECT set_config('request.jwt.claims', '{"sub":"07e6b10e-b0a3-49e9-b570-107a0aa93ba1","role":"authenticated","email":"lucas@hotelcoach.dev"}', true);
SET LOCAL ROLE authenticated;
$1
ROLLBACK;
SQL
