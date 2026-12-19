-- StudyHub: profile course / university / avatar (screenshot profile).
-- Run AFTER 0005_profile.sql. Safe to re-run.
--
-- Security model (same as 0005):
--   * Students SELECT only their own profile row (admin: all rows).
--   * Students UPDATE only their own row, and only full_name, phone,
--     course, university, avatar_url (column-level GRANT). No UPDATE grant
--     on id/email/role/suspended/created_at, so a student can never make
--     themselves admin, change their email, or un-suspend themselves.
--   * The guard trigger re-enforces protected fields and validates /
--     normalises every editable field server-side.

-- 1) New profile fields.
alter table public.profiles add column if not exists course text;
alter table public.profiles add column if not exists university text;
alter table public.profiles add column if not exists avatar_url text;

-- 2) Format checks (nullable: students may not have filled these in yet).
alter table public.profiles drop constraint if exists profiles_course_check;
alter table public.profiles add constraint profiles_course_check
  check (course is null or char_length(btrim(course)) between 1 and 80);
alter table public.profiles drop constraint if exists profiles_university_check;
alter table public.profiles add constraint profiles_university_check
  check (university is null or char_length(btrim(university)) between 1 and 120);
alter table public.profiles drop constraint if exists profiles_avatar_url_check;
alter table public.profiles add constraint profiles_avatar_url_check
  check (avatar_url is null or (avatar_url ~* '^https://' and char_length(avatar_url) <= 500));

-- 3) RLS (recreated for safety; identical to 0005).
alter table public.profiles enable row level security;
drop policy if exists "own profile read" on public.profiles;
create policy "own profile read" on public.profiles
  for select using (id = auth.uid() or public.is_admin());
drop policy if exists "own profile update" on public.profiles;
create policy "own profile update" on public.profiles
  for update using (id = auth.uid())
  with check (id = auth.uid());
drop policy if exists "admin profiles" on public.profiles;
create policy "admin profiles" on public.profiles
  for all using (public.is_admin()) with check (public.is_admin());

-- 4) Column-level grants: authenticated may update ONLY the editable
--    profile fields. This also applies to the admin's client session —
--    role/suspension changes happen in the Supabase dashboard/SQL editor.
revoke all on public.profiles from anon;
revoke insert, update, delete on public.profiles from authenticated;
grant select on public.profiles to authenticated;
grant update (full_name, phone, course, university, avatar_url)
  on public.profiles to authenticated;

-- 5) Guard trigger: protected fields can never change from the client;
--    editable fields are normalised/validated server-side.
create or replace function public.guard_profile_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null then
    if new.id is distinct from old.id
       or new.email is distinct from old.email
       or new.role is distinct from old.role
       or new.suspended is distinct from old.suspended
       or new.created_at is distinct from old.created_at then
      raise exception 'Only your profile details can be changed from your profile.';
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
create trigger guard_profile_fields before update on public.profiles
  for each row execute function public.guard_profile_fields();

-- 6) Make PostgREST pick up the new columns immediately.
notify pgrst, 'reload schema';
