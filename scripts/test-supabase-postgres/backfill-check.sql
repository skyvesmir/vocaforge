SELECT public.vf_test_assert((SELECT count(*) FROM public.user_data) = 1, 'legacy archive retained');
SELECT public.vf_test_assert((SELECT count(*) FROM public.review_logs) = 3, 'backfill distinct log keys');
SELECT public.vf_test_assert((SELECT correct IS NULL AND elapsed_days IS NULL AND duration_ms IS NULL
                              FROM public.review_logs WHERE reviewed_at = 101), 'unknown log details remain NULL');
SELECT public.vf_test_assert((SELECT correct IS FALSE AND elapsed_days = 1.5 AND format = 'mcq' AND duration_ms = 432
                            AND s_before = 1 AND s_after = 2 FROM public.review_logs WHERE reviewed_at = 102), 'known log details survive');
SELECT public.vf_test_assert((SELECT correct IS TRUE AND grade = 1 FROM public.review_logs WHERE reviewed_at = 100), 'collision preserves existing log');
SELECT public.vf_test_assert((SELECT count(*) FROM public.card_states) = 4, 'backfill distinct card keys');
SELECT public.vf_test_assert((SELECT updated_at_ms = 100 AND last_review = 100 AND stability = 3 AND difficulty = 5
                            AND due = 300 AND reps = 2 AND lapses = 1 AND suspended IS NULL
                            FROM public.card_states WHERE card_id = 'legacy-card'), 'legacy card fields and timestamp fallback');
SELECT public.vf_test_assert((SELECT updated_at_ms = 0 FROM public.card_states WHERE card_id = 'new-card'), 'unstudied legacy card retained');
SELECT public.vf_test_assert((SELECT updated_at_ms = 900 AND reps = 4 FROM public.card_states WHERE card_id = 'shared-card'
                              AND user_id = '00000000-0000-0000-0000-000000000001'), 'existing card retained');
SELECT public.vf_test_assert((SELECT count(*) FROM public.daily_stats) = 3, 'backfill distinct daily keys');
SELECT public.vf_test_assert((SELECT stats = '{"review":6,"future":{"x":1}}' FROM public.daily_stats
                             WHERE day = '2026-12-01'), 'sparse and unknown daily fields retained exactly on insert');
SELECT public.vf_test_assert((SELECT stats = '{"review":11,"new":5,"modern":true}' FROM public.daily_stats
                             WHERE day = '2026-12-02' AND user_id = '00000000-0000-0000-0000-000000000001'), 'daily collision preserves current content');
