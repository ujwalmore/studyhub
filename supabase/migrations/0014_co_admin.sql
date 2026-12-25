-- StudyHub: owner-assigned co-admins.
-- Run AFTER 0013 in the Supabase SQL Editor. Safe to re-run.
--
-- Roles:
--   * admin    = the single owner, studyhubowner@gmail.com only.
--   * co_admin = an existing student account promoted by the owner. A
--                co-admin can use the admin dashboard/actions through the
--                existing is_admin() RLS policies and RPCs.
--   * student  = normal account; can never self-assign a role.
--
-- Only is_owner() can assign/remove co-admins. Co-admins cannot change
-- roles, remove another co-admin, suspend the owner/co-admins, or change
-- the owner account. Direct profile writes still have no role grant.
--
-- The owner identity is hard-coded below, with no settings-table dependency
-- and no fallback owner email.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 0) Suspension-column compatibility.
--    Repo migrations define profiles.suspended. Some live databases were
--    reported with profiles.is_suspended instead/additionally. Ensure the
--    canonical suspended column exists before any function/trigger below
--    references it, backfill it from is_suspended when present, and keep
--    the two columns synchronised if both exist.
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists suspended boolean not null default false;

do $$
begin
  if exists (
    select 1
      from information_schema.columns
     where table_schema = 'public'
       and table_name = 'profiles'
       and column_name = 'is_suspended'
  ) then
    -- Existing live suspension state wins during this one-time backfill.
    execute $sql$
      update public.profiles
         set suspended = coalesce(is_suspended, false)
       where suspended is distinct from coalesce(is_suspended, false)
    $sql$;

    -- Created dynamically because is_suspended is absent on a fresh repo
    -- database. The aaa_ prefix makes this BEFORE trigger run before the
    -- guard triggers, so an is_suspended change is checked as a suspended
    -- change too (including the owner/co-admin suspension protections).
    execute $sql$
      create or replace function public.sync_profile_suspension_columns()
      returns trigger
      language plpgsql
      security definer
      set search_path = public
      as $fn$
      begin
        if tg_op = 'INSERT' then
          if coalesce(new.is_suspended, false) then
            new.suspended := true;
          elsif coalesce(new.suspended, false) then
            new.is_suspended := true;
          else
            new.suspended := false;
            new.is_suspended := false;
          end if;
        elsif new.is_suspended is distinct from old.is_suspended
              and new.suspended is not distinct from old.suspended then
          new.suspended := coalesce(new.is_suspended, false);
        elsif new.suspended is distinct from old.suspended then
          new.is_suspended := coalesce(new.suspended, false);
        end if;
        return new;
      end
      $fn$
    $sql$;

    execute 'drop trigger if exists aaa_sync_profile_suspension_columns on public.profiles';
    execute $sql$
      create trigger aaa_sync_profile_suspension_columns
        before insert or update on public.profiles
        for each row execute function public.sync_profile_suspension_columns()
    $sql$;

    execute 'revoke all on function public.sync_profile_suspension_columns() from public, anon, authenticated';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1) Allow the co_admin role and normalise any legacy inconsistent rows.
-- ---------------------------------------------------------------------------
do $$
declare
  v_constraint record;
begin
  for v_constraint in
    select conname
      from pg_constraint
     where conrelid = 'public.profiles'::regclass
       and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%role%'
       and pg_get_constraintdef(oid) ilike '%student%'
       and pg_get_constraintdef(oid) ilike '%admin%'
  loop
    execute format('alter table public.profiles drop constraint %I', v_constraint.conname);
  end loop;
end $$;

alter table public.profiles
  add constraint profiles_role_check
  check (role in ('student', 'co_admin', 'admin'));

-- The owner email is always the sole full admin. Any other legacy admin row
-- (which the old guard should already have prevented) becomes a student;
-- the owner can then explicitly promote that account to co_admin if wanted.
update public.profiles
   set role = 'admin', suspended = false
 where lower(email) = 'studyhubowner@gmail.com'
   and (role <> 'admin' or suspended);

update public.profiles
   set role = 'student'
 where lower(email) <> 'studyhubowner@gmail.com'
   and role = 'admin';

create index if not exists profiles_role_idx
  on public.profiles (role, created_at desc);

-- ---------------------------------------------------------------------------
-- 2) Owner/admin identity helpers. Suspended co-admins lose admin access
--    immediately; the owner cannot be suspended by the guards below.
-- ---------------------------------------------------------------------------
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

-- Existing RLS policies/RPCs call is_admin() for dashboard access, so this
-- one change gives co-admins payments/products/students/notifications/etc.
-- Owner-only operations below check is_owner() instead.
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_owner() or public.is_co_admin();
$$;

revoke all on function public.is_owner() from public, anon;
revoke all on function public.is_co_admin() from public, anon;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_owner() to authenticated;
grant execute on function public.is_co_admin() to authenticated;
grant execute on function public.is_admin() to authenticated;

-- ---------------------------------------------------------------------------
-- 3) Role guard for inserts and every update path.
-- ---------------------------------------------------------------------------
create or replace function public.guard_admin_role()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if lower(new.email) = 'studyhubowner@gmail.com' then
    if new.role <> 'admin' then
      raise exception 'The owner account must remain admin';
    end if;
    if coalesce(new.suspended, false) then
      raise exception 'The owner account cannot be suspended';
    end if;
  elsif new.role = 'admin' then
    raise exception 'Only studyhubowner@gmail.com can be admin';
  end if;
  return new;
end $$;

drop trigger if exists guard_admin_role on public.profiles;
create trigger guard_admin_role
  before insert or update on public.profiles
  for each row execute function public.guard_admin_role();

-- Profile guard: preserve the editable-field validation from 0007 while
-- allowing a role change only inside the owner RPCs below. The transaction
-- setting is set only by those security-definer RPCs after is_owner(), and
-- the target transition is independently rechecked here.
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
      -- Assigning a co-admin also reactivates that account in the same RPC.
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
    new.course := nullif(regexp_replace(btrim(coalesce(new.course, '')), '\s+', ' ', 'g'), '');
    new.university := nullif(regexp_replace(btrim(coalesce(new.university, '')), '\s+', ' ', 'g'), '');
    new.avatar_url := nullif(btrim(coalesce(new.avatar_url, '')), '');
    if new.avatar_url is not null and new.avatar_url !~* '^https://' then
      raise exception 'Avatar photo link must start with https://';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists guard_profile_fields on public.profiles;
create trigger guard_profile_fields
  before update on public.profiles
  for each row execute function public.guard_profile_fields();

-- ---------------------------------------------------------------------------
-- 4) Profile RLS/grants. Admins (owner + co-admin) can read all profiles for
--    the Students tab. Authenticated clients still cannot insert/delete
--    profiles or update role/email/suspended columns directly.
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;

drop policy if exists "own profile read" on public.profiles;
create policy "own profile read" on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.is_admin());

drop policy if exists "own profile update" on public.profiles;
create policy "own profile update" on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

drop policy if exists "admin profiles" on public.profiles;
create policy "admin profiles" on public.profiles
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

revoke all on public.profiles from anon;
revoke insert, update, delete on public.profiles from authenticated;
grant select on public.profiles to authenticated;
grant update (full_name, phone, course, university, avatar_url, referred_by_code)
  on public.profiles to authenticated;

-- ---------------------------------------------------------------------------
-- 5) Owner-only co-admin RPCs.
-- ---------------------------------------------------------------------------
create or replace function public.list_co_admins()
returns table (
  id uuid,
  email text,
  full_name text,
  phone text,
  role text,
  suspended boolean,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_owner() then
    raise exception 'Only the owner can view co-admins';
  end if;

  return query
    select p.id, p.email, p.full_name, p.phone, p.role,
           coalesce(p.suspended, false), p.created_at
      from public.profiles p
     where p.role = 'co_admin'
     order by p.created_at asc;
end $$;

create or replace function public.assign_co_admin(p_email text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_profile public.profiles%rowtype;
begin
  if not public.is_owner() then
    raise exception 'Only the owner can assign a co-admin';
  end if;
  if v_email = '' or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Enter the existing student account email';
  end if;
  if v_email = 'studyhubowner@gmail.com' then
    raise exception 'The owner is already the main admin';
  end if;

  select * into v_profile
    from public.profiles
   where lower(email) = v_email
   for update;
  if not found then
    raise exception 'No StudyHub account found with this email. Ask the student to sign up first.';
  end if;
  if v_profile.role = 'admin' then
    raise exception 'This account is already the main admin';
  end if;
  if v_profile.role = 'co_admin' and not coalesce(v_profile.suspended, false) then
    return jsonb_build_object(
      'ok', true, 'alreadyCoAdmin', true,
      'id', v_profile.id, 'email', v_profile.email,
      'fullName', v_profile.full_name, 'role', 'co_admin'
    );
  end if;

  perform set_config('studyhub.owner_role_rpc', '1', true);
  update public.profiles
     set role = 'co_admin', suspended = false
   where id = v_profile.id;
  perform set_config('studyhub.owner_role_rpc', '', true);

  return jsonb_build_object(
    'ok', true, 'alreadyCoAdmin', false,
    'id', v_profile.id, 'email', v_profile.email,
    'fullName', v_profile.full_name, 'role', 'co_admin'
  );
end $$;

create or replace function public.remove_co_admin(p_email text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_profile public.profiles%rowtype;
begin
  if not public.is_owner() then
    raise exception 'Only the owner can remove a co-admin';
  end if;
  if v_email = '' then
    raise exception 'Co-admin email is required';
  end if;
  if v_email = 'studyhubowner@gmail.com' then
    raise exception 'The owner admin cannot be removed';
  end if;

  select * into v_profile
    from public.profiles
   where lower(email) = v_email
   for update;
  if not found then
    raise exception 'No StudyHub account found with this email';
  end if;
  if v_profile.role <> 'co_admin' then
    raise exception 'This account is not a co-admin';
  end if;

  perform set_config('studyhub.owner_role_rpc', '1', true);
  update public.profiles
     set role = 'student'
   where id = v_profile.id;
  perform set_config('studyhub.owner_role_rpc', '', true);

  return jsonb_build_object(
    'ok', true,
    'id', v_profile.id, 'email', v_profile.email,
    'fullName', v_profile.full_name, 'role', 'student'
  );
end $$;

revoke all on function public.list_co_admins() from public, anon;
revoke all on function public.assign_co_admin(text) from public, anon;
revoke all on function public.remove_co_admin(text) from public, anon;
grant execute on function public.list_co_admins() to authenticated;
grant execute on function public.assign_co_admin(text) to authenticated;
grant execute on function public.remove_co_admin(text) to authenticated;
-- Authenticated students/co-admins may reach the RPC endpoint, but each
-- function checks is_owner() before reading or changing any role.

-- ---------------------------------------------------------------------------
-- 6) Co-admins may suspend normal students, never owner/co-admin accounts.
-- ---------------------------------------------------------------------------
create or replace function public.admin_set_student_suspended(
  p_student_id uuid,
  p_suspended boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_student public.profiles%rowtype;
begin
  if not public.is_admin() then
    raise exception 'Only an admin can suspend or unsuspend students';
  end if;
  if p_student_id is null or p_suspended is null then
    raise exception 'Student and suspension status are required';
  end if;

  select * into v_student
    from public.profiles
   where id = p_student_id
   for update;
  if not found then
    raise exception 'Student not found';
  end if;
  if lower(v_student.email) = 'studyhubowner@gmail.com'
     or v_student.role in ('admin', 'co_admin') then
    raise exception 'Owner and co-admin accounts cannot be suspended';
  end if;

  update public.profiles
     set suspended = p_suspended
   where id = p_student_id;

  return jsonb_build_object(
    'ok', true,
    'studentId', p_student_id,
    'email', v_student.email,
    'suspended', p_suspended
  );
end $$;

revoke all on function public.admin_set_student_suspended(uuid, boolean)
  from public, anon;
grant execute on function public.admin_set_student_suspended(uuid, boolean)
  to authenticated;

notify pgrst, 'reload schema';
