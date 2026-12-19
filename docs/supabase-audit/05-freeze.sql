-- Owner only, before 10. Keep the gateway closed until verification completes.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL statement_timeout = '30s';
LOCK TABLE public.user_data, public.card_states, public.review_logs, public.daily_stats
  IN ACCESS EXCLUSIVE MODE NOWAIT;
CREATE SCHEMA vf_release;
REVOKE ALL ON SCHEMA vf_release FROM PUBLIC, anon, authenticated, service_role;
CREATE TABLE vf_release.gate (
  singleton boolean PRIMARY KEY CHECK (singleton),
  release text NOT NULL CHECK (release = 'vf32-1'),
  pilot uuid
);
REVOKE ALL ON vf_release.gate FROM PUBLIC, anon, authenticated, service_role;

-- Called by stored policies (no client schema USAGE), the trigger and the gated RPC.
CREATE FUNCTION vf_release.allowed() RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF session_user = 'authenticator' AND current_setting('role') = 'authenticated'
    AND auth.uid() IS NOT NULL AND EXISTS (
      SELECT FROM vf_release.gate
      WHERE release = (nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-vf-release')
        AND (pilot IS NULL OR pilot = auth.uid())
    ) THEN RETURN true; END IF;
  RAISE EXCEPTION 'sync paused or client update required' USING ERRCODE = '42501';
END;
$$;
REVOKE ALL ON FUNCTION vf_release.allowed() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION vf_release.allowed() TO anon, authenticated;

-- Check even zero-row updates and TRUNCATE. Owner's direct migration session only.
CREATE FUNCTION vf_release.check_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF session_user <> current_user OR current_setting('role') NOT IN ('none', current_user::text) THEN
    PERFORM vf_release.allowed();
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION vf_release.check_write() FROM PUBLIC, anon, authenticated, service_role;

DO $$
DECLARE t regclass;
BEGIN
  FOREACH t IN ARRAY ARRAY['public.user_data'::regclass, 'public.card_states'::regclass,
                            'public.review_logs'::regclass, 'public.daily_stats'::regclass] LOOP
    IF NOT EXISTS (SELECT FROM pg_class WHERE oid = t AND relowner = current_user::regrole AND relrowsecurity) THEN
      RAISE EXCEPTION 'check table ownership and RLS on %', t;
    END IF;
    EXECUTE format('CREATE TRIGGER vf_release_write BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE
      ON %s FOR EACH STATEMENT EXECUTE FUNCTION vf_release.check_write()', t);
    EXECUTE format('CREATE POLICY vf_release_read ON %s AS RESTRICTIVE FOR ALL
      USING ((SELECT vf_release.allowed())) WITH CHECK ((SELECT vf_release.allowed()))', t);
  END LOOP;
END;
$$;
COMMIT;
