-- The same account on two devices. A's learning is local while B synchronizes a stale snapshot first.
BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001"}';
INSERT INTO public.card_states (user_id,card_id,state,reps,last_review,updated_at_ms)
VALUES ('00000000-0000-0000-0000-000000000001','two-device','review',100,100,100);
INSERT INTO public.daily_stats VALUES
 ('00000000-0000-0000-0000-000000000001','2026-12-29','{"review":10,"new":2}');
COMMIT;

-- Device B connects with an older card and its own new count plus log.
BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001"}';
UPDATE public.card_states SET reps=90,last_review=90,updated_at_ms=90 WHERE card_id='two-device';
UPDATE public.daily_stats SET stats='{"review":10,"new":5}' WHERE day='2026-12-29';
INSERT INTO public.review_logs (user_id,card_id,reviewed_at,grade,correct)
VALUES ('00000000-0000-0000-0000-000000000001','two-device',91,2,false);
COMMIT;

-- Device A reconnects with newer card state, an additional log, and increasing review count.
BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001"}';
UPDATE public.card_states SET reps=101,last_review=110,updated_at_ms=110 WHERE card_id='two-device' AND updated_at_ms<110;
UPDATE public.daily_stats SET stats='{"review":12,"new":2}' WHERE day='2026-12-29';
INSERT INTO public.review_logs (user_id,card_id,reviewed_at,grade,correct)
VALUES ('00000000-0000-0000-0000-000000000001','two-device',110,3,true);
COMMIT;

-- Response-lost retry from B: card remains newer on server; both clients reload the same rows.
BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001"}';
UPDATE public.card_states SET reps=90,last_review=90,updated_at_ms=90 WHERE card_id='two-device';
UPDATE public.daily_stats SET stats='{"review":10,"new":5}' WHERE day='2026-12-29';
INSERT INTO public.review_logs (user_id,card_id,reviewed_at,grade,correct)
VALUES ('00000000-0000-0000-0000-000000000001','two-device',91,2,false) ON CONFLICT DO NOTHING;
SELECT public.vf_test_assert((SELECT reps=101 AND updated_at_ms=110 FROM public.card_states WHERE card_id='two-device') AND
 (SELECT array_agg(reviewed_at ORDER BY reviewed_at) = ARRAY[91,110]::bigint[] FROM public.review_logs WHERE card_id='two-device') AND
 (SELECT stats @> '{"review":12,"new":5}' FROM public.daily_stats WHERE day='2026-12-29'),
 'two-device B first/A second/retry retains new card, both logs and daily counts');
COMMIT;
