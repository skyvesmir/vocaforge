-- Synthetic approximation of the audited schemas. No production URLs, rows, or secrets.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
CREATE TABLE auth.users (id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT (nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'sub')::uuid
$$;
CREATE FUNCTION public.vf_test_assert(ok boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'assertion failed: %', label; END IF;
  RAISE NOTICE 'PASS %', label;
END;
$$;

CREATE TABLE public.user_data (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  data jsonb, updated_at timestamptz DEFAULT now(), updated_at_ms bigint
);
CREATE TABLE public.card_states (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  card_id text NOT NULL, state text, due bigint, stability double precision, difficulty double precision,
  reps integer, lapses integer, last_review bigint, suspended boolean, updated_at_ms bigint,
  PRIMARY KEY (user_id, card_id)
);
CREATE TABLE public.review_logs (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  card_id text NOT NULL, reviewed_at bigint NOT NULL, grade integer NOT NULL CHECK (grade BETWEEN 1 AND 4),
  correct boolean, elapsed_days double precision, format text, duration_ms integer,
  s_before double precision, d_before double precision, s_after double precision, d_after double precision,
  PRIMARY KEY (user_id, card_id, reviewed_at)
);
CREATE TABLE public.daily_stats (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  day date NOT NULL, stats jsonb NOT NULL, PRIMARY KEY (user_id, day)
);
ALTER TABLE public.user_data ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.card_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.review_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_stats ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own rows" ON public.user_data USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "own card_states" ON public.card_states TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "own review_logs" ON public.review_logs USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "own daily_stats" ON public.daily_stats TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
GRANT ALL ON public.user_data, public.card_states, public.review_logs, public.daily_stats TO anon, authenticated, service_role;
GRANT SELECT (data) ON public.user_data TO PUBLIC;
GRANT UPDATE (data) ON public.user_data TO authenticated WITH GRANT OPTION;
GRANT REFERENCES (day) ON public.daily_stats TO anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;

INSERT INTO auth.users VALUES
  ('00000000-0000-0000-0000-000000000001'), ('00000000-0000-0000-0000-000000000002'),
  ('00000000-0000-0000-0000-000000000003'), ('00000000-0000-0000-0000-000000000004');
INSERT INTO public.user_data VALUES ('00000000-0000-0000-0000-000000000001', '{
  "settings":{"limit":100},"seen":["old"],"reviewCount":6,
  "cards":{"legacy-card":{"state":"review","last_review":100,"due":300,"stability":3,"difficulty":5,"reps":2,"lapses":1},
           "new-card":{"state":"new","last_review":0,"due":0,"reps":0},
           "shared-card":{"state":"review","last_review":100,"due":300,"reps":2}},
  "logs":[{"card_id":"shared-card","reviewed_at":100,"grade":3},{"card_id":"legacy-card","reviewed_at":101,"grade":4},
          {"card_id":"legacy-card","reviewed_at":102,"grade":2,"correct":false,"elapsed_days":1.5,"format":"mcq","duration_ms":432,"s_before":1,"s_after":2}],
  "daily":{"2026-12-01":{"review":6,"future":{"x":1}},"2026-12-02":{"review":999,"new":120}}
}', '2026-11-23T12:00:00Z', 1234);
INSERT INTO public.card_states (user_id, card_id, state, reps, last_review, updated_at_ms) VALUES
 ('00000000-0000-0000-0000-000000000001', 'shared-card', 'review', 4, 900, 900),
 ('00000000-0000-0000-0000-000000000002', 'shared-card', 'review', 9, 900, 900);
INSERT INTO public.review_logs (user_id, card_id, reviewed_at, grade, correct) VALUES
 ('00000000-0000-0000-0000-000000000001', 'shared-card', 100, 1, true);
INSERT INTO public.daily_stats VALUES
 ('00000000-0000-0000-0000-000000000001', '2026-12-02', '{"review":11,"new":5,"modern":true}'),
 ('00000000-0000-0000-0000-000000000002', '2026-12-02', '{"review":21,"new":5}');

-- Retain all original direct privileges and RLS definitions for round-trip assertions.
CREATE TABLE public.vf_test_acl_before AS
SELECT c.oid AS relation, a.grantee, a.grantor, a.privilege_type, a.is_grantable
FROM pg_class AS c CROSS JOIN LATERAL aclexplode(c.relacl) AS a
WHERE c.oid IN ('public.user_data'::regclass, 'public.card_states'::regclass,
                'public.review_logs'::regclass, 'public.daily_stats'::regclass);
CREATE TABLE public.vf_test_col_acl_before AS
SELECT c.attrelid AS relation, c.attname AS col, a.grantee, a.grantor, a.privilege_type, a.is_grantable
FROM pg_attribute AS c CROSS JOIN LATERAL aclexplode(c.attacl) AS a
WHERE c.attrelid IN ('public.user_data'::regclass, 'public.card_states'::regclass,
                     'public.review_logs'::regclass, 'public.daily_stats'::regclass) AND NOT c.attisdropped;
CREATE TABLE public.vf_test_policy_before AS
SELECT polrelid, polname, polcmd, polpermissive, polroles, pg_get_expr(polqual, polrelid) AS u,
       pg_get_expr(polwithcheck, polrelid) AS c
FROM pg_policy WHERE polrelid IN ('public.user_data'::regclass, 'public.card_states'::regclass,
                                 'public.review_logs'::regclass, 'public.daily_stats'::regclass);
