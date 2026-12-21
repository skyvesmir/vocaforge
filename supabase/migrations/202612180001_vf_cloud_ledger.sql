-- The migration runs as the database administrator. Grant vf_api only to the
-- dedicated application login used by the trusted /astra server.
do $$
begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'vf_api') then
    create role vf_api nologin noinherit nobypassrls nocreatedb nocreaterole nosuperuser noreplication;
  elsif exists (
    select 1 from pg_catalog.pg_roles
    where rolname = 'vf_api' and (rolcanlogin or rolinherit or rolbypassrls or rolcreatedb or rolcreaterole or rolsuper or rolreplication)
  ) then
    raise exception 'Existing vf_api role has unexpected privileges';
  end if;
end
$$;

create schema vf_cloud;
revoke all on schema vf_cloud from public;

create table vf_cloud.account (
  owner uuid primary key,
  epoch integer not null default 0 check (epoch >= 0),
  revision bigint not null default 0 check (revision between 0 and 9007199254740991),
  meta jsonb not null default '{}'::jsonb check (jsonb_typeof(meta) = 'object')
);

-- Current projections are keyed independently so read and write cost depends
-- on the affected cards/days, even when the account has many reviews.
create table vf_cloud.projection (
  owner uuid not null references vf_cloud.account (owner),
  kind smallint not null check (kind between 1 and 4),
  key text not null,
  value jsonb not null,
  primary key (owner, kind, key)
);

-- Each event doubles as its operation's idempotency receipt. The server role
-- cannot update or delete it. The review log appears only in this stream.
create table vf_cloud.event (
  owner uuid not null references vf_cloud.account (owner),
  revision bigint not null check (revision between 1 and 9007199254740991),
  id uuid not null,
  epoch integer not null check (epoch >= 0),
  hash bytea not null check (octet_length(hash) = 32),
  patch jsonb not null check (jsonb_typeof(patch) = 'object'),
  patch_bytes integer not null check (patch_bytes > 0),
  primary key (owner, revision),
  unique (owner, id)
);

alter table vf_cloud.account enable row level security;
alter table vf_cloud.projection enable row level security;
alter table vf_cloud.event enable row level security;
alter table vf_cloud.account force row level security;
alter table vf_cloud.projection force row level security;
alter table vf_cloud.event force row level security;

create policy owner_scope on vf_cloud.account to vf_api
  using (owner = (select nullif(current_setting('vf_cloud.owner', true), '')::uuid))
  with check (owner = (select nullif(current_setting('vf_cloud.owner', true), '')::uuid));
create policy owner_scope on vf_cloud.projection to vf_api
  using (owner = (select nullif(current_setting('vf_cloud.owner', true), '')::uuid))
  with check (owner = (select nullif(current_setting('vf_cloud.owner', true), '')::uuid));
create policy owner_scope on vf_cloud.event to vf_api
  using (owner = (select nullif(current_setting('vf_cloud.owner', true), '')::uuid))
  with check (owner = (select nullif(current_setting('vf_cloud.owner', true), '')::uuid));

revoke all on all tables in schema vf_cloud from public;
do $$
declare
  role_name text;
begin
  for role_name in select rolname from pg_catalog.pg_roles where rolname in ('anon', 'authenticated', 'service_role') loop
    execute format('revoke all on schema vf_cloud from %I', role_name);
    execute format('revoke all on all tables in schema vf_cloud from %I', role_name);
  end loop;
end
$$;

grant usage on schema vf_cloud to vf_api;
grant select, insert, update on vf_cloud.account to vf_api;
grant select, insert, update, delete on vf_cloud.projection to vf_api;
grant select, insert on vf_cloud.event to vf_api;
