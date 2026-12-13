-- Read-only. Keep the catalog output with the deployment record.
BEGIN READ ONLY;
SET LOCAL search_path = pg_catalog;
SET LOCAL statement_timeout = '30s';
SET LOCAL row_security = off;
SELECT current_user AS operator, current_setting('server_version') AS server_version;
SELECT rolname, rolsuper, rolbypassrls, rolinherit FROM pg_roles
WHERE rolname IN ('anon', 'authenticated', 'service_role') ORDER BY rolname;
SELECT pg_get_userbyid(member) AS member, pg_get_userbyid(roleid) AS inherited_role
FROM pg_auth_members WHERE member IN ('anon'::regrole, 'authenticated'::regrole, 'service_role'::regrole);
SELECT oid::regclass AS table_name, pg_get_userbyid(relowner) AS owner, relrowsecurity, relforcerowsecurity, relacl,
       pg_total_relation_size(oid) AS total_bytes
FROM pg_class WHERE oid IN ('public.user_data'::regclass, 'public.card_states'::regclass,
                            'public.review_logs'::regclass, 'public.daily_stats'::regclass) ORDER BY table_name;
SELECT attrelid::regclass AS table_name, attname AS column_name, format_type(atttypid, atttypmod) AS type,
       attnotnull, pg_get_expr(adbin, adrelid) AS default_expr, attacl
FROM pg_attribute LEFT JOIN pg_attrdef ON adrelid = attrelid AND adnum = attnum
WHERE attrelid IN ('public.user_data'::regclass, 'public.card_states'::regclass,
                   'public.review_logs'::regclass, 'public.daily_stats'::regclass)
  AND attnum > 0 AND NOT attisdropped ORDER BY table_name, attnum;
SELECT conrelid::regclass AS table_name, conname, pg_get_constraintdef(oid) AS definition
FROM pg_constraint WHERE conrelid IN ('public.user_data'::regclass, 'public.card_states'::regclass,
                                     'public.review_logs'::regclass, 'public.daily_stats'::regclass)
ORDER BY table_name, conname;
SELECT polrelid::regclass AS table_name, polname, polcmd, polpermissive, polroles,
       pg_get_expr(polqual, polrelid) AS using_expr, pg_get_expr(polwithcheck, polrelid) AS check_expr
FROM pg_policy WHERE polrelid IN ('public.user_data'::regclass, 'public.card_states'::regclass,
                                 'public.review_logs'::regclass, 'public.daily_stats'::regclass)
ORDER BY table_name, polname;
SELECT tgrelid::regclass AS table_name, tgname, tgenabled, pg_get_triggerdef(oid) AS definition
FROM pg_trigger WHERE tgrelid IN ('public.user_data'::regclass, 'public.card_states'::regclass,
                                  'public.review_logs'::regclass, 'public.daily_stats'::regclass)
  AND NOT tgisinternal ORDER BY table_name, tgname;
SELECT (SELECT count(*) FROM public.user_data) AS backup_rows,
       (SELECT count(*) FROM public.card_states) AS card_rows,
       (SELECT count(*) FROM public.review_logs) AS log_rows,
       (SELECT count(*) FROM public.daily_stats) AS daily_rows,
       (SELECT count(*) FROM public.review_logs WHERE correct IS NULL) AS log_correct_unknown;
SELECT count(*) FILTER (WHERE updated_at_ms IS NULL OR updated_at_ms < 0
                         OR updated_at_ms < coalesce(last_review, 0)
                         OR (updated_at_ms = 0 AND (state IS DISTINCT FROM 'new' OR coalesce(reps, 0) <> 0)))
       AS existing_card_bad_stamps,
       count(*) FILTER (WHERE updated_at_ms > extract(epoch FROM statement_timestamp() + interval '5 minutes') * 1000)
       AS existing_card_future_stamps
FROM public.card_states;
SELECT count(*) FILTER (WHERE data IS NOT NULL AND jsonb_typeof(data) <> 'object') AS bad_backups,
       count(*) FILTER (WHERE data ? 'settings' AND jsonb_typeof(data->'settings') NOT IN ('object', 'null')) AS bad_settings,
       count(*) FILTER (WHERE data ? 'cards' AND jsonb_typeof(data->'cards') NOT IN ('object', 'null')) AS bad_cards,
       count(*) FILTER (WHERE data ? 'logs' AND jsonb_typeof(data->'logs') NOT IN ('array', 'null')) AS bad_logs,
       count(*) FILTER (WHERE data ? 'daily' AND jsonb_typeof(data->'daily') NOT IN ('object', 'null')) AS bad_daily
FROM public.user_data;
-- Inventory writers that require explicit approval and tests for helper EXECUTE.
SELECT rolname AS additional_daily_writer FROM pg_roles
WHERE rolname NOT IN ('anon','authenticated','service_role', current_user)
  AND NOT rolsuper
  AND has_any_column_privilege(oid, 'public.daily_stats', 'UPDATE');
SELECT count(*) FILTER (WHERE jsonb_typeof(stats) IS DISTINCT FROM 'object'
  OR jsonb_typeof(stats->'game') <> 'object'
  OR jsonb_typeof(stats->'themes') <> 'object'
  OR jsonb_typeof(stats->'categories') <> 'array'
  OR jsonb_typeof(stats->'sessionStarts') <> 'array'
  OR EXISTS (SELECT 1 FROM jsonb_each(CASE WHEN jsonb_typeof(stats->'themes')='object'
    THEN stats->'themes' ELSE '{}'::jsonb END) WHERE jsonb_typeof(value)<>'object')
  OR EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(stats->'categories')='array'
    THEN stats->'categories' ELSE '[]'::jsonb END) WHERE jsonb_typeof(value)<>'string')
  OR EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(stats->'sessionStarts')='array'
    THEN stats->'sessionStarts' ELSE '[]'::jsonb END)
    WHERE jsonb_typeof(value->'startedAt') IS DISTINCT FROM 'string' OR value->>'startedAt'='')
) AS bad_existing_daily FROM public.daily_stats;
ROLLBACK;
