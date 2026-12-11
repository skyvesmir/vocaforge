-- SB-02 REVIEW CANDIDATE ONLY. Not a deployed migration.
-- Intended for an isolated clone; requires explicit approval before production use.
-- Existing rows and the original user_data backup are never rewritten or removed.
-- Missing legacy correct stays NULL. Fix the client read boundary before migration.
BEGIN;
LOCK TABLE public.user_data, public.review_logs, public.daily_stats IN SHARE ROW EXCLUSIVE MODE NOWAIT;
DO $guard$
BEGIN
 IF EXISTS (SELECT 1 FROM public.user_data WHERE
   (data ? 'logs' AND jsonb_typeof(data->'logs') IS DISTINCT FROM 'array')
   OR (data ? 'daily' AND jsonb_typeof(data->'daily') IS DISTINCT FROM 'object'))
 THEN RAISE EXCEPTION 'legacy backup shape changed'; END IF;
 IF EXISTS (SELECT 1 FROM public.user_data u
 CROSS JOIN LATERAL jsonb_to_recordset(coalesce(u.data->'logs','[]'::jsonb))
 AS x(card_id text, reviewed_at bigint, grade integer)
 WHERE x.card_id IS NULL OR x.card_id='' OR x.reviewed_at IS NULL OR x.reviewed_at<=0 OR x.grade IS NULL OR x.grade NOT BETWEEN 1 AND 4)
 THEN RAISE EXCEPTION 'invalid legacy log key or grade'; END IF;
 IF EXISTS (SELECT 1 FROM public.user_data u
 CROSS JOIN LATERAL jsonb_to_recordset(coalesce(u.data->'logs','[]'::jsonb))
 AS x(card_id text, reviewed_at bigint) GROUP BY u.user_id,x.card_id,x.reviewed_at HAVING count(*)>1)
 THEN RAISE EXCEPTION 'duplicate legacy log keys'; END IF;
 IF EXISTS (SELECT 1 FROM public.user_data u
 CROSS JOIN LATERAL jsonb_each(coalesce(u.data->'daily','{}'::jsonb)) j
 WHERE jsonb_typeof(j.value) IS DISTINCT FROM 'object' OR j.key !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
 THEN RAISE EXCEPTION 'invalid legacy daily record'; END IF;
END;
$guard$;
WITH legacy AS (
 SELECT u.user_id,x.* FROM public.user_data u
 CROSS JOIN LATERAL jsonb_to_recordset(coalesce(u.data->'logs','[]'::jsonb))
 AS x(card_id text,reviewed_at bigint,grade integer,correct boolean,elapsed_days double precision,format text,duration_ms integer,s_before double precision,d_before double precision,s_after double precision,d_after double precision)
), inserted AS (
 INSERT INTO public.review_logs(user_id,card_id,reviewed_at,grade,correct,elapsed_days,format,duration_ms,s_before,d_before,s_after,d_after)
 SELECT user_id,card_id,reviewed_at,grade,correct,elapsed_days,format,duration_ms,s_before,d_before,s_after,d_after FROM legacy
 ON CONFLICT(user_id,card_id,reviewed_at) DO NOTHING
 RETURNING 1
) SELECT count(*) AS inserted_review_logs FROM inserted;
WITH inserted AS (
 INSERT INTO public.daily_stats(user_id,day,stats)
 SELECT u.user_id,j.key::date,j.value FROM public.user_data u
 CROSS JOIN LATERAL jsonb_each(coalesce(u.data->'daily','{}'::jsonb)) j
 ON CONFLICT(user_id,day) DO NOTHING
 RETURNING 1
) SELECT count(*) AS inserted_daily_records FROM inserted;
DO $verify$
BEGIN
 IF EXISTS (SELECT 1 FROM public.user_data u
 CROSS JOIN LATERAL jsonb_to_recordset(coalesce(u.data->'logs','[]'::jsonb))
 AS x(card_id text,reviewed_at bigint)
 WHERE NOT EXISTS (SELECT 1 FROM public.review_logs r WHERE r.user_id=u.user_id AND r.card_id=x.card_id AND r.reviewed_at=x.reviewed_at))
 THEN RAISE EXCEPTION 'legacy log backfill incomplete'; END IF;
 IF EXISTS (SELECT 1 FROM public.user_data u
 CROSS JOIN LATERAL jsonb_each(coalesce(u.data->'daily','{}'::jsonb)) j
 WHERE NOT EXISTS (SELECT 1 FROM public.daily_stats d WHERE d.user_id=u.user_id AND d.day=j.key::date))
 THEN RAISE EXCEPTION 'legacy daily backfill incomplete'; END IF;
END;
$verify$;
-- Intentionally rollback by default. Review counts and all tests on isolated DB.
ROLLBACK;
-- A separately authorized, reviewed production migration must explicitly commit.
