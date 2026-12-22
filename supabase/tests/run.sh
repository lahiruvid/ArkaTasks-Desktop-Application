#!/usr/bin/env bash
# Runs schema.sql twice on a throwaway database, then the SQL tests.
# Needs a local Postgres 16. Uses the usual PG* variables (PGHOST, PGUSER, PGPASSWORD).
# Never point it at a real Supabase project.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
db="arkatasks_schema_test_$$"
export PGOPTIONS='--client-min-messages=warning'

createdb "$db"
trap 'dropdb --if-exists "$db"' EXIT

run() { psql -X -q -v ON_ERROR_STOP=1 -d "$db" "$@"; }
run -f "$here/stubs.sql"
run -f "$here/../schema.sql" >/dev/null
echo "schema.sql: first run ok"
run -f "$here/../schema.sql" >/dev/null
echo "schema.sql: second run ok"
PGOPTIONS='--client-min-messages=notice' run -f "$here/krossbooking.sql" 2>&1 >/dev/null \
  | sed -n 's/^.*NOTICE:  //p; /ERROR/p; /FAILED/p'
if [ "${PIPESTATUS[0]}" -ne 0 ]; then
  echo "SQL tests failed" >&2
  exit 1
fi
echo "SQL tests passed"
