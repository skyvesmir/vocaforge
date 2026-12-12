-- psql -X -v ON_ERROR_STOP=1 -f 30-backfill.sql               (ROLLBACK)
-- psql -X -v ON_ERROR_STOP=1 -v vf_commit=true -f 30-backfill.sql (COMMIT, approved run only)
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL statement_timeout = '90s';
SET LOCAL row_security = off;
LOCK TABLE public.user_data, public.card_states, public.review_logs, public.daily_stats
  IN SHARE ROW EXCLUSIVE MODE NOWAIT;

CREATE TEMP TABLE vf_before_backup ON COMMIT DROP AS TABLE public.user_data;
CREATE TEMP TABLE vf_before_card ON COMMIT DROP AS TABLE public.card_states;
CREATE TEMP TABLE vf_before_log ON COMMIT DROP AS TABLE public.review_logs;
CREATE TEMP TABLE vf_before_daily ON COMMIT DROP AS TABLE public.daily_stats;

DO $shape$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.card_states'::regclass
                 AND tgname = 'vf_card_timestamp_guard_v1' AND tgenabled = 'O')
     OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.daily_stats'::regclass
                    AND tgname = 'vf_daily_guard_v1' AND tgenabled = 'O')
     OR EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.review_logs'::regclass
                AND attname = 'correct' AND attnotnull) THEN
    RAISE EXCEPTION 'sync guards or nullable review correctness missing';
  END IF;
  IF EXISTS (SELECT 1 FROM vf_before_backup WHERE
    (data IS NOT NULL AND jsonb_typeof(data) <> 'object')
    OR (data ? 'cards' AND jsonb_typeof(data->'cards') NOT IN ('object', 'null'))
    OR (data ? 'logs' AND jsonb_typeof(data->'logs') NOT IN ('array', 'null'))
    OR (data ? 'daily' AND jsonb_typeof(data->'daily') NOT IN ('object', 'null'))) THEN
    RAISE EXCEPTION 'unexpected legacy backup shape';
  END IF;
END;
$shape$;

CREATE TEMP TABLE vf_raw_cards ON COMMIT DROP AS
SELECT u.user_id, j.key AS card_id, j.value AS payload
FROM vf_before_backup AS u
CROSS JOIN LATERAL jsonb_each(coalesce(nullif(u.data->'cards', 'null'::jsonb), '{}'::jsonb)) AS j;
CREATE TEMP TABLE vf_raw_logs ON COMMIT DROP AS
SELECT u.user_id, j.value AS payload
FROM vf_before_backup AS u
CROSS JOIN LATERAL jsonb_array_elements(coalesce(nullif(u.data->'logs', 'null'::jsonb), '[]'::jsonb)) AS j;
CREATE TEMP TABLE vf_raw_daily ON COMMIT DROP AS
SELECT u.user_id, j.key AS day, j.value AS stats
FROM vf_before_backup AS u
CROSS JOIN LATERAL jsonb_each(coalesce(nullif(u.data->'daily', 'null'::jsonb), '{}'::jsonb)) AS j;

DO $contents$
BEGIN
  IF EXISTS (SELECT 1 FROM vf_raw_cards WHERE btrim(card_id) = '' OR jsonb_typeof(payload) <> 'object') THEN
    RAISE EXCEPTION 'invalid legacy card key or shape';
  END IF;
  IF EXISTS (SELECT 1 FROM vf_raw_logs WHERE
    jsonb_typeof(payload) <> 'object'
    OR jsonb_typeof(payload->'card_id') IS DISTINCT FROM 'string' OR btrim(payload->>'card_id') = ''
    OR jsonb_typeof(payload->'reviewed_at') IS DISTINCT FROM 'number'
    OR payload->>'reviewed_at' !~ '^[1-9][0-9]*$'
    OR jsonb_typeof(payload->'grade') IS DISTINCT FROM 'number' OR payload->>'grade' !~ '^[1-4]$'
    OR (payload ? 'correct' AND jsonb_typeof(payload->'correct') NOT IN ('boolean', 'null'))
    OR (payload ? 'format' AND jsonb_typeof(payload->'format') NOT IN ('string', 'null'))
    OR EXISTS (SELECT 1 FROM unnest(ARRAY['elapsed_days', 'duration_ms', 's_before', 'd_before', 's_after', 'd_after']) AS fld
               WHERE payload ? fld AND jsonb_typeof(payload->fld) NOT IN ('number', 'null'))) THEN
    RAISE EXCEPTION 'invalid legacy log key, grade, or optional field';
  END IF;
  IF EXISTS (SELECT 1 FROM vf_raw_daily WHERE day !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR jsonb_typeof(stats) <> 'object') THEN
    RAISE EXCEPTION 'invalid legacy daily key or shape';
  END IF;
END;
$contents$;

-- Decode with the destination types. Legacy cards used last_review when there was no touch time.
CREATE TEMP TABLE vf_legacy_cards ON COMMIT DROP AS
SELECT raw.user_id, raw.card_id, c.state, c.due, c.stability, c.difficulty, c.reps, c.lapses,
       c.last_review, c.suspended, coalesce(nullif(c.updated_at_ms, 0), c.last_review, c.updated_at_ms) AS updated_at_ms
FROM vf_raw_cards AS raw
CROSS JOIN LATERAL jsonb_populate_record(NULL::public.card_states, raw.payload) AS c;
CREATE TEMP TABLE vf_legacy_logs ON COMMIT DROP AS
SELECT raw.user_id, r.card_id, r.reviewed_at, r.grade, r.correct, r.elapsed_days, r.format,
       r.duration_ms, r.s_before, r.d_before, r.s_after, r.d_after
FROM vf_raw_logs AS raw
CROSS JOIN LATERAL jsonb_populate_record(NULL::public.review_logs, raw.payload) AS r;
CREATE TEMP TABLE vf_legacy_daily ON COMMIT DROP AS
SELECT user_id, day::date AS day, stats FROM vf_raw_daily;

-- Reject repeated keys in the source. Staging keys also support the verification joins.
ALTER TABLE vf_legacy_cards ADD PRIMARY KEY (user_id, card_id);
ALTER TABLE vf_legacy_logs ADD PRIMARY KEY (user_id, card_id, reviewed_at);
ALTER TABLE vf_legacy_daily ADD PRIMARY KEY (user_id, day);
CREATE TEMP TABLE vf_missing_cards ON COMMIT DROP AS
SELECT s.* FROM vf_legacy_cards AS s LEFT JOIN vf_before_card AS t USING (user_id, card_id)
WHERE t.user_id IS NULL;
CREATE TEMP TABLE vf_missing_logs ON COMMIT DROP AS
SELECT s.* FROM vf_legacy_logs AS s LEFT JOIN vf_before_log AS t USING (user_id, card_id, reviewed_at)
WHERE t.user_id IS NULL;
CREATE TEMP TABLE vf_missing_daily ON COMMIT DROP AS
SELECT s.* FROM vf_legacy_daily AS s LEFT JOIN vf_before_daily AS t USING (user_id, day)
WHERE t.user_id IS NULL;

DO $cards$
BEGIN
  IF EXISTS (SELECT 1 FROM vf_missing_cards AS m JOIN vf_raw_cards AS raw USING (user_id, card_id)
    WHERE m.state IS NULL OR m.state NOT IN ('new', 'learning', 'review', 'relearning')
      OR (raw.payload ? 'suspended' AND jsonb_typeof(raw.payload->'suspended') NOT IN ('boolean', 'null'))
      OR EXISTS (SELECT 1 FROM unnest(ARRAY['due', 'stability', 'difficulty', 'reps', 'lapses', 'last_review', 'updated_at_ms']) AS fld
                 WHERE raw.payload ? fld AND jsonb_typeof(raw.payload->fld) NOT IN ('number', 'null'))) THEN
    RAISE EXCEPTION 'missing card has invalid state or field type';
  END IF;
END;
$cards$;

SELECT 'cards' AS kind, (SELECT count(*) FROM vf_legacy_cards) AS legacy,
       (SELECT count(*) FROM vf_missing_cards) AS missing,
       (SELECT count(*) FROM vf_legacy_cards AS s JOIN vf_before_card AS t USING (user_id, card_id)
        WHERE ROW(s.state,s.due,s.stability,s.difficulty,s.reps,s.lapses,s.last_review,s.suspended,s.updated_at_ms)
          IS DISTINCT FROM ROW(t.state,t.due,t.stability,t.difficulty,t.reps,t.lapses,t.last_review,t.suspended,t.updated_at_ms)) AS differing_existing
UNION ALL
SELECT 'logs', (SELECT count(*) FROM vf_legacy_logs), (SELECT count(*) FROM vf_missing_logs),
       (SELECT count(*) FROM vf_legacy_logs AS s JOIN vf_before_log AS t USING (user_id, card_id, reviewed_at)
        WHERE ROW(s.grade,s.correct,s.elapsed_days,s.format,s.duration_ms,s.s_before,s.d_before,s.s_after,s.d_after)
          IS DISTINCT FROM ROW(t.grade,t.correct,t.elapsed_days,t.format,t.duration_ms,t.s_before,t.d_before,t.s_after,t.d_after))
UNION ALL
SELECT 'daily', (SELECT count(*) FROM vf_legacy_daily), (SELECT count(*) FROM vf_missing_daily),
       (SELECT count(*) FROM vf_legacy_daily AS s JOIN vf_before_daily AS t USING (user_id, day)
        WHERE s.stats IS DISTINCT FROM t.stats);
SELECT count(*) AS inserting_unknown_correct FROM vf_missing_logs WHERE correct IS NULL;

INSERT INTO public.card_states
  (user_id, card_id, state, due, stability, difficulty, reps, lapses, last_review, suspended, updated_at_ms)
SELECT user_id, card_id, state, due, stability, difficulty, reps, lapses, last_review, suspended, updated_at_ms FROM vf_missing_cards
ON CONFLICT (user_id, card_id) DO NOTHING;
INSERT INTO public.review_logs
  (user_id, card_id, reviewed_at, grade, correct, elapsed_days, format, duration_ms, s_before, d_before, s_after, d_after)
SELECT user_id, card_id, reviewed_at, grade, correct, elapsed_days, format, duration_ms, s_before, d_before, s_after, d_after FROM vf_missing_logs
ON CONFLICT (user_id, card_id, reviewed_at) DO NOTHING;
INSERT INTO public.daily_stats (user_id, day, stats)
SELECT user_id, day, stats FROM vf_missing_daily ON CONFLICT (user_id, day) DO NOTHING;

DO $verify$
BEGIN
  IF (SELECT count(*) FROM public.user_data) <> (SELECT count(*) FROM vf_before_backup)
     OR EXISTS (TABLE vf_before_backup EXCEPT ALL TABLE public.user_data)
     OR EXISTS (TABLE vf_before_card EXCEPT ALL TABLE public.card_states)
     OR EXISTS (TABLE vf_before_log EXCEPT ALL TABLE public.review_logs)
     OR EXISTS (TABLE vf_before_daily EXCEPT ALL TABLE public.daily_stats) THEN
    RAISE EXCEPTION 'backfill changed pre-existing contents';
  END IF;
  IF (SELECT count(*) FROM public.card_states) <> (SELECT count(*) FROM vf_before_card) + (SELECT count(*) FROM vf_missing_cards)
     OR (SELECT count(*) FROM public.review_logs) <> (SELECT count(*) FROM vf_before_log) + (SELECT count(*) FROM vf_missing_logs)
     OR (SELECT count(*) FROM public.daily_stats) <> (SELECT count(*) FROM vf_before_daily) + (SELECT count(*) FROM vf_missing_daily)
     OR EXISTS (TABLE vf_missing_cards EXCEPT ALL
       SELECT user_id, card_id, state, due, stability, difficulty, reps, lapses, last_review, suspended, updated_at_ms FROM public.card_states)
     OR EXISTS (TABLE vf_missing_logs EXCEPT ALL
       SELECT user_id, card_id, reviewed_at, grade, correct, elapsed_days, format, duration_ms, s_before, d_before, s_after, d_after FROM public.review_logs)
     OR EXISTS (TABLE vf_missing_daily EXCEPT ALL SELECT user_id, day, stats FROM public.daily_stats) THEN
    RAISE EXCEPTION 'backfill key, count, or inserted contents mismatch';
  END IF;
END;
$verify$;

\if :{?vf_commit}
  \if :vf_commit
    COMMIT;
  \else
    ROLLBACK;
  \endif
\else
  ROLLBACK;
\endif
