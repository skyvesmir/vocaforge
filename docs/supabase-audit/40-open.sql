-- psql with ON_ERROR_STOP. Required vf_audience: a single UUID or the literal 'all'.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL statement_timeout = '30s';
LOCK TABLE public.user_data, public.card_states, public.review_logs, public.daily_stats
  IN ACCESS EXCLUSIVE MODE NOWAIT;
DO $$
DECLARE t regclass;
BEGIN
  IF NOT EXISTS (SELECT FROM pg_proc
      WHERE oid = 'public.vf_save_settings_v1(uuid,bigint,jsonb,jsonb)'::regprocedure
      AND position('PERFORM vf_release.allowed();' IN prosrc) > 0 AND prosecdef) THEN
    RAISE EXCEPTION 'missing gated RPC';
  END IF;
  FOREACH t IN ARRAY ARRAY['public.user_data'::regclass, 'public.card_states'::regclass,
                            'public.review_logs'::regclass, 'public.daily_stats'::regclass] LOOP
    IF NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid = t AND tgname = 'vf_release_write'
        AND tgfoid = 'vf_release.check_write()'::regprocedure AND tgenabled = 'O')
      OR NOT EXISTS (SELECT FROM pg_policy WHERE polrelid = t AND polname = 'vf_release_read'
        AND NOT polpermissive AND polcmd = '*')
      OR NOT EXISTS (SELECT FROM pg_class WHERE oid = t AND relrowsecurity AND relowner = current_user::regrole)
    THEN RAISE EXCEPTION 'missing release protection on %', t; END IF;
  END LOOP;
END;
$$;
INSERT INTO vf_release.gate VALUES (true, 'vf32-1', nullif(:'vf_audience', 'all')::uuid);
COMMIT;
