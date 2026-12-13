SET ROLE authenticated;
SET request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001"}';
SELECT public.vf_test_assert((SELECT count(*) FROM public.user_data) = 1 AND
   (SELECT settings_version FROM public.user_data) = 0, 'legacy settings row reads at version 0');
SELECT public.vf_test_assert(public.vf_save_settings_v1('00000000-0000-0000-0000-000000000001',0,'{"limit":100}','{"limit":250}') =
   '{"applied":true,"version":1,"settings":{"limit":250}}', 'CAS accepts current generation');
SELECT public.vf_test_assert(public.vf_save_settings_v1('00000000-0000-0000-0000-000000000001',0,'{"limit":100}','{"limit":150}') =
   '{"applied":false,"version":1,"settings":{"limit":250},"reason":"conflict"}', 'delayed settings CAS cannot roll back');
SELECT public.vf_test_assert(public.vf_save_settings_v1('00000000-0000-0000-0000-000000000001',1,'{"limit":250}','{"limit":250}') =
   '{"applied":true,"version":1,"settings":{"limit":250}}', 'unchanged settings keep generation');
SELECT public.vf_test_assert(public.vf_save_settings_v1('00000000-0000-0000-0000-000000000001',1,'{"limit":100}','{"limit":150}') =
   '{"applied":false,"version":1,"settings":{"limit":250},"reason":"conflict"}', 'same generation with a different observed settings snapshot conflicts');
SELECT public.vf_test_assert((SELECT data->>'settings' = '{"limit": 250}' AND data->'seen' = '["old"]'
    AND updated_at_ms = 1234 AND updated_at = '2026-11-23T12:00:00Z'::timestamptz FROM public.user_data),
    'legacy reader sees current settings with learning timestamp and archive intact');

DO $$
DECLARE
  me constant uuid := '00000000-0000-0000-0000-000000000001';
  other constant uuid := '00000000-0000-0000-0000-000000000002';
BEGIN
  BEGIN
    INSERT INTO public.user_data (user_id,data,updated_at_ms) VALUES (me,'{"settings":{"limit":150}}',99999)
    ON CONFLICT (user_id) DO UPDATE SET data = excluded.data, updated_at_ms = excluded.updated_at_ms;
    RAISE EXCEPTION 'old UPSERT was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    UPDATE public.user_data SET settings_version = 0 WHERE user_id = me;
    RAISE EXCEPTION 'direct version UPDATE was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.vf_save_settings_v1(other,1,NULL,'{"limit":150}');
    RAISE EXCEPTION 'settings RPC accepted a mismatched auth account';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.vf_save_settings_v1(me,1,NULL,'[123]');
    RAISE EXCEPTION 'settings RPC accepted invalid payload';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    TRUNCATE public.daily_stats;
    RAISE EXCEPTION 'TRUNCATE was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    DELETE FROM public.daily_stats;
    RAISE EXCEPTION 'DELETE was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    UPDATE public.review_logs SET correct = false;
    RAISE EXCEPTION 'mutable review logs';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    INSERT INTO public.daily_stats VALUES (other,'2026-12-02','{}')
    ON CONFLICT (user_id, day) DO UPDATE SET stats = excluded.stats;
    RAISE EXCEPTION 'victim UPSERT was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    INSERT INTO public.card_states (user_id,card_id,state,updated_at_ms) VALUES (other,'no','new',0);
    RAISE EXCEPTION 'foreign card INSERT was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    INSERT INTO public.review_logs (user_id,card_id,reviewed_at,grade) VALUES (other,'no',1,4);
    RAISE EXCEPTION 'foreign log INSERT was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    UPDATE public.daily_stats SET user_id=other WHERE day='2026-12-02';
    RAISE EXCEPTION 'daily key UPDATE was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$$;
SELECT public.vf_test_assert((SELECT count(*) FROM public.daily_stats) = 2 AND
  (SELECT count(*) FROM public.card_states) = 3 AND (SELECT count(*) FROM public.review_logs) = 3,
  'authenticated reads exactly own rows across all tables');
WITH changed AS (UPDATE public.daily_stats SET stats='{}' WHERE user_id='00000000-0000-0000-0000-000000000002' RETURNING 1)
SELECT public.vf_test_assert((SELECT count(*) FROM changed) = 0, 'foreign UPDATE sees no rows');

-- The live app uses INSERT for fresh, excepts a duplicate, then issues a conditional UPDATE.
INSERT INTO public.card_states (user_id,card_id,state,last_review,reps,updated_at_ms) VALUES
  ('00000000-0000-0000-0000-000000000001','mix','review',100,1,100);
UPDATE public.card_states SET updated_at_ms = 200, last_review = 200, reps = 2 WHERE card_id = 'mix' AND updated_at_ms < 200;
UPDATE public.card_states SET updated_at_ms = 150, last_review = 150, reps = 9 WHERE card_id = 'mix';
INSERT INTO public.card_states (user_id,card_id,state,last_review,reps,updated_at_ms) VALUES
  ('00000000-0000-0000-0000-000000000001','mix','review',200,299,200)
ON CONFLICT (user_id,card_id) DO UPDATE SET updated_at_ms = excluded.updated_at_ms, last_review = excluded.last_review, reps = excluded.reps;
SELECT public.vf_test_assert((SELECT updated_at_ms=200 AND last_review=200 AND reps=2 FROM public.card_states WHERE card_id='mix'),
  'older UPDATE and conflicting equal-time UPSERT keep first committed newer state');
INSERT INTO public.card_states (user_id,card_id,state,last_review,reps,updated_at_ms) VALUES
  ('00000000-0000-0000-0000-000000000001','unstudied','new',0,0,0),
  ('00000000-0000-0000-0000-000000000001','skew-within-window','review',0,1,
    floor(extract(epoch FROM clock_timestamp() + interval '4 minutes') * 1000)::bigint);
DO $$
DECLARE me constant uuid := '00000000-0000-0000-0000-000000000001';
BEGIN
  BEGIN
    INSERT INTO public.card_states (user_id,card_id,state,last_review,updated_at_ms)
    VALUES (me,'skew-outside-window','review',0,floor(extract(epoch FROM clock_timestamp() + interval '10 minutes') * 1000)::bigint);
    RAISE EXCEPTION 'large positive clock skew was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    UPDATE public.card_states SET updated_at_ms=199 WHERE card_id='mix';
    RAISE EXCEPTION 'update before last review was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    INSERT INTO public.card_states (user_id,card_id,state,updated_at_ms) VALUES (me,'bad-null','review',NULL);
    RAISE EXCEPTION 'NULL card timestamp was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    INSERT INTO public.card_states (user_id,card_id,state,updated_at_ms) VALUES (me,'bad-zero','review',0);
    RAISE EXCEPTION 'zero studied timestamp was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    INSERT INTO public.card_states (user_id,card_id,state,updated_at_ms) VALUES (me,'bad-negative','new',-1);
    RAISE EXCEPTION 'negative timestamp was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    INSERT INTO public.daily_stats VALUES (me,'2026-12-11','[]');
    RAISE EXCEPTION 'non-object daily INSERT';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    UPDATE public.daily_stats SET stats='{"sessionStarts":[{"startedAt":123,"dueDone":8}]}' WHERE day='2026-12-02';
    RAISE EXCEPTION 'malformed daily session key was overwritten';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    UPDATE public.daily_stats SET stats='{"themes":{"legacy":[1,2]}}' WHERE day='2026-12-02';
    RAISE EXCEPTION 'malformed theme silently dropped';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    UPDATE public.daily_stats SET stats='null' WHERE day='2026-12-02';
    RAISE EXCEPTION 'null daily UPDATE';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END;
$$;
SELECT public.vf_test_assert((SELECT updated_at_ms=0 FROM public.card_states WHERE card_id='unstudied') AND
  (SELECT count(*) FROM public.card_states WHERE card_id LIKE 'bad-%' OR card_id='skew-outside-window')=0,
  'card timestamp validation and valid unstudied stamp');

INSERT INTO public.review_logs (user_id,card_id,reviewed_at,grade,correct) VALUES
  ('00000000-0000-0000-0000-000000000001','mix',200,3,NULL)
ON CONFLICT (user_id,card_id,reviewed_at) DO NOTHING;
INSERT INTO public.review_logs (user_id,card_id,reviewed_at,grade,correct) VALUES
  ('00000000-0000-0000-0000-000000000001','mix',200,2,false)
ON CONFLICT (user_id,card_id,reviewed_at) DO NOTHING;
SELECT public.vf_test_assert((SELECT count(*) FROM public.review_logs WHERE card_id='mix')=1 AND
 (SELECT grade=3 AND correct IS NULL FROM public.review_logs WHERE card_id='mix'), 'append-only log retry is idempotent and preserves NULL');

-- Old read-merge-update strips fields it did not understand; the PG row preserves them.
INSERT INTO public.daily_stats VALUES ('00000000-0000-0000-0000-000000000001','2026-12-10',
  '{"review":12,"new":2,"studyMs":-1,"categories":["old","common","old"],"remote":{"a":1,"keep":true},
    "themes":{"topic":{"done":5,"correct":2,"extra":{"old":true}}},"game":{"upgrades":3,"unknown":"game"},
    "sessionStarts":[{"startedAt":"10:00","dueDone":8,"extra":{"old":true}}]}');
UPDATE public.daily_stats
SET stats = '{"review":10,"new":5,"studyMs":0,"categories":["common","fresh"],"remote":{"a":2,"incoming":true},
    "themes":{"topic":{"done":2,"correct":4,"extra":{"new":true}}},"game":{"upgrades":2,"crew":2},
    "sessionStarts":[{"startedAt":"09:00","dueDone":"99"},{"startedAt":"10:00","dueDone":9,"extra":{"new":true}}]}'
WHERE day='2026-12-10';
SELECT public.vf_test_assert((SELECT stats @> '{"review":12,"new":5,"studyMs":0,"remote":{"a":1,"keep":true,"incoming":true},
 "themes":{"topic":{"done":5,"correct":4,"extra":{"old":true,"new":true}}},"game":{"upgrades":3,"unknown":"game","crew":2}}'
 AND stats->'categories'='["old","common","fresh"]'
 AND stats->'sessionStarts'='[{"startedAt":"09:00","dueDone":0},{"startedAt":"10:00","dueDone":9,"extra":{"old":true,"new":true}}]'
 FROM public.daily_stats WHERE day='2026-12-10'), 'daily max, unions, order and unknown nested keys');

-- Switch identity within the authenticated role, like an API request with another JWT.
SET request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000002"}';
SELECT public.vf_test_assert((SELECT count(*) FROM public.user_data)=0 AND
 (SELECT count(*) FROM public.card_states)=1 AND (SELECT count(*) FROM public.daily_stats)=1 AND
 (SELECT count(*) FROM public.review_logs)=0, 'second authenticated identity cannot see first identity');
SELECT public.vf_test_assert(public.vf_save_settings_v1('00000000-0000-0000-0000-000000000002', 1, NULL, '{"limit":42}') =
  '{"applied":false,"version":0,"settings":null,"reason":"conflict"}', 'missing settings row conflicts with nonzero generation');
SELECT public.vf_test_assert(public.vf_save_settings_v1('00000000-0000-0000-0000-000000000002', 0, NULL, '{"limit":42}') =
  '{"applied":true,"version":1,"settings":{"limit":42}}', 'new account settings-only CAS');
SELECT public.vf_test_assert((SELECT data='{"settings":{"limit":42}}' AND updated_at_ms IS NULL FROM public.user_data),
  'settings-only row does not manufacture legacy learning data');
SET request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000004"}';
SELECT public.vf_test_assert(public.vf_save_settings_v1('00000000-0000-0000-0000-000000000004',0,'null'::jsonb,'{}') =
  '{"applied":true,"version":1,"settings":{}}', 'RPC treats JSON null and SQL NULL as no expected settings');
RESET ROLE;
SET ROLE anon;
RESET request.jwt.claims;
DO $$
BEGIN
  BEGIN
    PERFORM data FROM public.user_data;
    RAISE EXCEPTION 'anon SELECT permission';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.vf_save_settings_v1('00000000-0000-0000-0000-000000000002', 1, NULL, '{}');
    RAISE EXCEPTION 'anon settings execution';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$$;
RESET ROLE;
SET ROLE authenticated;
DO $$
BEGIN
  BEGIN
    PERFORM public.vf_save_settings_v1('00000000-0000-0000-0000-000000000002', 1, NULL, '{}');
    RAISE EXCEPTION 'settings execution without JWT';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$$;
RESET ROLE;
SET ROLE service_role;
SELECT public.vf_test_assert((SELECT count(*) FROM public.user_data)=3, 'service role retained admin reads');
UPDATE public.daily_stats SET stats='{"adminField":true}' WHERE day='2026-12-10';
RESET ROLE;

RESET ROLE;
BEGIN;
UPDATE public.user_data SET data='{"settings":[1]}' WHERE user_id='00000000-0000-0000-0000-000000000001';
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001"}';
DO $$
BEGIN
  PERFORM public.vf_save_settings_v1(auth.uid(),1,NULL,'{}');
  RAISE EXCEPTION 'malformed saved settings treated as absent';
EXCEPTION WHEN invalid_parameter_value THEN RAISE NOTICE 'PASS malformed settings protected';
END;
$$;
ROLLBACK;
