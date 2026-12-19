-- Supabase only. The worker may ask a yes/no question for an attested
-- owner/session pair, never read Auth users, tokens or session rows.
create function vf_cloud.session_active(p_owner uuid, p_session uuid, p_exp bigint)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog
as $$
  select exists (
    select 1 from auth.sessions s
    where s.id = p_session and s.user_id = p_owner
      and p_exp > extract(epoch from statement_timestamp())
      and (s.not_after is null or s.not_after > statement_timestamp())
  )
$$;

revoke all on function vf_cloud.session_active(uuid, uuid, bigint) from public;
do $$
declare
  role_name text;
begin
  for role_name in select rolname from pg_catalog.pg_roles where rolname in ('anon', 'authenticated', 'service_role') loop
    execute format('revoke all on function vf_cloud.session_active(uuid, uuid, bigint) from %I', role_name);
  end loop;
end
$$;
grant execute on function vf_cloud.session_active(uuid, uuid, bigint) to vf_api;
