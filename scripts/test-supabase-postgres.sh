#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname -- "$0")/.."

fixture=scripts/test-supabase-postgres
audit=docs/supabase-audit
working=$(mktemp -d)
container=$(docker run --detach --rm --network none --tmpfs /var/lib/postgresql/data:rw,size=128m \
  -e POSTGRES_HOST_AUTH_METHOD=trust \
  "${VF_POSTGRES_TEST_IMAGE:-postgres:17-bookworm}")
trap 'docker rm --force "$container" >/dev/null 2>&1 || true; rm -rf "$working"' EXIT
psql() { docker exec -i "$container" psql -X -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -U postgres "$@"; }
for ((attempt = 0; attempt < 100; attempt++)); do
  if docker exec "$container" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; then break; fi
  sleep .1
done
docker exec "$container" pg_isready -h 127.0.0.1 -U postgres

psql -Atc 'SELECT version()'
psql < "$fixture/fixture.sql"
psql < "$audit/00-precheck.sql"
psql < "$fixture/plan.sql" | tee "$working/before-plan"
if grep -q 'InitPlan' "$working/before-plan"; then
  echo 'Expected baseline policy auth.uid() evaluation to remain in the scan' >&2
  exit 1
fi
psql < "$audit/10-apply.sql"
psql < "$audit/20-postcheck.sql"
psql < "$fixture/plan.sql" | tee "$working/after-plan"
grep -q 'InitPlan' "$working/after-plan"
psql < "$audit/30-backfill.sql" | tee "$working/backfill-dry-run"
grep -q '^ROLLBACK$' "$working/backfill-dry-run"
psql -c "SELECT public.vf_test_assert((SELECT count(*) FROM public.review_logs) = 1, 'dry run persisted no logs')"
psql -v vf_commit=true < "$audit/30-backfill.sql"
psql < "$fixture/backfill-check.sql"
psql -v vf_commit=true < "$audit/30-backfill.sql" | tee "$working/backfill-rerun"
[[ $(grep -c '^INSERT 0 0$' "$working/backfill-rerun") == 3 ]]
psql < "$fixture/backfill-check.sql"

expect_backfill_failure() {
  local msg=$1
  if psql -v vf_commit=true < "$audit/30-backfill.sql" > "$working/backfill-refused" 2>&1; then
    echo "Backfill wrongly committed, expected $msg" >&2
    return 1
  fi
  grep -m 1 -F "$msg" "$working/backfill-refused"
  psql < "$fixture/backfill-check.sql"
}
psql -c "UPDATE public.user_data SET data = jsonb_set(data, '{logs}', (data->'logs') || ((data->'logs')->0))"
expect_backfill_failure 'could not create unique index'
psql -c "UPDATE public.user_data SET data = jsonb_set(data, '{logs}', (data->'logs') - 3)"
psql -c "UPDATE public.user_data SET data = jsonb_set(data, '{daily,2026-02-31}', '{}'::jsonb)"
expect_backfill_failure 'date/time field value out of range'
psql -c "UPDATE public.user_data SET data = data #- '{daily,2026-02-31}'"
psql <<'SQL'
ALTER TABLE public.daily_stats ADD CONSTRAINT vf_test_reject_day CHECK (stats <> '{"reject":true}') NOT VALID;
UPDATE public.user_data
SET data = jsonb_set(jsonb_set(data, '{daily,2026-12-03}', '{"reject":true}'), '{logs}',
   (data->'logs') || '{"card_id":"partial-backfill","reviewed_at":103,"grade":3}'::jsonb);
SQL
expect_backfill_failure 'violates check constraint "vf_test_reject_day"'
psql <<'SQL'
UPDATE public.user_data SET data = jsonb_set(data #- '{daily,2026-12-03}', '{logs}', (data->'logs') - 3);
ALTER TABLE public.daily_stats DROP CONSTRAINT vf_test_reject_day;
SQL

psql < "$fixture/mixed-client.sql"

user_a=00000000-0000-0000-0000-000000000001
user_c=00000000-0000-0000-0000-000000000003

client_header() {
  printf 'BEGIN;\nSET LOCAL application_name = '\''%s'\'';\nSET LOCAL statement_timeout = '\''20s'\'';\nSET LOCAL ROLE authenticated;\nSET LOCAL request.jwt.claims = '\''{"sub":"%s"}'\'';\n' "$1" "$2"
}
wait_for_state() {
  local application=$1 predicate=$2
  for ((attempt = 0; attempt < 75; attempt++)); do
    if [[ $(psql -Atc "SELECT count(*) FROM pg_stat_activity WHERE application_name='$application' AND $predicate") == 1 ]]; then
      printf 'Observed separate connection %s with %s\n' "$application" "$predicate"
      return 0
    fi
    sleep .1
  done
  echo "Timed out waiting for $application to reach $predicate" >&2
  cat "$working/holder.log" "$working/waiter.log" >&2
  return 1
}
run_pair() {
  local name=$1 holder_sql=$2 waiter_sql=$3 expected=${4:-ok} final_action=${5:-COMMIT} auth_id=${6:-$user_a}
  local holder waiter status=0
  printf '\n=== %s ===\n' "$name"
  mkfifo "$working/holder.fifo"
  exec 7<> "$working/holder.fifo"
  psql <&7 > "$working/holder.log" 2>&1 &
  holder=$!
  client_header vf_lock_holder "$auth_id" >&7
  printf '%s\n' "$holder_sql" >&7
  wait_for_state vf_lock_holder "state='idle in transaction' AND query LIKE '%/* hold */%'"
  { client_header vf_lock_waiter "$auth_id"; printf '%s\nCOMMIT;\n' "$waiter_sql"; } | psql > "$working/waiter.log" 2>&1 &
  waiter=$!
  wait_for_state vf_lock_waiter "wait_event_type='Lock' AND EXISTS (SELECT 1 FROM pg_stat_activity AS blocker WHERE blocker.application_name='vf_lock_holder' AND blocker.pid = ANY(pg_blocking_pids(pg_stat_activity.pid)))"
  printf '%s;\n\\q\n' "$final_action" >&7
  wait "$holder"
  wait "$waiter" || status=$?
  cat "$working/holder.log" "$working/waiter.log"
  exec 7>&-
  rm "$working/holder.fifo"
  if [[ $expected == ok ]]; then [[ $status == 0 ]]; else [[ $status != 0 ]] && grep -q "ERROR:  $expected:" "$working/waiter.log"; fi
}

daily_write() {
  printf 'INSERT INTO public.daily_stats VALUES ('\''%s'\'','\''%s'\'','\''{"review":%s,"new":%s}'\'') %s /* hold */;\n' \
    "$user_a" "$1" "$2" "$3" "${4:-ON CONFLICT (user_id, day) DO UPDATE SET stats=excluded.stats}"
}
daily_update() {
  printf 'UPDATE public.daily_stats SET stats='\''{"review":%s,"new":%s}'\'' WHERE day='\''%s'\'' /* hold */;\n' "$2" "$3" "$1"
}
daily_assert() {
  psql -c "SELECT public.vf_test_assert((SELECT review = '$2' AND new_count = '$3' FROM
    (SELECT stats->>'review' AS review, stats->>'new' AS new_count FROM public.daily_stats
     WHERE user_id='$user_a' AND day='$1') AS day), '$4');"
  psql -Atc "SELECT day, stats FROM public.daily_stats WHERE user_id='$user_a' AND day='$1'"
}

if [[ ${VF_TEST_DAILY_MUTATION:-0} == 1 ]]; then
  psql -c 'ALTER TABLE public.daily_stats DISABLE TRIGGER vf_daily_guard_v1'
fi

psql -c "INSERT INTO public.daily_stats VALUES ('$user_a','2026-12-21','{\"review\":10,\"new\":2}'), ('$user_a','2026-12-22','{\"review\":10,\"new\":2}')"
run_pair 'daily UPDATE/UPDATE, A then B' "$(daily_update 2026-12-21 12 2)" "$(daily_update 2026-12-21 10 5)"
daily_assert 2026-12-21 12 5 'daily concurrent A then B preserves both maxima'
run_pair 'daily UPDATE/UPDATE, B then A' "$(daily_update 2026-12-22 10 5)" "$(daily_update 2026-12-22 12 2)"
daily_assert 2026-12-22 12 5 'daily concurrent B then A preserves both maxima'
run_pair 'daily simultaneous INSERT/UPSERT' "$(daily_write 2026-12-23 12 2 ' ')" "$(daily_write 2026-12-23 10 5)"
daily_assert 2026-12-23 12 5 'daily concurrent INSERT/UPSERT folds both snapshots'
run_pair 'old daily simultaneous INSERT/INSERT with retry' "$(daily_write 2026-12-24 12 2 ' ')" "$(daily_write 2026-12-24 10 5 ' ')" 23505
{ client_header vf_retry "$user_a"; daily_update 2026-12-24 10 5; daily_update 2026-12-24 10 5; printf 'COMMIT;\n'; } | psql
daily_assert 2026-12-24 12 5 'duplicate daily INSERT retry and resubmission idempotent'
run_pair 'daily first connection rolls back' "$(daily_write 2026-12-25 12 2 ' ')" "$(daily_write 2026-12-25 10 5)" ok ROLLBACK
daily_assert 2026-12-25 10 5 'aborted first daily commit leaves only the valid write'

run_pair 'settings first-row CAS concurrent expected version 0' \
  "SELECT public.vf_save_settings_v1('$user_c',0,NULL,'{\"limit\":250}') /* hold */;" \
  "SELECT public.vf_test_assert(public.vf_save_settings_v1('$user_c',0,NULL,'{\"limit\":150}') = '{\"applied\":false,\"version\":1,\"settings\":{\"limit\":250},\"reason\":\"conflict\"}', 'concurrent initial settings loser receives the winner');" \
  ok COMMIT "$user_c"
run_pair 'settings existing-row CAS concurrent expected version 1' \
  "SELECT public.vf_save_settings_v1('$user_c',1,'{\"limit\":250}','{\"limit\":300}') /* hold */;" \
  "SELECT public.vf_test_assert(public.vf_save_settings_v1('$user_c',1,'{\"limit\":250}','{\"limit\":200}') = '{\"applied\":false,\"version\":2,\"settings\":{\"limit\":300},\"reason\":\"conflict\"}', 'concurrent settings loser receives the new generation');" \
  ok COMMIT "$user_c"

card_write() {
  printf 'INSERT INTO public.card_states (user_id,card_id,state,reps,last_review,updated_at_ms) VALUES ('\''%s'\'','\''%s'\'','\''review'\'',%s,%s,%s) %s /* hold */;\n' \
    "$user_a" "$1" "$2" "$3" "$3" "${4:-ON CONFLICT (user_id, card_id) DO UPDATE SET reps=excluded.reps,last_review=excluded.last_review,updated_at_ms=excluded.updated_at_ms}"
}
run_pair 'card simultaneous INSERT newer then older' "$(card_write race-card 3 300 ' ')" "$(card_write race-card 9 225)"
run_pair 'card simultaneous UPSERT older then newer' "$(card_write race-card-alt 9 225)" "$(card_write race-card-alt 3 300)"
psql -c "SELECT public.vf_test_assert((SELECT count(*) FROM public.card_states WHERE card_id IN ('race-card','race-card-alt') AND updated_at_ms=300 AND reps=3)=2,
 'newer card wins both concurrent INSERT orders');"

printf '\n=== PostgreSQL deadlock rollback and retry ===\n'
psql -c "INSERT INTO public.daily_stats VALUES ('$user_a','2026-12-26','{}'), ('$user_a','2026-12-27','{}')"
mkfifo "$working/holder.fifo" "$working/waiter.fifo"
exec 7<> "$working/holder.fifo"
exec 8<> "$working/waiter.fifo"
psql <&7 > "$working/holder.log" 2>&1 &
holder=$!
psql <&8 > "$working/waiter.log" 2>&1 &
waiter=$!
client_header vf_lock_holder "$user_a" >&7
client_header vf_lock_waiter "$user_a" >&8
daily_update 2026-12-26 12 2 >&7
daily_update 2026-12-27 10 5 >&8
wait_for_state vf_lock_holder "state='idle in transaction' AND query LIKE '%/* hold */%'"
wait_for_state vf_lock_waiter "state='idle in transaction' AND query LIKE '%/* hold */%'"
daily_update 2026-12-27 12 2 >&7
wait_for_state vf_lock_holder "wait_event_type='Lock' AND EXISTS (SELECT 1 FROM pg_stat_activity AS blocker WHERE blocker.application_name='vf_lock_waiter' AND blocker.pid = ANY(pg_blocking_pids(pg_stat_activity.pid)))"
daily_update 2026-12-26 10 5 >&8
printf 'COMMIT;\n\\q\n' >&7
printf 'COMMIT;\n\\q\n' >&8
holder_status=0
waiter_status=0
wait "$holder" || holder_status=$?
wait "$waiter" || waiter_status=$?
cat "$working/holder.log" "$working/waiter.log"
exec 7>&- 8>&-
[[ $((holder_status + waiter_status)) == 3 ]]
grep -q 'ERROR:  40P01:' "$working/holder.log" "$working/waiter.log"
if [[ $holder_status == 0 ]]; then
  deadlock_review=12 deadlock_new=2 retry_review=10 retry_new=5
else
  deadlock_review=10 deadlock_new=5 retry_review=12 retry_new=2
fi
daily_assert 2026-12-26 "$deadlock_review" "$deadlock_new" 'deadlock victim rolled back its first day'
daily_assert 2026-12-27 "$deadlock_review" "$deadlock_new" 'deadlock survivor committed its second day'
{ client_header vf_retry "$user_a";
  daily_update 2026-12-26 "$retry_review" "$retry_new";
  daily_update 2026-12-27 "$retry_review" "$retry_new";
  printf 'COMMIT;\n'; } | psql
daily_assert 2026-12-26 12 5 'deadlock retry restores first day maximum'
daily_assert 2026-12-27 12 5 'deadlock retry restores second day maximum'

psql < "$fixture/reconnect.sql"
node "$fixture/daily-parity.mjs" | psql
psql < "$audit/90-rollback.sql"
psql < "$fixture/rollback-check.sql"
psql < "$audit/10-apply.sql"
psql <<'SQL'
BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001"}';
SELECT public.vf_test_assert(public.vf_save_settings_v1('00000000-0000-0000-0000-000000000001',0,'{"limit":100}','{"limit":150}') =
  '{"applied":false,"version":0,"settings":{"limit":250},"reason":"conflict"}',
  'settings snapshot rejects stale version 0 after schema reapplication');
ROLLBACK;
SQL
psql < "$audit/90-rollback.sql"
psql < "$fixture/rollback-check.sql"
printf '\nPASS isolated PostgreSQL sync regression\n'
