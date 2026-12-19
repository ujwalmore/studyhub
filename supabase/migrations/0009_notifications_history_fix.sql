-- StudyHub: fix admin Notification History showing empty after sending.
-- Run AFTER 0008 in Supabase SQL Editor. Safe to re-run.
--
-- Causes covered:
--   * notifications table created by an earlier/partial script with alternate
--     column names (recipient/message/url) or missing columns;
--   * no explicit admin-read-all SELECT policy;
--   * frontend needs a reliable history source even if table RLS differs,
--     hence admin_notifications() / my_notifications() RPC fallbacks.

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  title text not null default '',
  body text not null default '',
  link text,
  recipient_id uuid references auth.users(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.notifications
  add column if not exists title text,
  add column if not exists body text,
  add column if not exists link text,
  add column if not exists recipient_id uuid,
  add column if not exists created_by uuid,
  add column if not exists created_at timestamptz default now();

-- Copy data from alternate column names if a partial migration used them.
do $$
declare
  cols text[];
begin
  select array_agg(column_name) into cols
    from information_schema.columns
   where table_schema = 'public' and table_name = 'notifications';
  if 'recipient' = any(cols) then
    execute 'update public.notifications set recipient_id = recipient::uuid where recipient_id is null and recipient is not null';
  end if;
  if 'user_id' = any(cols) then
    execute 'update public.notifications set recipient_id = user_id::uuid where recipient_id is null and user_id is not null';
  end if;
  if 'student_id' = any(cols) then
    execute 'update public.notifications set recipient_id = student_id::uuid where recipient_id is null and student_id is not null';
  end if;
  if 'message' = any(cols) then
    execute 'update public.notifications set body = message where (body is null or body = '''') and message is not null';
  end if;
  if 'url' = any(cols) then
    execute 'update public.notifications set link = url where link is null and url is not null';
  end if;
  if 'action_url' = any(cols) then
    execute 'update public.notifications set link = action_url where link is null and action_url is not null';
  end if;
  if 'inserted_at' = any(cols) then
    execute 'update public.notifications set created_at = inserted_at where created_at is null and inserted_at is not null';
  end if;
end $$;

update public.notifications set created_at = now() where created_at is null;
update public.notifications set title = 'Notification' where title is null;
update public.notifications set body = '' where body is null;

alter table public.notifications enable row level security;

drop policy if exists "read announcements and own notifications" on public.notifications;
create policy "read announcements and own notifications" on public.notifications
  for select to anon, authenticated
  using (recipient_id is null or recipient_id = auth.uid() or public.is_admin());

drop policy if exists "admin reads all notifications" on public.notifications;
create policy "admin reads all notifications" on public.notifications
  for select to authenticated
  using (public.is_admin());

drop policy if exists "admin sends notifications" on public.notifications;
create policy "admin sends notifications" on public.notifications
  for insert to authenticated
  with check (public.is_admin() and (created_by is null or created_by = auth.uid()));

drop policy if exists "admin deletes notifications" on public.notifications;
create policy "admin deletes notifications" on public.notifications
  for delete to authenticated
  using (public.is_admin());

revoke all on public.notifications from anon, authenticated;
grant select on public.notifications to anon, authenticated;
grant insert, delete on public.notifications to authenticated; -- RLS: admin only

-- Reliable history fallbacks for the frontend.
create or replace function public.admin_notifications()
returns setof public.notifications
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Admin only';
  end if;
  return query
    select * from public.notifications
     order by created_at desc nulls last
     limit 100;
end $$;

create or replace function public.my_notifications()
returns setof public.notifications
language sql
stable
security definer
set search_path = public
as $$
  select * from public.notifications
   where recipient_id is null
      or recipient_id = auth.uid()
      or public.is_admin()
   order by created_at desc nulls last
   limit 100;
$$;

revoke all on function public.admin_notifications() from public, anon;
revoke all on function public.my_notifications() from public;
grant execute on function public.admin_notifications() to authenticated;
grant execute on function public.my_notifications() to anon, authenticated;

notify pgrst, 'reload schema';
