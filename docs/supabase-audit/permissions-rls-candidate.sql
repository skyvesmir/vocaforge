-- SB-07/08 REVIEW CANDIDATE, separate from data migration and sync behavior.
-- RLS ownership remains identical for authenticated clients. Retain existing ordinary DML
-- privileges until reset/import and mixed-version use are audited.
BEGIN;
REVOKE TRUNCATE, TRIGGER, REFERENCES ON public.user_data,public.card_states,public.review_logs,public.daily_stats FROM anon,authenticated;
ALTER POLICY "own rows" ON public.user_data TO authenticated
USING ((SELECT auth.uid())=user_id) WITH CHECK ((SELECT auth.uid())=user_id);
ALTER POLICY "own card_states" ON public.card_states TO authenticated
USING ((SELECT auth.uid())=user_id) WITH CHECK ((SELECT auth.uid())=user_id);
ALTER POLICY "own review_logs" ON public.review_logs TO authenticated
USING ((SELECT auth.uid())=user_id) WITH CHECK ((SELECT auth.uid())=user_id);
ALTER POLICY "own daily_stats" ON public.daily_stats TO authenticated
USING ((SELECT auth.uid())=user_id) WITH CHECK ((SELECT auth.uid())=user_id);
COMMIT;
-- Before production apply, capture effective ACL/policies, test two synthetic users + anon
-- in isolated DB, including INSERT/SELECT/UPDATE/UPSERT and cross-account rejection.
-- Rollback must restore exact captured ACLs and policy definitions, not broad defaults.
