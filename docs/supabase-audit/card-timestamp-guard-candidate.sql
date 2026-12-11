-- SB-05 REVIEW CANDIDATE ONLY. Not a deployed migration.
-- Existing outbox semantics: strictly newer card timestamp wins; same/older does not replace.
-- Validate authenticated INSERT/UPDATE/UPSERT, stale writes, equal timestamps and RLS before use.
BEGIN;
CREATE FUNCTION public.vf_card_timestamp_guard_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog
AS $fn$
BEGIN
 IF NEW.updated_at_ms IS NULL OR NEW.updated_at_ms<=0 THEN
   RAISE EXCEPTION 'invalid card update timestamp' USING ERRCODE='22023';
 END IF;
 IF TG_OP='UPDATE' AND NEW.updated_at_ms<=OLD.updated_at_ms THEN
   RETURN OLD;
 END IF;
 RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION public.vf_card_timestamp_guard_v1() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vf_card_timestamp_guard_v1() TO authenticated;
CREATE TRIGGER vf_card_timestamp_guard_v1 BEFORE INSERT OR UPDATE ON public.card_states
FOR EACH ROW EXECUTE FUNCTION public.vf_card_timestamp_guard_v1();
COMMIT;
-- Rollback (cannot undo data changes made while guard is active):
-- DROP TRIGGER vf_card_timestamp_guard_v1 ON public.card_states;
-- DROP FUNCTION public.vf_card_timestamp_guard_v1();
