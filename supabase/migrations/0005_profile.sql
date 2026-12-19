-- StudyHub: proper student profile (full name + phone/WhatsApp).
-- Run AFTER 0001_schema.sql (and 0003/0004 for the backfill below to find
-- payer details; safe to run before them too — the backfill is skipped if
-- manual_payments does not exist yet). Safe to re-run.
--
-- Security model:
--   * Students can SELECT only their own profile row (admin: all rows).
--   * Students can UPDATE only their own row, and only the full_name and
--     phone columns (column-level GRANT). They have no INSERT/DELETE and
--     no UPDATE grant on id/email/role/suspended/created_at, so a student
--     can never make themselves admin, change their email, or un-suspend
--     themselves from the client.
--   * A guard trigger enforces the same rule again (defense in depth) and
--     validates name/phone format for client updates.
--   * Profile rows are still created only by the handle_new_user trigger
--     on sign-up (0001); the service role / SQL editor bypass RLS as usual.

-- 1) Profile fields.
alter table public.profiles add column if not exists full_name text;
alter table public.profiles add column if not exists phone text;

-- 2) Backfill from the student's most recent manual payment, where the
--    profile fields are still empty (payer name/phone are compulsory at
--    checkout since 0004, so most paying students already gave them).
do $$
begin
  if to_regclass('public.manual_payments') is not null then
    update public.profiles p
    set full_name = coalesce(p.full_name,
          case when char_length(btrim(coalesce(mp.payer_name, ''))) >= 2
               then regexp_replace(btrim(mp.payer_name), '\s+', ' ', 'g') end),
        phone     = coalesce(p.phone,
          case
            when regexp_replace(coalesce(mp.payer_phone, ''), '[\s-]', '', 'g') ~ '^\+91[6-9][0-9]{9}$'
              then regexp_replace(mp.payer_phone, '[\s-]', '', 'g')
            when regexp_replace(coalesce(mp.payer_phone, ''), '[\s-]', '', 'g') ~ '^91[6-9][0-9]{9}$'
              then '+' || regexp_replace(mp.payer_phone, '[\s-]', '', 'g')
            when regexp_replace(coalesce(mp.payer_phone, ''), '[\s-]', '', 'g') ~ '^[6-9][0-9]{9}$'
              then '+91' || regexp_replace(mp.payer_phone, '[\s-]', '', 'g')
          end)
    from (
      select distinct on (user_id) user_id, payer_name, payer_phone
      from public.manual_payments
      order by user_id, created_at desc
    ) mp
    where mp.user_id = p.id
      and (p.full_name is null or p.phone is null);
  end if;
end $$;

-- 3) Format checks (nullable: a brand-new student may not have filled
--    these in yet; the app requires them at checkout).
alter table public.profiles drop constraint if exists profiles_full_name_check;
alter table public.profiles add constraint profiles_full_name_check
  check (full_name is null or char_length(btrim(full_name)) between 2 and 80);
alter table public.profiles drop constraint if exists profiles_phone_check;
alter table public.profiles add constraint profiles_phone_check
  check (phone is null or phone ~ '^\+91[6-9][0-9]{9}$');

-- 4) RLS: own-row read (from 0001, recreated for safety), own-row update,
--    admin full access. No student insert/delete policy exists.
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

-- 5) Column-level grants: authenticated users may read profiles (RLS
--    limits rows) and update ONLY full_name + phone. This also applies to
--    the admin's client session — role/suspension changes are done in the
--    Supabase dashboard/SQL editor, never from the website.
revoke all on public.profiles from anon;
revoke insert, update, delete on public.profiles from authenticated;
grant select on public.profiles to authenticated;
grant update (full_name, phone) on public.profiles to authenticated;

-- 6) Guard trigger: even if grants/policies are loosened later, a client
--    update (auth.uid() present) can never change protected fields, and
--    name/phone are normalised/validated server-side.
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
      raise exception 'Only your name and phone can be changed from your profile.';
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
  end if;
  return new;
end $$;
drop trigger if exists guard_profile_fields on public.profiles;
create trigger guard_profile_fields before update on public.profiles
  for each row execute function public.guard_profile_fields();

-- 7) Make PostgREST pick up the new columns immediately.
notify pgrst, 'reload schema';
