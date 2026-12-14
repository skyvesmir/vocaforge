-- Separate approval required. Removes ALL version protection and restores legacy access.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL statement_timeout = '30s';
LOCK TABLE public.user_data, public.card_states, public.review_logs, public.daily_stats
  IN ACCESS EXCLUSIVE MODE NOWAIT;
DO $$
DECLARE t regclass;
BEGIN
  IF EXISTS (TABLE vf_release.gate) OR to_regnamespace('vocaforge_sync_admin') IS NOT NULL
     OR to_regprocedure('public.vf_save_settings_v1(uuid,bigint,jsonb,jsonb)') IS NOT NULL THEN
    RAISE EXCEPTION 'pause and roll back definitions first';
  END IF;
  FOREACH t IN ARRAY ARRAY['public.user_data'::regclass, 'public.card_states'::regclass,
                            'public.review_logs'::regclass, 'public.daily_stats'::regclass] LOOP
    EXECUTE format('DROP POLICY vf_release_read ON %s', t);
    EXECUTE format('DROP TRIGGER vf_release_write ON %s', t);
  END LOOP;
END;
$$;
DROP FUNCTION vf_release.check_write();
DROP FUNCTION vf_release.allowed();
DROP TABLE vf_release.gate;
DROP SCHEMA vf_release;
COMMIT;
