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
for migration in "$here"/../migrations/*.sql; do
  run -f "$migration" >/dev/null
  # A new database gets the same from schema.sql: the text between BEGIN and COMMIT.
  body="$(sed -n '/^BEGIN;$/,/^COMMIT;$/p' "$migration" | sed '1d;$d')"
  if [[ "$(cat "$here/../schema.sql")" != *"$body"* ]]; then
    echo "$(basename "$migration") is not the same as in schema.sql" >&2
    exit 1
  fi
  echo "$(basename "$migration"): ok"
done
run -f "$here/helpers.sql" >/dev/null
for test in heartbeat delete_permanently keep_newest_copies phone_page; do
  PGOPTIONS='--client-min-messages=notice' run -f "$here/$test.sql" 2>&1 >/dev/null \
    | sed -n 's/^.*NOTICE:  //p; /ERROR/p; /FAILED/p'
  if [ "${PIPESTATUS[0]}" -ne 0 ]; then
    echo "SQL tests failed: $test" >&2
    exit 1
  fi
done
echo "SQL tests passed"
