-- StudyHub: privacy hardening.
-- Run AFTER 0001-0021 in the Supabase SQL Editor (or `supabase db push`).
-- Safe to re-run. No catalogue, profile, payment, doubt or storage rows are
-- deleted. Existing doubt/answer author names that were derived from an
-- email prefix are replaced with the profile full name, or with
-- 'StudyHub Student' when no full name is available.
--
-- Frontend contract for this migration:
--   * Students select only the safe product/resource columns granted below.
--     products.file_path and resources.drive_file_id are admin-RPC only.
--   * Coupons have no direct student SELECT; checkout validation remains in
--     submit_manual_payment(), and admins list coupons through
--     admin_list_coupons().
--   * avatars/covers are private buckets. Authenticated clients sign object
--     paths; getPublicUrl() will no longer work for those buckets.
--   * profiles are readable only by their owner or the site owner. A
--     co-admin therefore gets no student contact list, but the existing
--     admin_set_student_suspended() RPC remains available to co-admins.
--   * Notifications, messages and presence require an authenticated user.
--
-- Rate limits use the Asia/Kolkata calendar day: quiz sessions 40/day/user
-- and 10/day/user/mapping, messages 10/day/user, doubts 10/day/user and
-- doubt answers 30/day/user. Manual payments are capped at five pending
-- rows per user.

-- ---------------------------------------------------------------------------
-- 1) Identity/suspension helpers
-- ---------------------------------------------------------------------------
-- Re-assert the 0014 definitions so this file does not silently retain a
-- weaker local variant. Suspended co-admins lose is_admin() immediately.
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

create or replace function public.is_co_admin()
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
       and lower(email) <> 'studyhubowner@gmail.com'
       and role = 'co_admin'
       and not coalesce(suspended, false)
  );
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_owner() or public.is_co_admin();
$$;

-- SECURITY DEFINER avoids RLS recursion when catalogue/doubt policies ask
-- whether the caller is suspended.
create or replace function public.current_user_is_suspended()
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
       and coalesce(suspended, false)
  );
$$;

create or replace function public.studyhub_ist_day_start(
  p_ts timestamptz default now()
)
returns timestamptz
language sql
stable
security definer
set search_path = public
as $$
  select (
    date_trunc('day', coalesce(p_ts, now()) at time zone 'Asia/Kolkata')
    at time zone 'Asia/Kolkata'
  );
$$;

-- Accepted avatar references, always inside the profile owner's folder:
--   <profile-id>/avatar-123.webp
--   avatars/<profile-id>/avatar-123.webp
--   /avatars/<profile-id>/avatar-123.webp
--   https://<host>/storage/v1/object/public/avatars/<profile-id>/...
--   https://<host>/storage/v1/object/sign/avatars/<profile-id>/...?token=...
--   https://<host>/storage/v1/object/authenticated/avatars/<profile-id>/...
-- The public-URL form keeps every existing 0021 avatar value valid while
-- the frontend moves to extracting the path and signing it.
create or replace function public.is_valid_avatar_storage_ref(
  p_profile_id uuid,
  p_value text
)
returns boolean
language sql
immutable
security definer
set search_path = public
as $$
  select p_value is null or (
    p_profile_id is not null
    and char_length(p_value) <= 1000
    and (
      p_value ~* (
        '^/?(avatars/)?' || p_profile_id::text ||
        '/[A-Za-z0-9][A-Za-z0-9._-]*\.(jpg|jpeg|png|webp)$'
      )
      or p_value ~* (
        '^https://[^/[:space:]]+/storage/v1/object/' ||
        '(public|sign|authenticated)/avatars/' || p_profile_id::text ||
        '/[A-Za-z0-9][A-Za-z0-9._-]*\.(jpg|jpeg|png|webp)' ||
        '(\?[^#[:space:]]*)?$'
      )
    )
  );
$$;

-- ---------------------------------------------------------------------------
-- 2) Remove anonymous/PUBLIC table access, then rebuild authenticated grants
-- ---------------------------------------------------------------------------
-- StudyHub is login-first. Revoking PUBLIC as well as anon matters because
-- anon inherits PUBLIC privileges. Column privileges are revoked separately:
-- a table-level REVOKE does not reliably remove earlier column grants.
do $$
declare
  r record;
begin
  for r in
    select schemaname, tablename
      from pg_tables
     where schemaname = 'public'
    union all
    select schemaname, viewname as tablename
      from pg_views
     where schemaname = 'public'
    union all
    select schemaname, matviewname as tablename
      from pg_matviews
     where schemaname = 'public'
  loop
    execute format(
      'revoke all on table %I.%I from public, anon',
      r.schemaname, r.tablename
    );
  end loop;

  for r in
    select table_name, column_name
      from information_schema.columns
     where table_schema = 'public'
  loop
    execute format(
      'revoke select (%I), insert (%I), update (%I), references (%I) '
      || 'on table public.%I from public, anon',
      r.column_name, r.column_name, r.column_name, r.column_name,
      r.table_name
    );
  end loop;
end $$;

revoke all on all sequences in schema public from public, anon;

-- Clear authenticated table AND column privileges on every table whose
-- grant shape this migration owns, including any legacy column grant on
-- products.file_path, resources.drive_file_id or coupons.
do $$
declare
  t text;
  r record;
begin
  foreach t in array array[
    'profiles', 'products', 'bundles', 'bundle_products', 'coupons',
    'resources', 'notifications', 'notification_reads', 'messages',
    'doubts', 'doubt_answers', 'doubt_reports', 'manual_payments',
    'presence_heartbeats', 'quiz_sessions'
  ]
  loop
    if to_regclass('public.' || t) is not null then
      execute format('revoke all on table public.%I from authenticated', t);
      for r in
        select column_name
          from information_schema.columns
         where table_schema = 'public' and table_name = t
      loop
        execute format(
          'revoke select (%I), insert (%I), update (%I), references (%I) '
          || 'on table public.%I from authenticated',
          r.column_name, r.column_name, r.column_name, r.column_name, t
        );
      end loop;
    end if;
  end loop;
end $$;

-- Safe-column SELECT grants. The column lists are intersected with the live
-- schema so a partially migrated database cannot fail on a missing optional
-- column, while file_path/drive_file_id can never enter the grant.
do $$
declare
  v_cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position)
    into v_cols
    from information_schema.columns
   where table_schema = 'public'
     and table_name = 'products'
     and column_name = any (array[
       'id', 'slug', 'title', 'description', 'board', 'department',
       'semester', 'type', 'price', 'original_price', 'rating', 'sales',
       'emoji', 'gradient', 'cover_path', 'published', 'featured',
       'created_at'
     ]);
  if v_cols is not null then
    execute 'grant select (' || v_cols || ') on public.products to authenticated';
  end if;

  select string_agg(quote_ident(column_name), ', ' order by ordinal_position)
    into v_cols
    from information_schema.columns
   where table_schema = 'public'
     and table_name = 'resources'
     and column_name = any (array[
       'id', 'section', 'title', 'department', 'board', 'academic_year',
       'session', 'semester', 'subject', 'unit', 'mime_type', 'size_bytes',
       'published', 'synced_at'
     ]);
  if v_cols is not null then
    execute 'grant select (' || v_cols || ') on public.resources to authenticated';
  end if;

  select string_agg(quote_ident(column_name), ', ' order by ordinal_position)
    into v_cols
    from information_schema.columns
   where table_schema = 'public'
     and table_name = 'profiles'
     and column_name = any (array[
       'full_name', 'phone', 'course', 'university', 'avatar_url',
       'referred_by_code'
     ]);
  if v_cols is not null then
    execute 'grant update (' || v_cols || ') on public.profiles to authenticated';
  end if;

  -- Notifications: students/admins select only display columns. In
  -- particular created_by (the sending admin's user id) is not selectable
  -- directly; admin_notifications() remains the full-history admin RPC.
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position)
    into v_cols
    from information_schema.columns
   where table_schema = 'public'
     and table_name = 'notifications'
     and column_name = any (array[
       'id', 'title', 'body', 'link', 'recipient_id', 'created_at'
     ]);
  if v_cols is not null then
    execute 'grant select (' || v_cols || ') on public.notifications to authenticated';
  end if;
end $$;

-- Coupons have no student-readable rows (admin-only SELECT policy below).
-- SELECT(code) is still required for an admin UPDATE/DELETE ... WHERE code
-- to be permitted at all; RLS prevents students receiving any code rows.
grant select (code) on public.coupons to authenticated;

-- Authenticated grants. RLS below decides which rows each grant can touch.
-- Admin catalogue writes keep table-level INSERT/UPDATE/DELETE so an admin
-- can still write products.file_path/resources.drive_file_id/coupons, but
-- there is deliberately no authenticated SELECT grant on those columns (or
-- on coupons at all): admins read them through the RPCs in section 4.
grant select on public.profiles to authenticated;

grant insert, update, delete on public.products to authenticated;
grant select, insert, update, delete on public.bundles to authenticated;
grant select, insert, update, delete on public.bundle_products to authenticated;
grant insert, update, delete on public.coupons to authenticated;
grant insert, update, delete on public.resources to authenticated;

grant insert, update, delete on public.notifications to authenticated;
grant select, insert, update on public.notification_reads to authenticated;
grant insert, select, update, delete on public.messages to authenticated;

grant select, insert, update, delete on public.doubts to authenticated;
grant select, insert, update, delete on public.doubt_answers to authenticated;
grant select, insert on public.doubt_reports to authenticated;

grant select on public.manual_payments to authenticated;
grant select on public.quiz_sessions to authenticated;
-- presence_heartbeats intentionally receives no direct client grant.

-- Preserve explicit authenticated access to adjacent tables after the
-- PUBLIC revoke above. Their existing RLS policies remain in force.
do $$
declare
  t text;
begin
  foreach t in array array['orders', 'order_items', 'purchases', 'daily_activity']
  loop
    if to_regclass('public.' || t) is not null then
      execute format('grant select on public.%I to authenticated', t);
    end if;
  end loop;

  foreach t in array array[
    'sync_runs', 'quiz_programmes', 'quiz_subject_banks',
    'quiz_subject_mappings', 'quiz_questions', 'quiz_subjects'
  ]
  loop
    if to_regclass('public.' || t) is not null then
      execute format(
        'grant select, insert, update, delete on public.%I to authenticated', t
      );
    end if;
  end loop;

  if to_regclass('public.quiz_attempts') is not null then
    grant select, delete on public.quiz_attempts to authenticated;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 3) Exact RLS policies for privacy-sensitive tables
-- ---------------------------------------------------------------------------
-- Drop every existing policy on these tables first. Recreating only known
-- policy names would leave an unknown legacy permissive policy in force.
do $$
declare
  r record;
begin
  for r in
    select schemaname, tablename, policyname
      from pg_policies
     where schemaname = 'public'
       and tablename = any (array[
         'profiles', 'products', 'bundles', 'bundle_products', 'coupons',
         'resources', 'notifications', 'notification_reads', 'messages',
         'doubts', 'doubt_answers', 'doubt_reports', 'manual_payments',
         'presence_heartbeats', 'quiz_sessions'
       ])
  loop
    execute format(
      'drop policy if exists %I on %I.%I',
      r.policyname, r.schemaname, r.tablename
    );
  end loop;
end $$;

alter table public.profiles enable row level security;
alter table public.products enable row level security;
alter table public.bundles enable row level security;
alter table public.bundle_products enable row level security;
alter table public.coupons enable row level security;
alter table public.resources enable row level security;
alter table public.notifications enable row level security;
alter table public.notification_reads enable row level security;
alter table public.messages enable row level security;
alter table public.doubts enable row level security;
alter table public.doubt_answers enable row level security;
alter table public.doubt_reports enable row level security;
alter table public.manual_payments enable row level security;
alter table public.presence_heartbeats enable row level security;
alter table public.quiz_sessions enable row level security;

-- Profiles: own row, or every row for the owner only. A co-admin is not in
-- the SELECT policy and gets no student email/phone contact list. Updates
-- are likewise own-row or owner; co-admin suspension stays on the existing
-- SECURITY DEFINER admin_set_student_suspended() RPC (is_admin() checked),
-- because authenticated has no UPDATE grant on profiles.suspended anyway.
create policy "own or owner profile read" on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.is_owner());
create policy "own or owner profile update" on public.profiles
  for update to authenticated
  using (id = auth.uid() or public.is_owner())
  with check (id = auth.uid() or public.is_owner());

-- Products/resources: published rows for non-suspended students; admins
-- (owner + co-admin) bypass both the published and suspension checks.
create policy "published products read" on public.products
  for select to authenticated
  using (
    public.is_admin()
    or (published and not public.current_user_is_suspended())
  );
create policy "admin products insert" on public.products
  for insert to authenticated with check (public.is_admin());
create policy "admin products update" on public.products
  for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy "admin products delete" on public.products
  for delete to authenticated using (public.is_admin());

create policy "published bundles read" on public.bundles
  for select to authenticated
  using (published or public.is_admin());
create policy "admin bundles insert" on public.bundles
  for insert to authenticated with check (public.is_admin());
create policy "admin bundles update" on public.bundles
  for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy "admin bundles delete" on public.bundles
  for delete to authenticated using (public.is_admin());

-- Bundle membership is visible only for a published bundle (or to admins),
-- not for every draft bundle as the old using(true) policy allowed.
create policy "published bundle products read" on public.bundle_products
  for select to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.bundles b
       where b.id = bundle_id and b.published
    )
  );
create policy "admin bundle products insert" on public.bundle_products
  for insert to authenticated with check (public.is_admin());
create policy "admin bundle products update" on public.bundle_products
  for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy "admin bundle products delete" on public.bundle_products
  for delete to authenticated using (public.is_admin());

-- Coupons: admin-only at both grant and policy level. Students cannot list
-- codes; submit_manual_payment() validates a submitted code server-side.
create policy "admin coupons read" on public.coupons
  for select to authenticated using (public.is_admin());
create policy "admin coupons insert" on public.coupons
  for insert to authenticated with check (public.is_admin());
create policy "admin coupons update" on public.coupons
  for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy "admin coupons delete" on public.coupons
  for delete to authenticated using (public.is_admin());

create policy "published resources read" on public.resources
  for select to authenticated
  using (
    public.is_admin()
    or (published and not public.current_user_is_suspended())
  );
create policy "admin resources insert" on public.resources
  for insert to authenticated with check (public.is_admin());
create policy "admin resources update" on public.resources
  for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy "admin resources delete" on public.resources
  for delete to authenticated using (public.is_admin());

-- Notifications: announcements (recipient_id null) and personal rows are
-- authenticated-only. Writes remain admin-only.
create policy "read announcements and own notifications" on public.notifications
  for select to authenticated
  using (
    recipient_id is null
    or recipient_id = auth.uid()
    or public.is_admin()
  );
create policy "admin sends notifications" on public.notifications
  for insert to authenticated
  with check (
    public.is_admin()
    and (created_by is null or created_by = auth.uid())
  );
create policy "admin updates notifications" on public.notifications
  for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy "admin deletes notifications" on public.notifications
  for delete to authenticated using (public.is_admin());

create policy "own notification reads" on public.notification_reads
  for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
create policy "mark own notifications read" on public.notification_reads
  for insert to authenticated with check (user_id = auth.uid());
create policy "update own notification reads" on public.notification_reads
  for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Messages: authenticated insert only (no anonymous support spam). The
-- guard trigger in section 6 stamps the real account name/email. Suspended
-- students may still message support; only admins can read/manage rows.
create policy "authenticated can message" on public.messages
  for insert to authenticated with check (auth.uid() is not null);
create policy "admin messages" on public.messages
  for select to authenticated using (public.is_admin());
create policy "admin messages update" on public.messages
  for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy "admin messages delete" on public.messages
  for delete to authenticated using (public.is_admin());

-- Doubts: visible/own/admin read. Insert requires a non-suspended student
-- or an admin. Own/admin update/delete behaviour is preserved; the guard
-- trigger still protects pinned/hidden/author_name/reports_count.
create policy "students read visible doubts" on public.doubts
  for select to authenticated
  using ((not hidden) or user_id = auth.uid() or public.is_admin());
create policy "students ask doubts" on public.doubts
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and (public.is_admin() or not public.current_user_is_suspended())
  );
create policy "own or admin update doubts" on public.doubts
  for update to authenticated
  using (user_id = auth.uid() or public.is_admin())
  with check (user_id = auth.uid() or public.is_admin());
create policy "own or admin delete doubts" on public.doubts
  for delete to authenticated
  using (user_id = auth.uid() or public.is_admin());

-- Answers to a hidden doubt are not readable merely because the answer row
-- itself is not hidden: the parent must be visible, be the caller's own
-- doubt, or the caller must be the answer author/admin. The same parent
-- rule applies to inserting an answer.
create policy "students read visible answers" on public.doubt_answers
  for select to authenticated
  using (
    public.is_admin()
    or user_id = auth.uid()
    or (
      not hidden
      and exists (
        select 1
          from public.doubts d
         where d.id = doubt_id
           and ((not d.hidden) or d.user_id = auth.uid())
      )
    )
  );
create policy "students answer doubts" on public.doubt_answers
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and is_admin_answer = public.is_admin()
    and (public.is_admin() or not public.current_user_is_suspended())
    and exists (
      select 1
        from public.doubts d
       where d.id = doubt_id
         and (
           (not d.hidden)
           or d.user_id = auth.uid()
           or public.is_admin()
         )
    )
  );
create policy "admin hides answers" on public.doubt_answers
  for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy "own or admin delete answers" on public.doubt_answers
  for delete to authenticated
  using (user_id = auth.uid() or public.is_admin());

create policy "students report doubts" on public.doubt_reports
  for insert to authenticated with check (user_id = auth.uid());
create policy "admin reads reports" on public.doubt_reports
  for select to authenticated
  using (public.is_admin() or user_id = auth.uid());

-- Manual payments: own/admin read; student writes remain RPC-only because
-- authenticated has SELECT grant only. Admin direct write policies are
-- retained for dashboard repair work.
create policy "own manual payments read" on public.manual_payments
  for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
create policy "admin manual payments insert" on public.manual_payments
  for insert to authenticated with check (public.is_admin());
create policy "admin manual payments update" on public.manual_payments
  for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy "admin manual payments delete" on public.manual_payments
  for delete to authenticated using (public.is_admin());

-- Presence: no direct table policy at all; only the RPCs in section 5.
-- Quiz sessions: own/admin read; creation remains inside start_dbatu_quiz().
create policy "own quiz sessions read" on public.quiz_sessions
  for select to authenticated
  using (user_id = auth.uid() or public.is_admin());

-- ---------------------------------------------------------------------------
-- 4) Admin list RPCs for columns students may no longer select
-- ---------------------------------------------------------------------------
create or replace function public.admin_list_products()
returns setof public.products
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Admin only' using errcode = '42501';
  end if;
  return query
    select p.*
      from public.products p
     order by p.title asc, p.id asc;
end $$;

create or replace function public.admin_list_coupons()
returns setof public.coupons
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Admin only' using errcode = '42501';
  end if;
  return query
    select c.*
      from public.coupons c
     order by c.code asc;
end $$;

create or replace function public.admin_list_resources()
returns setof public.resources
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Admin only' using errcode = '42501';
  end if;
  return query
    select r.*
      from public.resources r
     order by r.section asc, r.semester asc nulls last,
              r.subject asc, r.title asc, r.id asc;
end $$;

-- ---------------------------------------------------------------------------
-- 5) Authenticated-only notification, presence and avatar RPCs
-- ---------------------------------------------------------------------------
-- Return type narrows from setof notifications to display columns only
-- (no created_by), so the old function must be dropped first.
drop function if exists public.my_notifications();
create function public.my_notifications()
returns table (
  id uuid,
  title text,
  body text,
  link text,
  recipient_id uuid,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Login required' using errcode = '42501';
  end if;
  return query
    select n.id::uuid,
           n.title::text,
           n.body::text,
           n.link::text,
           n.recipient_id::uuid,
           n.created_at::timestamptz
      from public.notifications n
     where n.recipient_id is null
        or n.recipient_id = auth.uid()
        or public.is_admin()
     order by n.created_at desc nulls last
     limit 100;
end $$;

create or replace function public.admin_notifications()
returns setof public.notifications
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Admin only' using errcode = '42501';
  end if;
  return query
    select n.*
      from public.notifications n
     order by n.created_at desc nulls last
     limit 100;
end $$;

-- At most 100 distinct requested profiles, in request order. Suspended
-- profiles stay excluded and a missing full name falls back to a generic
-- student label, never to any part of the email address.
create or replace function public.get_public_avatars(p_user_ids uuid[])
returns table (id uuid, full_name text, avatar_url text)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Login required' using errcode = '42501';
  end if;

  return query
    with requested as (
      select distinct on (u.id) u.id, u.ord
        from unnest(coalesce(p_user_ids, array[]::uuid[]))
             with ordinality as u(id, ord)
       where u.id is not null
       order by u.id, u.ord
    ),
    limited as (
      select r.id, r.ord
        from requested r
       order by r.ord
       limit 100
    )
    select p.id,
           coalesce(nullif(btrim(p.full_name), ''), 'StudyHub Student'),
           p.avatar_url
      from limited l
      join public.profiles p on p.id = l.id
     where coalesce(p.suspended, false) = false
     order by l.ord;
end $$;

-- presence_heartbeat()/live_visitor_count() bodies are unchanged; their
-- EXECUTE grants are narrowed to authenticated in section 9.

-- ---------------------------------------------------------------------------
-- 6) Author-name privacy, profile guard and avatar-reference validation
-- ---------------------------------------------------------------------------
-- Replace the 0017 guard triggers: the author fallback is a generic label,
-- never split_part(email, '@', 1). created_at is server-stamped on insert
-- so a client cannot backdate a row around the rate limits in section 8.
create or replace function public.guard_doubt_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null then
    if tg_op = 'INSERT' then
      new.user_id := auth.uid();
      new.created_at := now();
      new.updated_at := now();
      if not public.is_admin() then
        new.pinned := false;
        new.hidden := false;
        new.reports_count := 0;
        new.status := 'open';
      end if;
      select coalesce(nullif(btrim(full_name), ''), 'StudyHub Student')
        into new.author_name
        from public.profiles
       where id = auth.uid();
      new.author_name :=
        coalesce(nullif(btrim(new.author_name), ''), 'StudyHub Student');
    elsif tg_op = 'UPDATE' then
      if new.user_id is distinct from old.user_id
         or new.created_at is distinct from old.created_at then
        raise exception 'Protected doubt fields cannot be changed.';
      end if;
      if not public.is_admin() then
        if new.pinned is distinct from old.pinned
           or new.hidden is distinct from old.hidden
           or new.author_name is distinct from old.author_name then
          raise exception 'Only an admin can pin, hide or rename a doubt author.';
        end if;
        if new.reports_count is distinct from old.reports_count
           and coalesce(current_setting('studyhub.report_rpc', true), '') <> '1' then
          raise exception 'Report count is managed by StudyHub.';
        end if;
      end if;
      new.updated_at := now();
    end if;
  end if;
  return new;
end $$;

create or replace function public.guard_doubt_answer_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null then
    if tg_op = 'INSERT' then
      new.user_id := auth.uid();
      new.created_at := now();
      new.is_admin_answer := public.is_admin();
      if not public.is_admin() then
        new.hidden := false;
      end if;
      select coalesce(nullif(btrim(full_name), ''), 'StudyHub Student')
        into new.author_name
        from public.profiles
       where id = auth.uid();
      new.author_name :=
        coalesce(nullif(btrim(new.author_name), ''), 'StudyHub Student');
    elsif tg_op = 'UPDATE' then
      if new.id is distinct from old.id
         or new.doubt_id is distinct from old.doubt_id
         or new.user_id is distinct from old.user_id
         or new.author_name is distinct from old.author_name
         or new.body is distinct from old.body
         or new.is_admin_answer is distinct from old.is_admin_answer
         or new.created_at is distinct from old.created_at then
        raise exception 'Only answer visibility can be changed.';
      end if;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists guard_doubt_fields on public.doubts;
create trigger guard_doubt_fields
  before insert or update on public.doubts
  for each row execute function public.guard_doubt_fields();

drop trigger if exists guard_doubt_answer_fields on public.doubt_answers;
create trigger guard_doubt_answer_fields
  before insert or update on public.doubt_answers
  for each row execute function public.guard_doubt_answer_fields();

-- Clean rows already stamped with an email prefix. A full name that merely
-- happens to equal the email prefix is left alone.
update public.doubts d
   set author_name =
       coalesce(nullif(btrim(p.full_name), ''), 'StudyHub Student')
  from public.profiles p
 where p.id = d.user_id
   and (
     d.author_name is null
     or btrim(d.author_name) = ''
     or (
       lower(btrim(d.author_name)) = lower(split_part(p.email, '@', 1))
       and lower(btrim(coalesce(p.full_name, '')))
           <> lower(btrim(d.author_name))
     )
   );

update public.doubt_answers a
   set author_name =
       coalesce(nullif(btrim(p.full_name), ''), 'StudyHub Student')
  from public.profiles p
 where p.id = a.user_id
   and (
     a.author_name is null
     or btrim(a.author_name) = ''
     or (
       lower(btrim(a.author_name)) = lower(split_part(p.email, '@', 1))
       and lower(btrim(coalesce(p.full_name, '')))
           <> lower(btrim(a.author_name))
     )
   );

-- Leaderboard display names get the same non-email fallback.
create or replace function public.quiz_leaderboard(p_limit int default 20)
returns table (
  display_name text,
  total_score bigint,
  attempts bigint,
  best_score int
)
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(nullif(btrim(p.full_name), ''), 'StudyHub Student')
           as display_name,
         sum(a.score)::bigint as total_score,
         count(*)::bigint as attempts,
         max(a.score) as best_score
    from public.quiz_attempts a
    join public.profiles p on p.id = a.user_id
   where auth.uid() is not null
   group by p.id, p.full_name
   order by total_score desc, attempts asc
   limit greatest(1, least(coalesce(p_limit, 20), 100));
$$;

-- Support messages still carry the real email for the admin inbox, but the
-- display name no longer falls back to the email prefix.
create or replace function public.guard_message_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.body := btrim(coalesce(new.body, ''));
  new.name := nullif(btrim(coalesce(new.name, '')), '');
  new.email := nullif(lower(btrim(coalesce(new.email, ''))), '');
  if char_length(new.body) not between 1 and 2000 then
    raise exception 'Message must be between 1 and 2000 characters.';
  end if;
  if new.email is not null
     and new.email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Enter a valid email address.';
  end if;
  if tg_op = 'INSERT' and auth.uid() is not null then
    select coalesce(nullif(btrim(full_name), ''), 'StudyHub Student'), email
      into new.name, new.email
      from public.profiles
     where id = auth.uid();
    if new.email is null then
      select 'StudyHub Student', email
        into new.name, new.email
        from auth.users
       where id = auth.uid();
    end if;
    new.created_at := now();
    new.is_read := false;
    new.replied_at := null;
  end if;
  if tg_op = 'UPDATE' then
    new.updated_at := now();
  end if;
  return new;
end $$;

drop trigger if exists guard_message_fields on public.messages;
create trigger guard_message_fields
  before insert or update on public.messages
  for each row execute function public.guard_message_fields();

-- Future referral codes must not embed an email prefix when sign-up
-- metadata has no full name. Existing codes are unchanged. This is the
-- 0016 handle_new_user() body with only that fallback changed.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text :=
    nullif(btrim(coalesce(new.raw_user_meta_data->>'full_name', '')), '');
  v_phone text :=
    public.normalize_indian_phone(new.raw_user_meta_data->>'phone');
  v_ref text :=
    nullif(upper(btrim(coalesce(
      new.raw_user_meta_data->>'referral_code_used', ''
    ))), '');
  v_referrer uuid;
begin
  if v_ref is not null then
    select id into v_referrer
      from public.profiles
     where upper(referral_code) = v_ref
     limit 1;
  end if;

  insert into public.profiles (
    id, email, role, full_name, phone, referral_code,
    referred_by_code, referred_by
  )
  values (
    new.id,
    new.email,
    case
      when lower(new.email) = 'studyhubowner@gmail.com' then 'admin'
      else 'student'
    end,
    v_name,
    v_phone,
    public.make_referral_code(substr(coalesce(v_name, ''), 1, 10), new.id),
    v_ref,
    v_referrer
  )
  on conflict (id) do update
    set full_name =
          coalesce(public.profiles.full_name, excluded.full_name),
        phone = coalesce(public.profiles.phone, excluded.phone),
        referral_code =
          coalesce(public.profiles.referral_code, excluded.referral_code),
        referred_by_code =
          coalesce(public.profiles.referred_by_code,
                   excluded.referred_by_code),
        referred_by =
          coalesce(public.profiles.referred_by, excluded.referred_by);
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Profile guard: 0014 behaviour preserved, except avatar_url is no longer
-- required to be an https URL. Relative storage paths are now valid and
-- are checked by validate_profile_avatar_url() below.
create or replace function public.guard_profile_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner_role_rpc boolean :=
    coalesce(current_setting('studyhub.owner_role_rpc', true), '') = '1'
    and public.is_owner();
begin
  if auth.uid() is not null then
    if new.id is distinct from old.id
       or new.email is distinct from old.email
       or new.created_at is distinct from old.created_at then
      raise exception 'Protected profile fields cannot be changed from the website.';
    end if;

    if new.role is distinct from old.role then
      if not v_owner_role_rpc
         or lower(old.email) = 'studyhubowner@gmail.com'
         or lower(new.email) = 'studyhubowner@gmail.com'
         or not (
           (old.role = 'student' and new.role = 'co_admin')
           or (old.role = 'co_admin' and new.role = 'student')
         ) then
        raise exception 'Only the owner can assign or remove a co-admin.';
      end if;
    end if;

    if new.suspended is distinct from old.suspended then
      if not (
           v_owner_role_rpc
           and old.role in ('student', 'co_admin')
           and new.role = 'co_admin'
           and new.suspended = false
         ) then
        if not public.is_admin() then
          raise exception 'Only an admin can suspend or unsuspend a student.';
        end if;
        if lower(old.email) = 'studyhubowner@gmail.com'
           or old.role in ('admin', 'co_admin') then
          raise exception 'Owner and co-admin accounts cannot be suspended.';
        end if;
      end if;
    end if;

    if new.full_name is not null then
      new.full_name := regexp_replace(btrim(new.full_name), '\s+', ' ', 'g');
      if char_length(new.full_name) < 2 then
        raise exception 'Please enter your full name (at least 2 characters).';
      end if;
    end if;
    if new.phone is not null then
      new.phone := regexp_replace(new.phone, '[\s-]', '', 'g');
      if new.phone ~ '^91[6-9][0-9]{9}$' then
        new.phone := '+' || new.phone;
      elsif new.phone ~ '^[6-9][0-9]{9}$' then
        new.phone := '+91' || new.phone;
      end if;
      if new.phone !~ '^\+91[6-9][0-9]{9}$' then
        raise exception 'Please enter a valid 10-digit Indian mobile / WhatsApp number.';
      end if;
    end if;
    new.course :=
      nullif(regexp_replace(btrim(coalesce(new.course, '')), '\s+', ' ', 'g'), '');
    new.university :=
      nullif(regexp_replace(btrim(coalesce(new.university, '')), '\s+', ' ', 'g'), '');
    new.avatar_url := nullif(btrim(coalesce(new.avatar_url, '')), '');
  end if;
  return new;
end $$;

drop trigger if exists guard_profile_fields on public.profiles;
create trigger guard_profile_fields
  before update on public.profiles
  for each row execute function public.guard_profile_fields();

-- The old https-only check would reject a relative storage path. Replace
-- it with a changed-value trigger instead of a table CHECK constraint:
-- existing public Supabase URLs pass, a legacy external URL left untouched
-- does not block unrelated profile edits, and every new/changed value must
-- be null or a Supabase avatars storage path/URL in the owner's folder.
alter table public.profiles
  drop constraint if exists profiles_avatar_url_check;

create or replace function public.validate_profile_avatar_url()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.avatar_url := nullif(btrim(coalesce(new.avatar_url, '')), '');
  if tg_op = 'INSERT' then
    if not public.is_valid_avatar_storage_ref(new.id, new.avatar_url) then
      raise exception 'Avatar must be a StudyHub storage photo path.';
    end if;
  elsif new.avatar_url is distinct from old.avatar_url then
    if not public.is_valid_avatar_storage_ref(new.id, new.avatar_url) then
      raise exception 'Avatar must be a StudyHub storage photo path.';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists validate_profile_avatar_url on public.profiles;
create trigger validate_profile_avatar_url
  before insert or update of avatar_url on public.profiles
  for each row execute function public.validate_profile_avatar_url();

-- ---------------------------------------------------------------------------
-- 7) Private storage buckets and exact object policies
-- ---------------------------------------------------------------------------
insert into storage.buckets (
  id, name, public, file_size_limit, allowed_mime_types
) values
  ('avatars', 'avatars', false, 2097152,
   array['image/jpeg', 'image/png', 'image/webp']),
  ('covers', 'covers', false, 5242880,
   array['image/jpeg', 'image/png', 'image/webp', 'image/gif']),
  ('payment-proofs', 'payment-proofs', false, 5242880,
   array['image/jpeg', 'image/png', 'image/webp', 'image/gif',
         'image/heic', 'image/heif']),
  ('product-files', 'product-files', false, 52428800,
   array['application/pdf', 'application/zip',
         'application/x-zip-compressed', 'application/msword',
         'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
         'application/vnd.ms-powerpoint',
         'application/vnd.openxmlformats-officedocument.presentationml.presentation'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Remove every policy that references one of these buckets, including an
-- unknown legacy public-read policy, plus any generic storage.objects
-- policy with no bucket_id restriction at all (which would bypass all
-- four private buckets). Policies restricted to some other bucket are
-- left alone. Then recreate the exact set below.
do $$
declare
  r record;
begin
  for r in
    select policyname
      from pg_policies
     where schemaname = 'storage'
       and tablename = 'objects'
       and (
         (
           coalesce(qual, '') || ' ' || coalesce(with_check, '')
         ) ~* '(avatars|covers|payment-proofs|product-files)'
         or (
           coalesce(qual, '') || ' ' || coalesce(with_check, '')
         ) !~* 'bucket_id'
       )
  loop
    execute format('drop policy if exists %I on storage.objects', r.policyname);
  end loop;
end $$;

-- Avatars: authenticated read (signed URLs), own-folder write, admin all.
create policy "avatars authenticated read" on storage.objects
  for select to authenticated
  using (bucket_id = 'avatars');
create policy "users upload own avatar" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
create policy "users update own avatar" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
create policy "users delete own avatar" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
create policy "admin avatars" on storage.objects
  for all to authenticated
  using (bucket_id = 'avatars' and public.is_admin())
  with check (bucket_id = 'avatars' and public.is_admin());

-- Covers: authenticated read (signed URLs), admin write.
create policy "covers authenticated read" on storage.objects
  for select to authenticated
  using (bucket_id = 'covers');
create policy "admin covers write" on storage.objects
  for all to authenticated
  using (bucket_id = 'covers' and public.is_admin())
  with check (bucket_id = 'covers' and public.is_admin());

-- Payment proofs stay private: own-folder upload/read, admin all.
create policy "student upload own payment proof" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'payment-proofs'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
create policy "student read own payment proof" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'payment-proofs'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.is_admin()
    )
  );
create policy "admin payment proofs" on storage.objects
  for all to authenticated
  using (bucket_id = 'payment-proofs' and public.is_admin())
  with check (bucket_id = 'payment-proofs' and public.is_admin());

-- Product files stay private with no student object policy; the viewer
-- Edge Function (service role) mints short-lived URLs after purchase checks.
create policy "admin product files" on storage.objects
  for all to authenticated
  using (bucket_id = 'product-files' and public.is_admin())
  with check (bucket_id = 'product-files' and public.is_admin());

-- ---------------------------------------------------------------------------
-- 8) Rate limits and pending-payment cap
-- ---------------------------------------------------------------------------
create index if not exists quiz_sessions_user_started_idx
  on public.quiz_sessions (user_id, started_at desc);
create index if not exists quiz_sessions_user_mapping_started_idx
  on public.quiz_sessions (user_id, mapping_id, started_at desc);
create index if not exists manual_payments_user_status_created_idx
  on public.manual_payments (user_id, status, created_at desc);
create index if not exists messages_email_created_idx
  on public.messages (lower(email), created_at desc);
create index if not exists doubts_user_created_idx
  on public.doubts (user_id, created_at desc);
create index if not exists doubt_answers_user_created_idx
  on public.doubt_answers (user_id, created_at desc);

-- Advisory transaction locks serialize the count-then-insert check per
-- user/day (and per user/mapping/day), so parallel requests cannot race
-- past a cap. Service-role/migration inserts with no auth.uid() are not
-- rate limited; every student RPC insert is.
create or replace function public.quiz_sessions_rate_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_day_start timestamptz;
  v_day_end timestamptz;
  v_count int;
begin
  if auth.uid() is null then
    return new;
  end if;

  -- Server-stamp the session so a supplied started_at cannot move the row
  -- into a different rate-limit day.
  new.started_at := now();
  new.created_at := now();
  v_day_start := public.studyhub_ist_day_start(new.started_at);
  v_day_end := v_day_start + interval '1 day';

  perform pg_advisory_xact_lock(hashtextextended(
    'quiz-sessions-user:' || new.user_id::text || ':' || v_day_start::text, 0
  ));
  select count(*)::int into v_count
    from public.quiz_sessions
   where user_id = new.user_id
     and started_at >= v_day_start
     and started_at < v_day_end;
  if v_count >= 40 then
    raise exception 'Daily quiz limit reached (40 sessions). Please try again tomorrow.';
  end if;

  if new.mapping_id is not null then
    perform pg_advisory_xact_lock(hashtextextended(
      'quiz-sessions-mapping:' || new.user_id::text || ':' ||
      new.mapping_id::text || ':' || v_day_start::text, 0
    ));
    select count(*)::int into v_count
      from public.quiz_sessions
     where user_id = new.user_id
       and mapping_id = new.mapping_id
       and started_at >= v_day_start
       and started_at < v_day_end;
    if v_count >= 10 then
      raise exception 'Daily limit reached for this subject (10 sessions). Please try another subject or tomorrow.';
    end if;
  end if;

  return new;
end $$;

drop trigger if exists quiz_sessions_rate_limit on public.quiz_sessions;
create trigger quiz_sessions_rate_limit
  before insert on public.quiz_sessions
  for each row execute function public.quiz_sessions_rate_limit();

-- submit_manual_payment() (0017) has no pending cap. This trigger covers
-- that RPC and every other insert path; the exception rolls the whole RPC
-- transaction back, including its order/order_items rows. Moving a row
-- back to pending, or reassigning a pending row, is capped too.
create or replace function public.manual_payments_pending_cap()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count int;
begin
  if new.status <> 'pending' then
    return new;
  end if;
  if tg_op = 'UPDATE'
     and old.status = 'pending'
     and old.user_id = new.user_id then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(
    'manual-payments-pending:' || new.user_id::text, 0
  ));
  select count(*)::int into v_count
    from public.manual_payments
   where user_id = new.user_id
     and status = 'pending'
     and id <> new.id;
  if v_count >= 5 then
    raise exception 'You already have 5 payments waiting for approval. Please wait for admin review before submitting another payment.';
  end if;
  return new;
end $$;

drop trigger if exists manual_payments_pending_cap on public.manual_payments;
create trigger manual_payments_pending_cap
  before insert or update of status, user_id on public.manual_payments
  for each row execute function public.manual_payments_pending_cap();

create or replace function public.messages_rate_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_day_start timestamptz := public.studyhub_ist_day_start(now());
  v_email text;
  v_count int;
begin
  if auth.uid() is null or public.is_admin() then
    return new;
  end if;

  select lower(email) into v_email
    from public.profiles
   where id = auth.uid();
  v_email := coalesce(v_email, lower(nullif(btrim(new.email), '')));
  if v_email is null then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(
    'messages-user:' || auth.uid()::text || ':' || v_day_start::text, 0
  ));
  select count(*)::int into v_count
    from public.messages
   where lower(email) = v_email
     and created_at >= v_day_start
     and created_at < v_day_start + interval '1 day';
  if v_count >= 10 then
    raise exception 'Daily message limit reached (10 messages). Please try again tomorrow.';
  end if;
  return new;
end $$;

drop trigger if exists messages_rate_limit on public.messages;
create trigger messages_rate_limit
  before insert on public.messages
  for each row execute function public.messages_rate_limit();

create or replace function public.doubts_rate_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_day_start timestamptz := public.studyhub_ist_day_start(now());
  v_count int;
begin
  if auth.uid() is null or public.is_admin() then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(
    'doubts-user:' || auth.uid()::text || ':' || v_day_start::text, 0
  ));
  select count(*)::int into v_count
    from public.doubts
   where user_id = auth.uid()
     and created_at >= v_day_start
     and created_at < v_day_start + interval '1 day';
  if v_count >= 10 then
    raise exception 'Daily doubt limit reached (10 doubts). Please try again tomorrow.';
  end if;
  return new;
end $$;

drop trigger if exists doubts_rate_limit on public.doubts;
create trigger doubts_rate_limit
  before insert on public.doubts
  for each row execute function public.doubts_rate_limit();

create or replace function public.doubt_answers_rate_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_day_start timestamptz := public.studyhub_ist_day_start(now());
  v_count int;
begin
  if auth.uid() is null or public.is_admin() then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(
    'doubt-answers-user:' || auth.uid()::text || ':' || v_day_start::text, 0
  ));
  select count(*)::int into v_count
    from public.doubt_answers
   where user_id = auth.uid()
     and created_at >= v_day_start
     and created_at < v_day_start + interval '1 day';
  if v_count >= 30 then
    raise exception 'Daily answer limit reached (30 answers). Please try again tomorrow.';
  end if;
  return new;
end $$;

drop trigger if exists doubt_answers_rate_limit on public.doubt_answers;
create trigger doubt_answers_rate_limit
  before insert on public.doubt_answers
  for each row execute function public.doubt_answers_rate_limit();

-- ---------------------------------------------------------------------------
-- 9) Function EXECUTE grants
-- ---------------------------------------------------------------------------
-- Authenticated-only RPCs/helpers. Functions check owner/admin/ownership
-- internally where required. This also removes the old anonymous grants on
-- my_notifications() and the presence RPCs.
do $$
declare
  sig text;
begin
  foreach sig in array array[
    'public.is_owner()',
    'public.is_co_admin()',
    'public.is_admin()',
    'public.current_user_is_suspended()',
    'public.admin_list_products()',
    'public.admin_list_coupons()',
    'public.admin_list_resources()',
    'public.my_notifications()',
    'public.admin_notifications()',
    'public.get_public_avatars(uuid[])',
    'public.presence_heartbeat(text)',
    'public.live_visitor_count()',
    'public.admin_set_student_suspended(uuid,boolean)',
    'public.list_co_admins()',
    'public.assign_co_admin(text)',
    'public.remove_co_admin(text)',
    'public.submit_manual_payment(text[],text,text,text,text,text)',
    'public.review_manual_payment(uuid,boolean)',
    'public.report_doubt(uuid,text)',
    'public.quiz_leaderboard(integer)',
    'public.record_daily_activity(text)',
    'public.my_rewards_summary()',
    'public.complete_required_profile(text,text)',
    'public.admin_save_bundle(jsonb,text[],boolean)',
    'public.admin_send_notification(text,text,text,uuid)',
    'public.admin_dashboard_stats()',
    'public.start_dbatu_quiz(uuid,uuid[])',
    'public.submit_dbatu_quiz(uuid,jsonb,integer)',
    'public.admin_import_quiz_questions(uuid,jsonb,boolean)',
    'public.admin_set_subject_bank_status(uuid,text)',
    'public.admin_quiz_bank_stats()'
  ]
  loop
    if to_regprocedure(sig) is not null then
      execute format('revoke all on function %s from public, anon', sig);
      execute format('grant execute on function %s to authenticated', sig);
    end if;
  end loop;
end $$;

-- Trigger/helper functions are never called directly by clients. Revoking
-- EXECUTE does not stop triggers from firing.
do $$
declare
  sig text;
begin
  foreach sig in array array[
    'public.studyhub_ist_day_start(timestamptz)',
    'public.is_valid_avatar_storage_ref(uuid,text)',
    'public.validate_profile_avatar_url()',
    'public.guard_profile_fields()',
    'public.guard_admin_role()',
    'public.guard_doubt_fields()',
    'public.guard_doubt_answer_fields()',
    'public.guard_message_fields()',
    'public.handle_new_user()',
    'public.quiz_sessions_rate_limit()',
    'public.manual_payments_pending_cap()',
    'public.messages_rate_limit()',
    'public.doubts_rate_limit()',
    'public.doubt_answers_rate_limit()'
  ]
  loop
    if to_regprocedure(sig) is not null then
      execute format(
        'revoke all on function %s from public, anon, authenticated', sig
      );
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';

-- Verification after running (read-only examples):
-- select id, public from storage.buckets
--  where id in ('avatars','covers','payment-proofs','product-files');
-- Expected: public = false for all four.
--
-- select has_column_privilege('authenticated','public.products','file_path','SELECT'),
--        has_column_privilege('authenticated','public.resources','drive_file_id','SELECT'),
--        has_column_privilege('authenticated','public.coupons','percent_off','SELECT'),
--        has_column_privilege('authenticated','public.notifications','created_by','SELECT'),
--        has_table_privilege('anon','public.notifications','SELECT'),
--        has_table_privilege('anon','public.messages','INSERT');
-- Expected: false, false, false, false, false, false. (coupons.code has a
-- column grant for admin WHERE clauses, but its SELECT policy is
-- admin-only, so students receive no coupon rows.)
