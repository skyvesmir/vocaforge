WITH current_acl AS (
  SELECT c.oid AS relation, a.grantee, a.grantor, a.privilege_type, a.is_grantable
  FROM pg_class AS c CROSS JOIN LATERAL aclexplode(c.relacl) AS a
  WHERE c.oid IN ('public.user_data'::regclass, 'public.card_states'::regclass,
                  'public.review_logs'::regclass, 'public.daily_stats'::regclass)
)
SELECT public.vf_test_assert(NOT EXISTS ((TABLE current_acl EXCEPT ALL TABLE public.vf_test_acl_before)
                                        UNION ALL (TABLE public.vf_test_acl_before EXCEPT ALL TABLE current_acl)),
                            'exact table ACL round-trip');
WITH current_col_acl AS (
  SELECT c.attrelid AS relation, c.attname AS col, a.grantee, a.grantor, a.privilege_type, a.is_grantable
  FROM pg_attribute AS c CROSS JOIN LATERAL aclexplode(c.attacl) AS a
  WHERE c.attrelid IN ('public.user_data'::regclass, 'public.card_states'::regclass,
                       'public.review_logs'::regclass, 'public.daily_stats'::regclass) AND NOT c.attisdropped
)
SELECT public.vf_test_assert(NOT EXISTS ((TABLE current_col_acl EXCEPT ALL TABLE public.vf_test_col_acl_before)
                                        UNION ALL (TABLE public.vf_test_col_acl_before EXCEPT ALL TABLE current_col_acl)),
                            'exact column ACL and grant-option round-trip');
WITH current_policy AS (
  SELECT polrelid, polname, polcmd, polpermissive, polroles,
         pg_get_expr(polqual, polrelid) AS u, pg_get_expr(polwithcheck, polrelid) AS c
  FROM pg_policy WHERE polrelid IN ('public.user_data'::regclass, 'public.card_states'::regclass,
                                   'public.review_logs'::regclass, 'public.daily_stats'::regclass)
)
SELECT public.vf_test_assert(NOT EXISTS ((TABLE current_policy EXCEPT ALL TABLE public.vf_test_policy_before)
                                        UNION ALL (TABLE public.vf_test_policy_before EXCEPT ALL TABLE current_policy)),
                            'exact RLS policy round-trip');
SELECT public.vf_test_assert(exists (SELECT 1 FROM public.review_logs WHERE reviewed_at = 101 AND correct IS NULL),
                            'schema rollback retains migrated rows');
SELECT public.vf_test_assert(exists (SELECT 1 FROM public.user_data WHERE data->'settings'->>'limit' = '250'),
                            'schema rollback retains saved settings');
