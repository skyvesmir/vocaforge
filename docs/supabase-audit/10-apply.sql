-- SB-03/04/05/07/08. Run after the documented preflight and separate approval.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL statement_timeout = '30s';
LOCK TABLE public.user_data, public.card_states, public.review_logs, public.daily_stats
  IN ACCESS EXCLUSIVE MODE NOWAIT;

-- Catalog-only information for exact ACL/policy restoration. No learner rows.
CREATE SCHEMA vocaforge_sync_admin;
REVOKE ALL ON SCHEMA vocaforge_sync_admin FROM PUBLIC, anon, authenticated, service_role;
CREATE TABLE vocaforge_sync_admin.old_grants AS
SELECT t.relname AS table_name, NULL::name AS column_name, a.grantee, a.grantor,
       a.privilege_type, a.is_grantable
FROM pg_class AS t CROSS JOIN LATERAL aclexplode(t.relacl) AS a
WHERE t.oid IN ('public.user_data'::regclass, 'public.card_states'::regclass,
                'public.review_logs'::regclass, 'public.daily_stats'::regclass)
  AND a.grantee IN (0, 'anon'::regrole::oid, 'authenticated'::regrole::oid)
UNION ALL
SELECT t.relname, c.attname, a.grantee, a.grantor, a.privilege_type, a.is_grantable
FROM pg_class AS t JOIN pg_attribute AS c ON c.attrelid = t.oid
CROSS JOIN LATERAL aclexplode(c.attacl) AS a
WHERE t.oid IN ('public.user_data'::regclass, 'public.card_states'::regclass,
                'public.review_logs'::regclass, 'public.daily_stats'::regclass)
  AND NOT c.attisdropped AND c.attnum > 0
  AND a.grantee IN (0, 'anon'::regrole::oid, 'authenticated'::regrole::oid);
CREATE TABLE vocaforge_sync_admin.old_policies AS
SELECT t.relname AS table_name, p.polname AS policy_name,
       (SELECT string_agg(CASE WHEN r.role_oid = 0 THEN 'PUBLIC'
                          ELSE format('%I', r.role_oid::regrole::text) END, ', ' ORDER BY r.pos)
        FROM unnest(p.polroles) WITH ORDINALITY AS r(role_oid, pos)) AS roles,
       pg_get_expr(p.polqual, p.polrelid) AS using_expr,
       pg_get_expr(p.polwithcheck, p.polrelid) AS check_expr
FROM pg_policy AS p JOIN pg_class AS t ON t.oid = p.polrelid
WHERE (t.oid, p.polname) IN (
  ('public.user_data'::regclass, 'own rows'), ('public.card_states'::regclass, 'own card_states'),
  ('public.review_logs'::regclass, 'own review_logs'), ('public.daily_stats'::regclass, 'own daily_stats')
);
REVOKE ALL ON ALL TABLES IN SCHEMA vocaforge_sync_admin FROM PUBLIC, anon, authenticated, service_role;

DO $guard$
BEGIN
  -- Recognize the existing four owner-only policies, including their original role sets.
  IF (SELECT count(*) FROM vocaforge_sync_admin.old_policies) <> 4
     OR EXISTS (SELECT 1 FROM vocaforge_sync_admin.old_policies
                WHERE roles NOT IN ('PUBLIC', 'authenticated') OR using_expr IS NULL OR check_expr IS NULL
                  OR regexp_replace(using_expr, '[()[:space:]]', '', 'g') NOT IN ('auth.uid=user_id', 'user_id=auth.uid')
                  OR regexp_replace(check_expr, '[()[:space:]]', '', 'g') NOT IN ('auth.uid=user_id', 'user_id=auth.uid'))
     OR (SELECT count(*) FROM pg_policy
         WHERE polrelid IN ('public.user_data'::regclass, 'public.card_states'::regclass,
                           'public.review_logs'::regclass, 'public.daily_stats'::regclass)) <> 4
     OR EXISTS (SELECT 1 FROM pg_class WHERE oid IN ('public.user_data'::regclass, 'public.card_states'::regclass,
                                                     'public.review_logs'::regclass, 'public.daily_stats'::regclass)
                AND (NOT relrowsecurity OR relforcerowsecurity OR relowner <> current_user::regrole))
     OR EXISTS (SELECT 1 FROM pg_policy WHERE polrelid IN ('public.user_data'::regclass, 'public.card_states'::regclass,
                                                           'public.review_logs'::regclass, 'public.daily_stats'::regclass)
                AND (polcmd <> '*' OR NOT polpermissive)) THEN
    RAISE EXCEPTION 'unexpected table owner or RLS configuration; review the preflight catalog';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.review_logs'::regclass
                 AND attname = 'correct' AND atttypid = 'boolean'::regtype AND NOT attnotnull AND NOT attisdropped) THEN
    RAISE EXCEPTION 'review_logs.correct must accept unknown (NULL) values';
  END IF;
  IF EXISTS (SELECT 1 FROM vocaforge_sync_admin.old_grants WHERE grantor <> current_user::regrole)
     OR EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('anon', 'authenticated') AND (rolsuper OR rolbypassrls)) THEN
    RAISE EXCEPTION 'unexpected ACL grantor or client role attributes; review before applying';
  END IF;
END;
$guard$;

ALTER TABLE public.user_data ADD COLUMN settings_version bigint NOT NULL DEFAULT 0;
CREATE FUNCTION public.vf_save_settings_v1(p_expected_user uuid, p_expected_version bigint,
  p_expected_settings jsonb, p_new_settings jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $settings$
DECLARE
  uid uuid := (SELECT auth.uid());
  current_row public.user_data%ROWTYPE;
  saved_row public.user_data%ROWTYPE;
  expected_settings jsonb := nullif(p_expected_settings, 'null'::jsonb);
  current_settings jsonb;
  next_version bigint;
BEGIN
  IF uid IS NULL OR uid IS DISTINCT FROM p_expected_user THEN
    RAISE EXCEPTION 'settings account mismatch' USING ERRCODE = '42501';
  END IF;
  IF p_expected_version IS NULL OR p_expected_version < 0
     OR p_expected_version > 9007199254740991
     OR (expected_settings IS NOT NULL AND jsonb_typeof(expected_settings) <> 'object')
     OR jsonb_typeof(p_new_settings) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'invalid settings update' USING ERRCODE = '22023';
  END IF;

  IF p_expected_version = 0 AND expected_settings IS NULL THEN
    INSERT INTO public.user_data (user_id, data, updated_at_ms, settings_version)
    VALUES (uid, jsonb_build_object('settings', p_new_settings), NULL, 1)
    ON CONFLICT (user_id) DO NOTHING RETURNING * INTO saved_row;
    IF FOUND THEN
      IF saved_row.settings_version IS DISTINCT FROM 1 OR saved_row.data->'settings' IS DISTINCT FROM p_new_settings
         OR saved_row.updated_at_ms IS NOT NULL THEN
        RAISE EXCEPTION 'settings initialization was not preserved';
      END IF;
      RETURN jsonb_build_object('applied', true, 'version', 1, 'settings', p_new_settings);
    END IF;
  END IF;

  SELECT * INTO current_row FROM public.user_data WHERE user_id = uid FOR UPDATE;
  IF jsonb_typeof(current_row.data->'settings') NOT IN ('object', 'null') THEN
    RAISE EXCEPTION 'invalid stored settings' USING ERRCODE = '22023';
  END IF;
  current_settings := CASE WHEN jsonb_typeof(current_row.data->'settings') = 'object'
                           THEN current_row.data->'settings' ELSE NULL END;
  IF current_row.settings_version IS DISTINCT FROM p_expected_version
     OR current_settings IS DISTINCT FROM expected_settings THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'conflict',
      'version', coalesce(current_row.settings_version, 0), 'settings', current_settings);
  END IF;
  IF current_row.data IS NOT NULL AND jsonb_typeof(current_row.data) <> 'object' THEN
    RAISE EXCEPTION 'invalid existing backup' USING ERRCODE = '22023';
  END IF;
  IF current_row.data->'settings' = p_new_settings THEN
    RETURN jsonb_build_object('applied', true, 'version', p_expected_version, 'settings', p_new_settings);
  END IF;
  IF p_expected_version = 9007199254740991 THEN
    RAISE EXCEPTION 'settings version exhausted' USING ERRCODE = '22003';
  END IF;
  next_version := p_expected_version + 1;
  UPDATE public.user_data
  SET data = jsonb_set(coalesce(current_row.data, '{}'::jsonb), '{settings}', p_new_settings),
      settings_version = next_version
  WHERE user_id = uid RETURNING * INTO saved_row;
  IF NOT FOUND OR saved_row.settings_version IS DISTINCT FROM next_version
     OR saved_row.data->'settings' IS DISTINCT FROM p_new_settings
     OR saved_row.data - 'settings' IS DISTINCT FROM coalesce(current_row.data - 'settings', '{}'::jsonb)
     OR saved_row.updated_at IS DISTINCT FROM current_row.updated_at
     OR saved_row.updated_at_ms IS DISTINCT FROM current_row.updated_at_ms THEN
    RAISE EXCEPTION 'settings update was not preserved';
  END IF;
  RETURN jsonb_build_object('applied', true, 'version', next_version, 'settings', p_new_settings);
END;
$settings$;
REVOKE ALL ON FUNCTION public.vf_save_settings_v1(uuid, bigint, jsonb, jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.vf_save_settings_v1(uuid, bigint, jsonb, jsonb) TO authenticated;

-- Preserve keys introduced by either client, preferring the committed value on an unknown conflict.
CREATE FUNCTION public.vf_daily_preserve_v1(existing jsonb, incoming jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path = pg_catalog
AS $preserve$
  SELECT CASE WHEN jsonb_typeof(existing) = 'object' AND jsonb_typeof(incoming) = 'object' THEN
    (SELECT coalesce(jsonb_object_agg(coalesce(a.key, b.key),
      CASE WHEN a.key IS NULL THEN b.value WHEN b.key IS NULL THEN a.value
           ELSE public.vf_daily_preserve_v1(a.value, b.value) END), '{}'::jsonb)
     FROM jsonb_each(existing) AS a FULL JOIN jsonb_each(incoming) AS b USING (key))
  ELSE coalesce(existing, incoming, '{}'::jsonb) END;
$preserve$;

CREATE FUNCTION public.vf_daily_number_v1(v jsonb) RETURNS numeric
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path = pg_catalog
AS $number$
  SELECT CASE WHEN jsonb_typeof(v) = 'number' THEN
    CASE WHEN abs(v::numeric) <= 1.7976931348623157e308::numeric THEN v::numeric ELSE 0 END
    ELSE 0 END;
$number$;

CREATE FUNCTION public.vf_merge_daily_v1(a jsonb, b jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path = pg_catalog
AS $daily$
DECLARE
  x jsonb := CASE WHEN jsonb_typeof(a) = 'object' THEN a ELSE '{}'::jsonb END;
  y jsonb := CASE WHEN jsonb_typeof(b) = 'object' THEN b ELSE '{}'::jsonb END;
  merged jsonb := public.vf_daily_preserve_v1(x, y);
  categories jsonb;
  sessions jsonb := '{}'::jsonb;
  themes jsonb := '{}'::jsonb;
  x_game jsonb := CASE WHEN jsonb_typeof(x->'game') = 'object' THEN x->'game' ELSE '{}'::jsonb END;
  y_game jsonb := CASE WHEN jsonb_typeof(y->'game') = 'object' THEN y->'game' ELSE '{}'::jsonb END;
  game jsonb := public.vf_daily_preserve_v1(x_game, y_game);
  field text;
  entry jsonb;
  entry_key text;
  previous jsonb;
  x_theme jsonb;
  y_theme jsonb;
BEGIN
  FOREACH field IN ARRAY ARRAY['new', 'review', 'studyMs', 'dueTotal', 'dueDone', 'dueCorrect',
                               'newFirstPassed', 'weakTotal', 'weakDone'] LOOP
    merged := jsonb_set(merged, ARRAY[field], to_jsonb(greatest(public.vf_daily_number_v1(x->field),
      public.vf_daily_number_v1(y->field), CASE WHEN field = 'studyMs' THEN 0 END)));
  END LOOP;

  SELECT coalesce(jsonb_agg(value ORDER BY first_pos), '[]'::jsonb) INTO categories
  FROM (SELECT value, min(pos) AS first_pos
        FROM jsonb_array_elements(
          CASE WHEN jsonb_typeof(x->'categories') = 'array' THEN x->'categories' ELSE '[]'::jsonb END ||
          CASE WHEN jsonb_typeof(y->'categories') = 'array' THEN y->'categories' ELSE '[]'::jsonb END
        ) WITH ORDINALITY AS category(value, pos)
        WHERE jsonb_typeof(value) = 'string' GROUP BY value) AS unique_categories;

  FOR entry IN SELECT value FROM jsonb_array_elements(
    CASE WHEN jsonb_typeof(x->'sessionStarts') = 'array' THEN x->'sessionStarts' ELSE '[]'::jsonb END ||
    CASE WHEN jsonb_typeof(y->'sessionStarts') = 'array' THEN y->'sessionStarts' ELSE '[]'::jsonb END
  ) WITH ORDINALITY AS s(value, pos)
  WHERE jsonb_typeof(value) = 'object' AND jsonb_typeof(value->'startedAt') = 'string'
    AND value->>'startedAt' <> '' ORDER BY pos LOOP
    entry_key := entry->>'startedAt';
    previous := sessions->entry_key;
    sessions := jsonb_set(sessions, ARRAY[entry_key], public.vf_daily_preserve_v1(previous, entry) ||
      jsonb_build_object('dueDone', greatest(public.vf_daily_number_v1(entry->'dueDone'),
        CASE WHEN previous IS NOT NULL THEN public.vf_daily_number_v1(previous->'dueDone') END)));
  END LOOP;

  FOR entry_key IN
    SELECT key FROM jsonb_each(CASE WHEN jsonb_typeof(x->'themes') = 'object' THEN x->'themes' ELSE '{}'::jsonb END)
    WHERE jsonb_typeof(value) = 'object'
    UNION
    SELECT key FROM jsonb_each(CASE WHEN jsonb_typeof(y->'themes') = 'object' THEN y->'themes' ELSE '{}'::jsonb END)
    WHERE jsonb_typeof(value) = 'object'
  LOOP
    x_theme := x->'themes'->entry_key;
    y_theme := y->'themes'->entry_key;
    IF jsonb_typeof(x_theme) IS DISTINCT FROM 'object' THEN x_theme := '{}'::jsonb; END IF;
    IF jsonb_typeof(y_theme) IS DISTINCT FROM 'object' THEN y_theme := '{}'::jsonb; END IF;
    themes := jsonb_set(themes, ARRAY[entry_key], public.vf_daily_preserve_v1(x_theme, y_theme) ||
      jsonb_build_object('done', greatest(public.vf_daily_number_v1(x_theme->'done'), public.vf_daily_number_v1(y_theme->'done')),
                         'correct', greatest(public.vf_daily_number_v1(x_theme->'correct'), public.vf_daily_number_v1(y_theme->'correct'))));
  END LOOP;

  FOREACH field IN ARRAY ARRAY['stageClears', 'bossChallenges', 'upgrades', 'dispatches'] LOOP
    game := jsonb_set(game, ARRAY[field], to_jsonb(greatest(public.vf_daily_number_v1(x_game->field),
      public.vf_daily_number_v1(y_game->field))));
  END LOOP;
  RETURN merged || jsonb_build_object('categories', categories, 'themes', themes, 'game', game,
    'sessionStarts', (SELECT coalesce(jsonb_agg(value ORDER BY ARRAY(
      -- JS sorts UTF-16. Supplementary code points sort before the BMP tail.
      SELECT CASE WHEN ascii(ch) BETWEEN 57344 AND 65535 THEN ascii(ch) + 1114112 ELSE ascii(ch) END
      FROM regexp_split_to_table(key, '') WITH ORDINALITY AS c(ch, pos) ORDER BY pos
    )), '[]'::jsonb) FROM jsonb_each(sessions)));
END;
$daily$;

CREATE FUNCTION public.vf_daily_guard_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog
AS $daily_guard$
BEGIN
  IF jsonb_typeof(NEW.stats) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'invalid daily stats' USING ERRCODE = '22023';
  END IF;
  -- Never normalize a malformed collection out of existence on the next write.
  IF EXISTS (
    SELECT 1 FROM (VALUES (NEW.stats), (CASE WHEN TG_OP = 'UPDATE' THEN OLD.stats END)) AS candidate(stats)
    WHERE jsonb_typeof(stats) <> 'object'
       OR jsonb_typeof(stats->'game') <> 'object'
       OR jsonb_typeof(stats->'themes') <> 'object'
       OR jsonb_typeof(stats->'categories') <> 'array'
       OR jsonb_typeof(stats->'sessionStarts') <> 'array'
       OR EXISTS (SELECT 1 FROM jsonb_each(stats->'themes') WHERE jsonb_typeof(value) <> 'object')
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(stats->'categories') WHERE jsonb_typeof(value) <> 'string')
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(stats->'sessionStarts')
                  WHERE jsonb_typeof(value->'startedAt') IS DISTINCT FROM 'string' OR value->>'startedAt' = '')
  ) THEN
    RAISE EXCEPTION 'invalid daily collection' USING ERRCODE = '22023';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.user_id, NEW.day) IS DISTINCT FROM (OLD.user_id, OLD.day) THEN
      RAISE EXCEPTION 'cannot change daily key' USING ERRCODE = '42501';
    END IF;
    IF NEW.stats IS DISTINCT FROM OLD.stats THEN
      NEW.stats := public.vf_merge_daily_v1(OLD.stats, NEW.stats);
    END IF;
  END IF;
  RETURN NEW;
END;
$daily_guard$;

CREATE FUNCTION public.vf_card_timestamp_guard_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog
AS $card_guard$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.user_id, NEW.card_id) IS DISTINCT FROM (OLD.user_id, OLD.card_id) THEN
    RAISE EXCEPTION 'cannot change card key' USING ERRCODE = '42501';
  END IF;
  IF NEW.updated_at_ms IS NULL OR NEW.updated_at_ms < 0
     OR NEW.updated_at_ms < coalesce(NEW.last_review, 0)
     OR (NEW.updated_at_ms = 0 AND (NEW.state IS DISTINCT FROM 'new' OR coalesce(NEW.reps, 0) <> 0))
     OR NEW.updated_at_ms > extract(epoch FROM statement_timestamp() + interval '5 minutes') * 1000 THEN
    RAISE EXCEPTION 'invalid card update timestamp' USING ERRCODE = '22023';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.updated_at_ms <= greatest(CASE WHEN OLD.updated_at_ms > 0 THEN OLD.updated_at_ms ELSE OLD.last_review END, 0) THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$card_guard$;

REVOKE ALL ON FUNCTION public.vf_daily_guard_v1(), public.vf_card_timestamp_guard_v1(),
  public.vf_daily_preserve_v1(jsonb, jsonb), public.vf_daily_number_v1(jsonb),
  public.vf_merge_daily_v1(jsonb, jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.vf_daily_preserve_v1(jsonb, jsonb), public.vf_daily_number_v1(jsonb),
  public.vf_merge_daily_v1(jsonb, jsonb) TO authenticated, service_role;
CREATE TRIGGER vf_daily_guard_v1 BEFORE INSERT OR UPDATE ON public.daily_stats
FOR EACH ROW EXECUTE FUNCTION public.vf_daily_guard_v1();
CREATE TRIGGER vf_card_timestamp_guard_v1 BEFORE INSERT OR UPDATE ON public.card_states
FOR EACH ROW EXECUTE FUNCTION public.vf_card_timestamp_guard_v1();

-- Strip direct grants, including optional pre-existing column grants. Preserve administrator ACLs.
REVOKE ALL ON public.user_data, public.card_states, public.review_logs, public.daily_stats
  FROM PUBLIC, anon, authenticated;
DO $columns$
DECLARE
  c record;
BEGIN
  FOR c IN SELECT DISTINCT table_name, column_name FROM vocaforge_sync_admin.old_grants
           WHERE column_name IS NOT NULL LOOP
    EXECUTE format('REVOKE ALL (%I) ON public.%I FROM PUBLIC, anon, authenticated', c.column_name, c.table_name);
  END LOOP;
END;
$columns$;
GRANT SELECT ON public.user_data TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.card_states, public.daily_stats TO authenticated;
GRANT SELECT, INSERT ON public.review_logs TO authenticated;

ALTER POLICY "own rows" ON public.user_data TO authenticated
  USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);
ALTER POLICY "own card_states" ON public.card_states TO authenticated
  USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);
ALTER POLICY "own review_logs" ON public.review_logs TO authenticated
  USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);
ALTER POLICY "own daily_stats" ON public.daily_stats TO authenticated
  USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);

DO $privileges$
DECLARE
  t regclass;
BEGIN
  FOREACH t IN ARRAY ARRAY['public.user_data'::regclass, 'public.card_states'::regclass,
                            'public.review_logs'::regclass, 'public.daily_stats'::regclass] LOOP
    IF has_table_privilege('anon', t, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
       OR has_any_column_privilege('anon', t, 'SELECT, INSERT, UPDATE, REFERENCES')
       OR has_table_privilege('authenticated', t, 'DELETE, TRUNCATE, REFERENCES, TRIGGER')
       OR has_any_column_privilege('authenticated', t, 'REFERENCES')
       OR (t IN ('public.user_data'::regclass, 'public.review_logs'::regclass)
           AND has_any_column_privilege('authenticated', t, 'UPDATE'))
       OR (t = 'public.user_data'::regclass AND has_any_column_privilege('authenticated', t, 'INSERT')) THEN
      RAISE EXCEPTION 'unexpected effective permissions on %; check role memberships', t;
    END IF;
    IF current_setting('server_version_num')::int >= 170000 THEN
      IF has_table_privilege('anon', t, 'MAINTAIN') OR has_table_privilege('authenticated', t, 'MAINTAIN') THEN
        RAISE EXCEPTION 'unexpected effective MAINTAIN privilege on %', t;
      END IF;
    END IF;
  END LOOP;
END;
$privileges$;
NOTIFY pgrst, 'reload schema';
COMMIT;
