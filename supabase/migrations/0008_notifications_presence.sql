-- StudyHub: admin notifications (all students or individual) + live visitors.
-- Run AFTER 0001-0007 in Supabase SQL Editor. Safe to re-run.
--
-- Security:
--   * recipient_id NULL = announcement for everyone (guests may read it).
--   * recipient_id set  = only that student (and admin) can read it.
--   * Only public.is_admin() can insert/delete notifications.
--   * Students can only create/read their own notification_reads rows.
--   * Presence heartbeat stores only a random visitor id + last_seen;
--     the count RPC returns a number, never visitor identities.

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 160),
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  link text check (link is null or char_length(link) <= 1000),
  recipient_id uuid references auth.users(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists notifications_created_idx
  on public.notifications (created_at desc);
create index if not exists notifications_recipient_created_idx
  on public.notifications (recipient_id, created_at desc);

create table if not exists public.notification_reads (
  notification_id uuid not null references public.notifications(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (notification_id, user_id)
);
create index if not exists notification_reads_user_idx
  on public.notification_reads (user_id, read_at desc);

alter table public.notifications enable row level security;
alter table public.notification_reads enable row level security;

drop policy if exists "read announcements and own notifications" on public.notifications;
create policy "read announcements and own notifications" on public.notifications
  for select to anon, authenticated
  using (recipient_id is null or recipient_id = auth.uid() or public.is_admin());

drop policy if exists "admin sends notifications" on public.notifications;
create policy "admin sends notifications" on public.notifications
  for insert to authenticated
  with check (public.is_admin() and created_by = auth.uid());

drop policy if exists "admin deletes notifications" on public.notifications;
create policy "admin deletes notifications" on public.notifications
  for delete to authenticated
  using (public.is_admin());

drop policy if exists "own notification reads" on public.notification_reads;
create policy "own notification reads" on public.notification_reads
  for select to authenticated
  using (user_id = auth.uid() or public.is_admin());

drop policy if exists "mark own notifications read" on public.notification_reads;
create policy "mark own notifications read" on public.notification_reads
  for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists "update own notification reads" on public.notification_reads;
create policy "update own notification reads" on public.notification_reads
  for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

revoke all on public.notifications from anon, authenticated;
grant select on public.notifications to anon, authenticated;
grant insert, delete on public.notifications to authenticated; -- RLS: admin only

revoke all on public.notification_reads from anon, authenticated;
grant select, insert, update on public.notification_reads to authenticated; -- RLS: own rows

-- Realtime for the student bell (polling also runs as a fallback).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public' and tablename = 'notifications'
     ) then
    alter publication supabase_realtime add table public.notifications;
  end if;
exception when others then
  raise notice 'Could not add notifications to supabase_realtime: %', sqlerrm;
end $$;

-- ---------------------------------------------------------------------------
-- Live visitors heartbeat fallback (Realtime presence is primary in the UI)
-- ---------------------------------------------------------------------------
create table if not exists public.presence_heartbeats (
  visitor_id text primary key check (char_length(visitor_id) between 8 and 100),
  user_id uuid references auth.users(id) on delete set null,
  last_seen timestamptz not null default now()
);
create index if not exists presence_heartbeats_last_seen_idx
  on public.presence_heartbeats (last_seen desc);

alter table public.presence_heartbeats enable row level security;
-- No direct client access at all; only the RPCs below touch this table.
revoke all on public.presence_heartbeats from anon, authenticated;

create or replace function public.presence_heartbeat(p_visitor_id text)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  if p_visitor_id is null or char_length(p_visitor_id) not between 8 and 100 then
    raise exception 'Invalid visitor id';
  end if;
  insert into public.presence_heartbeats (visitor_id, user_id, last_seen)
  values (p_visitor_id, auth.uid(), now())
  on conflict (visitor_id) do update
    set user_id = excluded.user_id, last_seen = now();
  -- Opportunistic cleanup of stale rows.
  delete from public.presence_heartbeats
   where last_seen < now() - interval '10 minutes';
  select count(*)::integer into v_count
    from public.presence_heartbeats
   where last_seen > now() - interval '90 seconds';
  return greatest(v_count, 1);
end $$;

create or replace function public.live_visitor_count()
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select greatest(count(*)::integer, 0)
    from public.presence_heartbeats
   where last_seen > now() - interval '90 seconds';
$$;

revoke all on function public.presence_heartbeat(text) from public;
revoke all on function public.live_visitor_count() from public;
grant execute on function public.presence_heartbeat(text) to anon, authenticated;
grant execute on function public.live_visitor_count() to anon, authenticated;

notify pgrst, 'reload schema';
