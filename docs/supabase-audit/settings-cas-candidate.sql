-- SB-04 REVIEW CANDIDATE. Requires client changes and mixed-version tests.
-- Compare-and-set the exact server settings/version last observed by the client.
-- Never send/overwrite the legacy cards/logs/daily/seen snapshot for a settings edit.
-- Existing rows only in this prototype; new account initialization is a separate test gate.
BEGIN;
CREATE FUNCTION public.vf_save_settings_v1(
 p_expected_stamp bigint, p_expected_settings jsonb,
 p_new_stamp bigint, p_new_settings jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog
AS $fn$
DECLARE
 uid uuid := (SELECT auth.uid());
 cur public.user_data%ROWTYPE;
BEGIN
 IF uid IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_new_settings) IS DISTINCT FROM 'object' OR p_new_stamp IS NULL OR p_new_stamp<=0 THEN
   RAISE EXCEPTION 'invalid settings update' USING ERRCODE='22023';
 END IF;
 SELECT * INTO cur FROM public.user_data WHERE user_id=uid FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('applied',false,'reason','missing-row'); END IF;
 IF jsonb_typeof(cur.data) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'invalid existing backup' USING ERRCODE='22023'; END IF;
 IF cur.updated_at_ms IS DISTINCT FROM p_expected_stamp OR cur.data->'settings' IS DISTINCT FROM p_expected_settings
    OR (cur.updated_at_ms IS NOT NULL AND p_new_stamp<=cur.updated_at_ms) THEN
   RETURN jsonb_build_object('applied',false,'reason','conflict','updated_at_ms',cur.updated_at_ms,'settings',cur.data->'settings');
 END IF;
 UPDATE public.user_data SET data=jsonb_set(cur.data,'{settings}',p_new_settings,true),
 updated_at_ms=p_new_stamp,updated_at=to_timestamp(p_new_stamp::double precision/1000)
 WHERE user_id=uid;
 RETURN jsonb_build_object('applied',true,'updated_at_ms',p_new_stamp,'settings',p_new_settings);
END;
$fn$;
REVOKE ALL ON FUNCTION public.vf_save_settings_v1(bigint,jsonb,bigint,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.vf_save_settings_v1(bigint,jsonb,bigint,jsonb) TO authenticated;
COMMIT;
-- This is NOT sufficient on its own: old unconditional UPSERTs can bypass this function.
-- Do not deploy until the client tracks actual settings edits, handles conflicts and
-- missing rows, and legacy client compatibility has been explicitly resolved.
-- Rollback: DROP FUNCTION public.vf_save_settings_v1(bigint,jsonb,bigint,jsonb);
