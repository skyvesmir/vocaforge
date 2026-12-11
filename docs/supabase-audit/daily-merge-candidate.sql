-- REVIEW CANDIDATE ONLY. Do not run against production before isolated tests and approval.
-- SB-03: merge daily data at the database row update boundary, including old clients.
-- Existing Store.mergeDailyRecord rules for known fields; preserve unknown existing top-level/game fields.
-- Non-string malformed sessionStarts.startedAt values are excluded (not supported input).
BEGIN;
CREATE FUNCTION public.vf_merge_daily_v1(a jsonb, b jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path = pg_catalog
AS $fn$
WITH normalized AS (
 SELECT CASE WHEN jsonb_typeof(a)='object' THEN a ELSE '{}'::jsonb END AS x, CASE WHEN jsonb_typeof(b)='object' THEN b ELSE '{}'::jsonb END AS y
), cats AS (
 SELECT value #>> '{}' AS category, min(pos) AS pos
 FROM normalized CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(x->'categories')='array' THEN x->'categories' ELSE '[]'::jsonb END || CASE WHEN jsonb_typeof(y->'categories')='array' THEN y->'categories' ELSE '[]'::jsonb END) WITH ORDINALITY AS e(value,pos)
 WHERE jsonb_typeof(value)='string' GROUP BY 1
), sessions AS (
 SELECT value->>'startedAt' AS started_at, max(CASE WHEN jsonb_typeof(value->'dueDone')='number' THEN (value->'dueDone' #>> '{}')::numeric ELSE 0::numeric END) AS done
 FROM normalized CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(x->'sessionStarts')='array' THEN x->'sessionStarts' ELSE '[]'::jsonb END || CASE WHEN jsonb_typeof(y->'sessionStarts')='array' THEN y->'sessionStarts' ELSE '[]'::jsonb END) AS e(value)
 WHERE jsonb_typeof(value)='object' AND jsonb_typeof(value->'startedAt')='string' AND value->>'startedAt'<>''
 GROUP BY 1
), theme_names AS (
 SELECT key FROM normalized CROSS JOIN LATERAL jsonb_each(CASE WHEN jsonb_typeof(x->'themes')='object' THEN x->'themes' ELSE '{}'::jsonb END) e WHERE jsonb_typeof(value)='object'
 UNION
 SELECT key FROM normalized CROSS JOIN LATERAL jsonb_each(CASE WHEN jsonb_typeof(y->'themes')='object' THEN y->'themes' ELSE '{}'::jsonb END) e WHERE jsonb_typeof(value)='object'
)
SELECT y || x || jsonb_build_object(
    'new', greatest(CASE WHEN jsonb_typeof(x->'new')='number' THEN (x->'new' #>> '{}')::numeric ELSE 0::numeric END, CASE WHEN jsonb_typeof(y->'new')='number' THEN (y->'new' #>> '{}')::numeric ELSE 0::numeric END),
    'review', greatest(CASE WHEN jsonb_typeof(x->'review')='number' THEN (x->'review' #>> '{}')::numeric ELSE 0::numeric END, CASE WHEN jsonb_typeof(y->'review')='number' THEN (y->'review' #>> '{}')::numeric ELSE 0::numeric END),
    'studyMs', greatest(0, CASE WHEN jsonb_typeof(x->'studyMs')='number' THEN (x->'studyMs' #>> '{}')::numeric ELSE 0::numeric END, CASE WHEN jsonb_typeof(y->'studyMs')='number' THEN (y->'studyMs' #>> '{}')::numeric ELSE 0::numeric END),
    'dueTotal', greatest(CASE WHEN jsonb_typeof(x->'dueTotal')='number' THEN (x->'dueTotal' #>> '{}')::numeric ELSE 0::numeric END, CASE WHEN jsonb_typeof(y->'dueTotal')='number' THEN (y->'dueTotal' #>> '{}')::numeric ELSE 0::numeric END),
    'dueDone', greatest(CASE WHEN jsonb_typeof(x->'dueDone')='number' THEN (x->'dueDone' #>> '{}')::numeric ELSE 0::numeric END, CASE WHEN jsonb_typeof(y->'dueDone')='number' THEN (y->'dueDone' #>> '{}')::numeric ELSE 0::numeric END),
    'dueCorrect', greatest(CASE WHEN jsonb_typeof(x->'dueCorrect')='number' THEN (x->'dueCorrect' #>> '{}')::numeric ELSE 0::numeric END, CASE WHEN jsonb_typeof(y->'dueCorrect')='number' THEN (y->'dueCorrect' #>> '{}')::numeric ELSE 0::numeric END),
    'newFirstPassed', greatest(CASE WHEN jsonb_typeof(x->'newFirstPassed')='number' THEN (x->'newFirstPassed' #>> '{}')::numeric ELSE 0::numeric END, CASE WHEN jsonb_typeof(y->'newFirstPassed')='number' THEN (y->'newFirstPassed' #>> '{}')::numeric ELSE 0::numeric END),
    'weakTotal', greatest(CASE WHEN jsonb_typeof(x->'weakTotal')='number' THEN (x->'weakTotal' #>> '{}')::numeric ELSE 0::numeric END, CASE WHEN jsonb_typeof(y->'weakTotal')='number' THEN (y->'weakTotal' #>> '{}')::numeric ELSE 0::numeric END),
    'weakDone', greatest(CASE WHEN jsonb_typeof(x->'weakDone')='number' THEN (x->'weakDone' #>> '{}')::numeric ELSE 0::numeric END, CASE WHEN jsonb_typeof(y->'weakDone')='number' THEN (y->'weakDone' #>> '{}')::numeric ELSE 0::numeric END),
    'categories', coalesce((SELECT jsonb_agg(category ORDER BY pos) FROM cats),'[]'::jsonb),
    'sessionStarts', coalesce((SELECT jsonb_agg(jsonb_build_object('startedAt',started_at,'dueDone',done) ORDER BY started_at COLLATE "C") FROM sessions),'[]'::jsonb),
    'themes', coalesce((SELECT jsonb_object_agg(key,jsonb_build_object(
       'done',greatest(CASE WHEN jsonb_typeof(x->'themes'->key->'done')='number' THEN (x->'themes'->key->'done' #>> '{}')::numeric ELSE 0::numeric END,CASE WHEN jsonb_typeof(y->'themes'->key->'done')='number' THEN (y->'themes'->key->'done' #>> '{}')::numeric ELSE 0::numeric END),
       'correct',greatest(CASE WHEN jsonb_typeof(x->'themes'->key->'correct')='number' THEN (x->'themes'->key->'correct' #>> '{}')::numeric ELSE 0::numeric END,CASE WHEN jsonb_typeof(y->'themes'->key->'correct')='number' THEN (y->'themes'->key->'correct' #>> '{}')::numeric ELSE 0::numeric END))) FROM theme_names),'{}'::jsonb),
    'game', (CASE WHEN jsonb_typeof(y->'game')='object' THEN y->'game' ELSE '{}'::jsonb END || CASE WHEN jsonb_typeof(x->'game')='object' THEN x->'game' ELSE '{}'::jsonb END || jsonb_build_object('stageClears', greatest(CASE WHEN jsonb_typeof((x->'game')->'stageClears')='number' THEN ((x->'game')->'stageClears' #>> '{}')::numeric ELSE 0::numeric END, CASE WHEN jsonb_typeof((y->'game')->'stageClears')='number' THEN ((y->'game')->'stageClears' #>> '{}')::numeric ELSE 0::numeric END),
    'bossChallenges', greatest(CASE WHEN jsonb_typeof((x->'game')->'bossChallenges')='number' THEN ((x->'game')->'bossChallenges' #>> '{}')::numeric ELSE 0::numeric END, CASE WHEN jsonb_typeof((y->'game')->'bossChallenges')='number' THEN ((y->'game')->'bossChallenges' #>> '{}')::numeric ELSE 0::numeric END),
    'upgrades', greatest(CASE WHEN jsonb_typeof((x->'game')->'upgrades')='number' THEN ((x->'game')->'upgrades' #>> '{}')::numeric ELSE 0::numeric END, CASE WHEN jsonb_typeof((y->'game')->'upgrades')='number' THEN ((y->'game')->'upgrades' #>> '{}')::numeric ELSE 0::numeric END),
    'dispatches', greatest(CASE WHEN jsonb_typeof((x->'game')->'dispatches')='number' THEN ((x->'game')->'dispatches' #>> '{}')::numeric ELSE 0::numeric END, CASE WHEN jsonb_typeof((y->'game')->'dispatches')='number' THEN ((y->'game')->'dispatches' #>> '{}')::numeric ELSE 0::numeric END)))
) AS merged FROM normalized;
$fn$;
CREATE FUNCTION public.vf_daily_guard_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog
AS $fn$
BEGIN
  IF jsonb_typeof(NEW.stats) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'invalid daily stats' USING ERRCODE = '22023';
  END IF;
  NEW.stats := public.vf_merge_daily_v1(OLD.stats,NEW.stats);
  RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION public.vf_merge_daily_v1(jsonb,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vf_merge_daily_v1(jsonb,jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.vf_daily_guard_v1() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vf_daily_guard_v1() TO authenticated;
CREATE TRIGGER vf_daily_guard_v1 BEFORE UPDATE OF stats ON public.daily_stats
FOR EACH ROW EXECUTE FUNCTION public.vf_daily_guard_v1();
COMMIT;
-- Rollback (does not undo successfully merged data):
-- DROP TRIGGER vf_daily_guard_v1 ON public.daily_stats;
-- DROP FUNCTION public.vf_daily_guard_v1();
-- DROP FUNCTION public.vf_merge_daily_v1(jsonb,jsonb);
