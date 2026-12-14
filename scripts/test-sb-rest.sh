#!/usr/bin/env bash
# One private loopback namespace. No host ports, existing databases or real identities.
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
cleanup() {
  for id in "${node_id:-}" "${api:-}" "${pg:-}"; do
    if [[ -n "$id" ]]; then docker rm -f "$id" >/dev/null || true; fi
  done
  rm -rf "$tmp"
}
trap cleanup EXIT
npm install --prefix "$tmp" --no-audit --no-fund --ignore-scripts @supabase/postgrest-js@2.120.0
pg=$(docker run -d --rm --network none --tmpfs /var/lib/postgresql/data:rw,size=128m -v "$(command -v node):/node:ro" -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17-bookworm)
for i in {1..100}; do
  if docker exec "$pg" pg_isready -h 127.0.0.1 -U postgres >/dev/null; then break; fi
  sleep .1
done
sql() { docker exec -i "$pg" psql -X -v ON_ERROR_STOP=1 -U postgres; }
sql < scripts/test-supabase-postgres/fixture.sql
sql <<'SQL'
INSERT INTO public.card_states(user_id,card_id,updated_at_ms,last_review,state,reps) VALUES
('00000000-0000-0000-0000-000000000004','legacy-null',NULL,300,'review',3);
SQL
sql < docs/supabase-audit/10-apply.sql
sql <<'SQL'
CREATE ROLE vf_api NOINHERIT LOGIN;
GRANT anon, authenticated TO vf_api;
SQL
api=$(docker run -d --rm --network "container:$pg" \
  -e PGRST_DB_MAX_ROWS=1 -e PGRST_DB_URI=postgres://vf_api@127.0.0.1/postgres -e PGRST_DB_ANON_ROLE=anon \
  -e PGRST_JWT_SECRET=synthetic-loopback-only-key-for-vocaforge postgrest/postgrest:v13.0.7)
cp public/static/{fsrs,store,outbox,supabase-auth,cloud-sync}.js scripts/test-sb-rest.mjs "$tmp/"
docker cp "$tmp/." "$pg:/test"
docker exec -w /test "$pg" /node test-sb-rest.mjs || { docker logs "$api"; exit 1; }
