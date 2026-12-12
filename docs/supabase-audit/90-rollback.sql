-- Revert definitions and recorded grants. Does not delete or restore learner rows.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL statement_timeout = '30s';
LOCK TABLE public.user_data, public.card_states, public.review_logs, public.daily_stats
  IN ACCESS EXCLUSIVE MODE NOWAIT;

DROP TRIGGER vf_daily_guard_v1 ON public.daily_stats;
DROP TRIGGER vf_card_timestamp_guard_v1 ON public.card_states;
DROP FUNCTION public.vf_save_settings_v1(uuid, bigint, jsonb, jsonb);
DROP FUNCTION public.vf_daily_guard_v1();
DROP FUNCTION public.vf_card_timestamp_guard_v1();
DROP FUNCTION public.vf_merge_daily_v1(jsonb, jsonb);
DROP FUNCTION public.vf_daily_preserve_v1(jsonb, jsonb);
DROP FUNCTION public.vf_daily_number_v1(jsonb);
ALTER TABLE public.user_data DROP COLUMN settings_version;

REVOKE ALL ON public.user_data, public.card_states, public.review_logs, public.daily_stats
  FROM PUBLIC, anon, authenticated;
DO $restore$
DECLARE
  acl record;
  pol record;
  scope_sql text;
  grantee_sql text;
BEGIN
  FOR acl IN SELECT * FROM vocaforge_sync_admin.old_grants ORDER BY (column_name IS NOT NULL) LOOP
    IF acl.grantor <> current_user::regrole THEN
      RAISE EXCEPTION 'rollback must run as the original table owner';
    END IF;
    scope_sql := CASE WHEN acl.column_name IS NULL THEN '' ELSE format(' (%I)', acl.column_name) END;
    grantee_sql := CASE WHEN acl.grantee = 0 THEN 'PUBLIC' ELSE format('%I', acl.grantee::regrole::text) END;
    EXECUTE format('GRANT %s%s ON public.%I TO %s%s', acl.privilege_type, scope_sql, acl.table_name,
      grantee_sql, CASE WHEN acl.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END);
  END LOOP;
  FOR pol IN SELECT * FROM vocaforge_sync_admin.old_policies LOOP
    EXECUTE format('ALTER POLICY %I ON public.%I TO %s USING (%s) WITH CHECK (%s)',
      pol.policy_name, pol.table_name, pol.roles, pol.using_expr, pol.check_expr);
  END LOOP;
END;
$restore$;
DROP TABLE vocaforge_sync_admin.old_grants, vocaforge_sync_admin.old_policies;
DROP SCHEMA vocaforge_sync_admin;
NOTIFY pgrst, 'reload schema';
COMMIT;
