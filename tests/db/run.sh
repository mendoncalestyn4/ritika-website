#!/usr/bin/env bash
# Runs the setup scripts plus the security tests on a fresh local database.
# Needs a local PostgreSQL. Usage: PGHOST=/tmp PGPORT=5432 PGUSER=postgres tests/db/run.sh
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"
here="$(cd "$(dirname "$0")" && pwd)"
root="$here/../.."
db="cabin_test_$$"
createdb "$db"
trap 'dropdb "$db"' EXIT
run() { psql -X -q -v ON_ERROR_STOP=1 -d "$db" -f "$1" >/dev/null; }
run "$here/supabase-stub.sql"
run "$root/supabase/1-setup-database.sql"
run "$root/supabase/1-setup-database.sql"   # running it twice must work
run "$root/supabase/2-setup-video-storage.sql"
run "$root/supabase/2-setup-video-storage.sql"
run "$root/supabase/4-change-passwords.sql"
run "$root/supabase/4-change-passwords.sql"
run "$root/supabase/5-email-when-she-finishes.sql"
run "$root/supabase/5-email-when-she-finishes.sql"
run "$root/supabase/6-videos-and-settings.sql"
run "$root/supabase/6-videos-and-settings.sql"
run "$root/supabase/7-body-language.sql"
run "$root/supabase/7-body-language.sql"
psql -X -q -d "$db" -f "$here/security-test.sql"
