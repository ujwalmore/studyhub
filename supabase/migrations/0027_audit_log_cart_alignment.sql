-- StudyHub: align the owner audit-log RPC with the frontend.
-- Run after 0026. Idempotent. No deploy/cart database change is needed:
-- cart persistence is scoped in the browser as sh_cart:<user_id>.
--
-- Live wrapper variants returned:
--   id, actor_id, action, target, details, created_at, owner
-- Frontend canonical shape:
--   id, actor_id, actor_email, actor_role, action, entity_type,
--   entity_id, summary, metadata, created_at
-- The frontend now normalizes both shapes; this migration also makes the
-- database return the canonical shape. DROP is required because
-- CREATE OR REPLACE cannot change a function's return type.

-- 1) Owner identity: frontend isOwner is the owner email; database is_owner
--    additionally requires the matching profile to be role='admin' and not
--    suspended. Repair that profile row if it drifted, then re-assert the
--    strict check (never email-claim-only).
update public.profiles
   set role = 'admin', suspended = false
 where lower(email) = 'studyhubowner@gmail.com'
   and (role is distinct from 'admin' or coalesce(suspended, false));

create or replace function public.is_owner()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.profiles
     where id = auth.uid()
       and lower(email) = 'studyhubowner@gmail.com'
       and role = 'admin'
       and not coalesce(suspended, false)
  );
$$;
revoke all on function public.is_owner() from public, anon;
grant execute on function public.is_owner() to authenticated;

-- 2) Ensure canonical audit columns exist even if the live table was created
--    by the wrapper variant (target/details/owner).
create table if not exists public.admin_audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references auth.users(id) on delete set null,
  actor_email text,
  actor_role text,
  action text not null default 'admin_action',
  entity_type text not null default 'record',
  entity_id text not null default '',
  summary text not null default '',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.admin_audit_log
  add column if not exists actor_id uuid references auth.users(id) on delete set null,
  add column if not exists actor_email text,
  add column if not exists actor_role text,
  add column if not exists action text,
  add column if not exists entity_type text,
  add column if not exists entity_id text,
  add column if not exists summary text,
  add column if not exists metadata jsonb not null default '{}'::jsonb,
  add column if not exists created_at timestamptz not null default now();

-- Backfill canonical columns from wrapper columns when they exist.
do $$
declare
  has_target boolean := exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'admin_audit_log'
       and column_name = 'target');
  has_details boolean := exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'admin_audit_log'
       and column_name = 'details');
  has_owner boolean := exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'admin_audit_log'
       and column_name = 'owner');
begin
  if has_details then
    execute $sql$
      update public.admin_audit_log
         set metadata = case
               when details is null then coalesce(metadata, '{}'::jsonb)
               when jsonb_typeof(to_jsonb(details)) = 'object' then to_jsonb(details)
               else jsonb_build_object('message', details::text)
             end,
             summary = coalesce(nullif(summary, ''),
               nullif(to_jsonb(details) ->> 'summary', ''),
               nullif(to_jsonb(details) ->> 'message', ''),
               case when jsonb_typeof(to_jsonb(details)) = 'string'
                    then details::text end)
       where metadata is null or metadata = '{}'::jsonb
          or summary is null or summary = ''
    $sql$;
  end if;
  if has_target then
    execute $sql$
      update public.admin_audit_log
         set entity_type = coalesce(nullif(entity_type, ''),
               case when target::text like '%:%'
                    then split_part(target::text, ':', 1) else 'record' end),
             entity_id = coalesce(nullif(entity_id, ''),
               case when target::text like '%:%'
                    then substr(target::text, position(':' in target::text) + 1)
                    else target::text end)
       where entity_type is null or entity_type = ''
          or entity_id is null or entity_id = ''
    $sql$;
  end if;
  if has_owner then
    execute $sql$
      update public.admin_audit_log
         set actor_email = coalesce(nullif(actor_email, ''),
               case when owner then 'studyhubowner@gmail.com' end),
             actor_role = coalesce(nullif(actor_role, ''),
               case when owner then 'admin' end)
       where owner
    $sql$;
  end if;
end $$;

update public.admin_audit_log
   set action = coalesce(nullif(action, ''), 'admin_action'),
       entity_type = coalesce(nullif(entity_type, ''), 'record'),
       entity_id = coalesce(entity_id, ''),
       summary = coalesce(nullif(summary, ''),
         replace(coalesce(nullif(action, ''), 'admin_action'), '_', ' ')),
       metadata = coalesce(metadata, '{}'::jsonb),
       created_at = coalesce(created_at, now())
 where action is null or action = ''
    or entity_type is null or entity_type = ''
    or entity_id is null
    or summary is null or summary = ''
    or metadata is null
    or created_at is null;

alter table public.admin_audit_log enable row level security;
revoke all on table public.admin_audit_log from public, anon, authenticated;
grant select on table public.admin_audit_log to authenticated;
drop policy if exists "owner reads admin audit log" on public.admin_audit_log;
create policy "owner reads admin audit log"
  on public.admin_audit_log
  for select
  to authenticated
  using (public.is_owner());

-- 3) Canonical owner-only RPC. Drop first: live return type may differ.
drop function if exists public.admin_audit_log_recent(integer);
create function public.admin_audit_log_recent(p_limit integer default 100)
returns table (
  id uuid,
  actor_id uuid,
  actor_email text,
  actor_role text,
  action text,
  entity_type text,
  entity_id text,
  summary text,
  metadata jsonb,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_owner() then
    raise exception 'Only the owner can view the admin audit log.';
  end if;
  return query
    select l.id,
           l.actor_id,
           l.actor_email,
           l.actor_role,
           coalesce(nullif(l.action, ''), 'admin_action'),
           coalesce(nullif(l.entity_type, ''), 'record'),
           coalesce(l.entity_id, ''),
           coalesce(nullif(l.summary, ''),
             replace(coalesce(nullif(l.action, ''), 'admin_action'), '_', ' ')),
           coalesce(l.metadata, '{}'::jsonb),
           l.created_at
      from public.admin_audit_log l
     order by l.created_at desc
     limit least(greatest(coalesce(p_limit, 100), 1), 200);
end;
$$;

revoke all on function public.admin_audit_log_recent(integer) from public, anon;
grant execute on function public.admin_audit_log_recent(integer) to authenticated;

notify pgrst, 'reload schema';
