-- 0033_co_admin_assign_fix.sql
-- Fix: owner could not assign a co-admin ("Only the owner can assign or
-- remove a co-admin.") even though studyhubowner@gmail.com / role='admin'
-- is correct. The guard trigger only allowed the exact transitions
-- student -> co_admin and co_admin -> student. Legacy profile rows whose
-- role is null / '' / any other legacy value (possible because 0025 added
-- profiles_role_check NOT VALID) were therefore rejected inside the
-- owner RPC, and the same applied to the suspended=false reactivation
-- that assign performs in the same update.
--
-- Fix, keeping every existing protection:
--   1. Normalise legacy non-owner roles to 'student'.
--   2. Guard: a role change is allowed only when the transaction flag
--      studyhub.owner_role_rpc='1' is set AND public.is_owner() is true
--      (the flag alone is never trusted), the target is not the owner
--      row, and the new role is 'co_admin' (assign) or 'student'
--      (remove). The old role may be any legacy value. Direct updates
--      by students/co-admins still fail: they cannot pass is_owner(),
--      and authenticated clients have no UPDATE grant on role anyway.
--   3. Suspended: the same owner-RPC path may reactivate the target
--      (suspended=false) while assigning, whatever the old role was.
--      All other suspend/unsuspend rules are unchanged.
--   4. assign/remove RPCs re-asserted: is_owner() checked first, owner
--      email refused, flag set only around the single update and
--      cleared afterwards. A suspended co-admin is reactivated by
--      assign instead of being reported as already co-admin.

-- 1) Normalise legacy roles (migration runs with auth.uid() null, so the
--    profile guard's website checks do not apply; owner row untouched).
update public.profiles
   set role = 'student'
 where lower(coalesce(email, '')) <> 'studyhubowner@gmail.com'
   and (role is null or role not in ('student', 'co_admin', 'admin'));

-- 2) Guard trigger: 0022 body with the role/suspended transitions widened
--    only for the verified owner-RPC path.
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
  v_is_owner_row boolean :=
    lower(coalesce(old.email, '')) = 'studyhubowner@gmail.com'
    or lower(coalesce(new.email, '')) = 'studyhubowner@gmail.com';
begin
  if auth.uid() is not null then
    if new.id is distinct from old.id
       or new.email is distinct from old.email
       or new.created_at is distinct from old.created_at then
      raise exception 'Protected profile fields cannot be changed from the website.';
    end if;

    if new.role is distinct from old.role then
      -- Owner RPC may move any non-owner profile to co_admin (assign)
      -- or back to student (remove), whatever legacy role it had.
      -- Nobody else, and never the owner row, and never to 'admin'.
      if not v_owner_role_rpc
         or v_is_owner_row
         or new.role not in ('co_admin', 'student') then
        raise exception 'Only the owner can assign or remove a co-admin.';
      end if;
    end if;

    if new.suspended is distinct from old.suspended then
      -- Assigning a co-admin also reactivates that account in the same RPC.
      if not (
           v_owner_role_rpc
           and not v_is_owner_row
           and new.role = 'co_admin'
           and new.suspended = false
         ) then
        if not public.is_admin() then
          raise exception 'Only an admin can suspend or unsuspend a student.';
        end if;
        if v_is_owner_row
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

-- 3) Owner-only RPCs, re-asserted with the flag discipline explicit.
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
  if v_profile.role is distinct from 'co_admin' then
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

revoke all on function public.assign_co_admin(text) from public, anon;
revoke all on function public.remove_co_admin(text) from public, anon;
grant execute on function public.assign_co_admin(text) to authenticated;
grant execute on function public.remove_co_admin(text) to authenticated;
-- Authenticated students/co-admins may reach the RPC endpoint, but each
-- function checks is_owner() before reading or changing any role, and
-- the guard re-checks is_owner() before allowing the role change.
