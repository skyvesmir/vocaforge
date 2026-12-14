#!/usr/bin/env bash
# Synthetic only. No host ports, external DB parameters or real credentials.
set -euo pipefail
cd "$(dirname "$0")/.."
audit=docs/supabase-audit
fixture=scripts/test-supabase-postgres
cleanup() {
  for id in "${api:-}" "${pg:-}"; do
    if [[ -n "$id" ]]; then docker rm -f "$id" >/dev/null || true; fi
  done
}
trap cleanup EXIT
pg=$(docker run -d --rm --network none --tmpfs /var/lib/postgresql/data:rw,size=192m \
  --tmpfs /tmp:rw,size=32m -v "$(command -v node):/node:ro" \
  -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17-bookworm)
for i in {1..100}; do
  if docker exec "$pg" pg_isready -h 127.0.0.1 -U postgres >/dev/null; then break; fi
  sleep .1
done
sql() { docker exec -i "$pg" psql -X -q -v ON_ERROR_STOP=1 -U postgres "$@"; }
compare_rows() {
  for t in user_data card_states review_logs daily_stats; do
    sql -At -d "$1" -c "SELECT '$t', to_jsonb(r) FROM public.$t r ORDER BY 2"
  done | sha256sum
}
rest() { docker exec -i "$pg" /node --input-type=module - "$1" <scripts/test-release-rest.mjs; }
start_api() {
  api=$(docker run -d --rm --network "container:$pg" \
    -e PGRST_DB_URI=postgres://authenticator@127.0.0.1/postgres -e PGRST_DB_ANON_ROLE=anon \
    -e PGRST_JWT_SECRET=synthetic-loopback-only-key-for-vocaforge postgrest/postgrest:v13.0.7)
}
sql < "$fixture/fixture.sql"
sql <<'SQL'
CREATE ROLE authenticator NOINHERIT LOGIN;
GRANT anon, authenticated TO authenticator;
SQL
sql < "$audit/05-freeze.sql"
start_api
rest before
docker exec "$pg" pg_dump -U postgres -Fc -f /tmp/frozen.dump postgres
docker exec "$pg" pg_restore -l /tmp/frozen.dump >/dev/null
docker exec "$pg" createdb -U postgres restored
docker exec "$pg" pg_restore -U postgres --exit-on-error -d restored /tmp/frozen.dump
original=$(compare_rows postgres)
restored=$(compare_rows restored)
[[ "$original" == "$restored" ]]
echo "PASS restored four tables $original"
schema_hash() {
  docker exec "$pg" pg_dump -U postgres --schema-only "$1" | grep -Ev '^\\(un)?restrict ' | sha256sum
}
baseline=$(schema_hash postgres)
copy=$(schema_hash restored)
[[ "$baseline" == "$copy" ]]
echo "PASS restored definitions, grants and RLS $baseline"
node "$audit/gated-apply.mjs" | sql
docker rm -f "$api" >/dev/null
start_api
rest frozen
sql < "$audit/20-postcheck.sql" >/dev/null
sql < "$audit/30-backfill.sql" >/dev/null
sql -v vf_commit=true < "$audit/30-backfill.sql" >/dev/null
sql < "$audit/30-backfill.sql" >/dev/null
sql < "$fixture/backfill-check.sql" >/dev/null
if sql < "$audit/95-unfreeze-legacy.sql"; then exit 1; fi
sql -v vf_audience=00000000-0000-0000-0000-000000000001 < "$audit/40-open.sql"
rest pilot
if sql <<'SQL'
SET ROLE authenticated;
SET request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001"}';
SET request.headers = '{"x-vf-release":"vf32-1"}';
UPDATE public.card_states SET reps = 1;
SQL
then exit 1; fi
sql < "$audit/50-pause.sql"
rest paused
sql -v vf_audience=all < "$audit/40-open.sql"
rest all
sql < "$audit/50-pause.sql"
rest paused
sql < "$audit/90-rollback.sql"
rest rollback
if sql -v vf_audience=all < "$audit/40-open.sql"; then exit 1; fi
sql < "$audit/95-unfreeze-legacy.sql"
sql < "$fixture/rollback-check.sql" >/dev/null
