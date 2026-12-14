BEGIN;
INSERT INTO public.daily_stats
SELECT '00000000-0000-0000-0000-000000000001', '2000-01-01'::date + i, '{}'::jsonb FROM generate_series(1, 5000) i;
INSERT INTO public.daily_stats
SELECT '00000000-0000-0000-0000-000000000002', '2000-01-01'::date + i, '{}'::jsonb FROM generate_series(1, 5000) i;
ANALYZE public.daily_stats;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001"}';
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, BUFFERS) SELECT count(*) FROM public.daily_stats;
-- Also demonstrate the predicate evaluation on a scan instead of relying on the index.
SET LOCAL enable_indexscan = off;
SET LOCAL enable_indexonlyscan = off;
SET LOCAL enable_bitmapscan = off;
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, BUFFERS) SELECT count(*) FROM public.daily_stats;
SELECT public.vf_test_assert((SELECT count(*) FROM public.daily_stats) = 5001, 'RLS plan row set');
ROLLBACK;
