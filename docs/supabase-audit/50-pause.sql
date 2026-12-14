-- Idempotent. Check COMMIT before assuming traffic is blocked.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL statement_timeout = '30s';
LOCK TABLE public.user_data, public.card_states, public.review_logs, public.daily_stats
  IN ACCESS EXCLUSIVE MODE NOWAIT;
DELETE FROM vf_release.gate;
COMMIT;
