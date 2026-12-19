-- Read-only definition and current row checks. See README.md for functional checks.
BEGIN READ ONLY;
SET LOCAL search_path = pg_catalog;
SET LOCAL statement_timeout = '30s';
SET LOCAL row_security = off;
SELECT n.nspname, p.proname, pg_get_function_identity_arguments(p.oid) AS arguments,
       p.prosecdef, p.proconfig, p.proacl
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname IN ('vf_save_settings_v1', 'vf_daily_preserve_v1',
  'vf_daily_number_v1', 'vf_merge_daily_v1', 'vf_daily_guard_v1', 'vf_card_timestamp_guard_v1')
ORDER BY p.proname;
SELECT tgrelid::regclass AS table_name, tgname, tgenabled, pg_get_triggerdef(oid) AS definition
FROM pg_trigger WHERE (tgrelid, tgname) IN (('public.card_states'::regclass, 'vf_card_timestamp_guard_v1'),
                                            ('public.daily_stats'::regclass, 'vf_daily_guard_v1'));
SELECT oid::regclass AS table_name, relacl, relrowsecurity FROM pg_class
WHERE oid IN ('public.user_data'::regclass, 'public.card_states'::regclass,
              'public.review_logs'::regclass, 'public.daily_stats'::regclass) ORDER BY table_name;
SELECT polrelid::regclass AS table_name, polname, polroles, pg_get_expr(polqual, polrelid) AS using_expr,
       pg_get_expr(polwithcheck, polrelid) AS check_expr
FROM pg_policy WHERE polrelid IN ('public.user_data'::regclass, 'public.card_states'::regclass,
                                 'public.review_logs'::regclass, 'public.daily_stats'::regclass)
ORDER BY table_name, polname;
SELECT count(*) AS rollback_grants FROM vocaforge_sync_admin.old_grants;
SELECT count(*) AS rollback_policies FROM vocaforge_sync_admin.old_policies;
SELECT (SELECT count(*) FROM public.user_data) AS backup_rows,
       (SELECT count(*) FROM public.user_data WHERE settings_version > 0) AS versioned_settings_rows,
       (SELECT count(*) FROM public.card_states) AS card_rows,
       (SELECT count(*) FROM public.review_logs) AS log_rows,
       (SELECT count(*) FROM public.review_logs WHERE correct IS NULL) AS log_correct_unknown,
       (SELECT count(*) FROM public.daily_stats) AS daily_rows;
ROLLBACK;
