-- Make the one-time lookup explicit to both the planner and the Supabase
-- advisor. Keep the owner predicate identical for reads and writes.
do $$
declare
  target text;
begin
  foreach target in array array['account','projection','event'] loop
    execute format($policy$
      alter policy owner_scope on vf_cloud.%I to vf_api
      using (owner = nullif((select current_setting('vf_cloud.owner', true)), '')::uuid)
      with check (owner = nullif((select current_setting('vf_cloud.owner', true)), '')::uuid)
    $policy$,target);
  end loop;
end
$$;
