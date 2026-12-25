-- StudyHub: repair Google/OAuth sign-up profile creation.
--
-- Live symptom: Google sign-up failed with a database error because
-- public.handle_new_user() called public.normalize_indian_phone(text),
-- but that helper was missing (partially applied 0016/0022 state).
-- The auth.users INSERT and its AFTER INSERT trigger are one transaction,
-- so the missing helper rolled back the whole Google account creation.
--
-- This migration is idempotent and defensive:
--   * recreates normalize_indian_phone() and make_referral_code();
--   * ensures the profile columns the trigger writes exist;
--   * recreates handle_new_user() so OAuth users (Google provides a name
--     but normally no phone) still get a profile row with phone = null;
--   * never lets a bad/absent phone, referral code, or optional metadata
--     value block auth account creation;
--   * recreates complete_required_profile() so the existing frontend
--     phone-completion gate can save the required phone after Google login;
--   * backfills profile rows for any auth users who do not have one.
--
-- Run after 0023. Safe to re-run. No rows are deleted.

-- ---------------------------------------------------------------------------
-- 1) Columns written by the profile trigger / phone-completion RPC.
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists full_name text,
  add column if not exists phone text,
  add column if not exists referral_code text,
  add column if not exists referred_by_code text,
  add column if not exists referred_by uuid references auth.users(id) on delete set null;

-- ---------------------------------------------------------------------------
-- 2) Helpers the trigger depends on. These MUST exist before the trigger
--    function is (re)created below.
-- ---------------------------------------------------------------------------

-- Normalize an Indian mobile number.
-- Accepts 9876543210, 919876543210, +91 98765-43210, 0091..., and values
-- containing spaces, hyphens, dots or parentheses.
-- Returns null for null/empty/invalid input instead of raising, so OAuth
-- sign-up without a phone creates the profile and the student completes
-- the required phone on the next screen.
create or replace function public.normalize_indian_phone(p_phone text)
returns text
language sql
immutable
set search_path = public
as $$
  with cleaned as (
    select regexp_replace(coalesce(p_phone, ''), '[^0-9+]', '', 'g') as value
  ), digits as (
    select case
      when value like '+%' then substr(value, 2)
      else value
    end as value
    from cleaned
  ), national as (
    select case
      when value ~ '^0091[6-9][0-9]{9}$' then substr(value, 5)
      when value ~ '^91[6-9][0-9]{9}$' then substr(value, 3)
      when value ~ '^[6-9][0-9]{9}$' then value
      else null
    end as value
    from digits
  )
  select case when value is null then null else '+91' || value end
  from national;
$$;

create or replace function public.make_referral_code(p_name text, p_id uuid)
returns text
language sql
immutable
set search_path = public
as $$
  select upper(
    coalesce(
      nullif(regexp_replace(coalesce(p_name, ''), '[^A-Za-z]', '', 'g'), ''),
      'STUDENT'
    )
  ) || '-' || upper(substr(replace(p_id::text, '-', ''), 1, 6));
$$;

-- Helpers are called by security-definer trigger/RPC code; clients do not
-- need direct EXECUTE access.
revoke all on function public.normalize_indian_phone(text)
  from public, anon, authenticated;
revoke all on function public.make_referral_code(text, uuid)
  from public, anon, authenticated;

-- Normalize any already-stored valid phone variants. Invalid legacy values
-- are left untouched here; the constraint step below only adds the check
-- when existing rows satisfy it.
update public.profiles
   set phone = public.normalize_indian_phone(phone)
 where phone is not null
   and public.normalize_indian_phone(phone) is not null
   and phone is distinct from public.normalize_indian_phone(phone);

-- ---------------------------------------------------------------------------
-- 3) Defensive auth -> profile trigger.
--    Google metadata normally contains full_name/name and no phone.
--    Email sign-up metadata contains full_name + phone. Both must work.
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_name text := nullif(
    btrim(coalesce(
      v_meta->>'full_name',
      v_meta->>'name',
      v_meta->>'display_name',
      ''
    )),
    ''
  );
  -- Null is intentional for Google/OAuth users without a phone. The
  -- frontend needsPhoneCompletion gate then requires phone completion
  -- before material access (owner exempt, as before).
  v_phone text := public.normalize_indian_phone(
    coalesce(v_meta->>'phone', v_meta->>'phone_number', v_meta->>'mobile')
  );
  v_ref text := nullif(
    upper(btrim(coalesce(v_meta->>'referral_code_used', ''))),
    ''
  );
  v_referrer uuid;
begin
  -- Referral lookup is optional metadata: never block account creation.
  if v_ref is not null then
    begin
      select id into v_referrer
        from public.profiles
       where upper(referral_code) = v_ref
       limit 1;
    exception when others then
      v_referrer := null;
    end;
  end if;

  begin
    insert into public.profiles (
      id, email, role, full_name, phone,
      referral_code, referred_by_code, referred_by
    )
    values (
      new.id,
      new.email,
      case
        when lower(coalesce(new.email, '')) = 'studyhubowner@gmail.com'
          then 'admin'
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
  exception when others then
    -- Last-resort minimal profile. Optional profile metadata must not make
    -- Google/email account creation fail. If even this cannot be written
    -- (for example a stale profile owns the unique email under another id),
    -- return NEW so auth succeeds; complete_required_profile() can create
    -- or repair the row after login, and the backfill below is re-runnable.
    raise warning 'StudyHub handle_new_user full profile insert failed for %: %',
      new.id, sqlerrm;
    begin
      insert into public.profiles (id, email, role, full_name, phone)
      values (
        new.id,
        new.email,
        case
          when lower(coalesce(new.email, '')) = 'studyhubowner@gmail.com'
            then 'admin'
          else 'student'
        end,
        v_name,
        v_phone
      )
      on conflict (id) do update
        set full_name =
              coalesce(public.profiles.full_name, excluded.full_name),
            phone = coalesce(public.profiles.phone, excluded.phone);
    exception when others then
      raise warning 'StudyHub handle_new_user minimal profile insert failed for %: %',
        new.id, sqlerrm;
    end;
  end;

  return new;
end $$;

revoke all on function public.handle_new_user()
  from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- 4) Phone completion after Google login.
--    Recreated here because it also depends on normalize_indian_phone();
--    if that helper was missing live, this RPC would fail the same way.
-- ---------------------------------------------------------------------------
create or replace function public.complete_required_profile(
  p_full_name text,
  p_phone text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_name text :=
    regexp_replace(btrim(coalesce(p_full_name, '')), '\s+', ' ', 'g');
  v_phone text := public.normalize_indian_phone(p_phone);
  v_profile public.profiles%rowtype;
begin
  if v_uid is null then
    raise exception 'Please log in first';
  end if;
  if char_length(v_name) < 2 then
    raise exception 'Please enter your full name.';
  end if;
  if v_phone is null then
    raise exception
      'Please enter a valid 10-digit Indian mobile number. Phone number is required.';
  end if;

  select email into v_email
    from auth.users
   where id = v_uid;
  if v_email is null then
    raise exception 'Account not found';
  end if;

  insert into public.profiles (
    id, email, role, full_name, phone, referral_code
  )
  values (
    v_uid,
    v_email,
    case
      when lower(v_email) = 'studyhubowner@gmail.com' then 'admin'
      else 'student'
    end,
    v_name,
    v_phone,
    public.make_referral_code(substr(v_name, 1, 10), v_uid)
  )
  on conflict (id) do update
    set full_name = excluded.full_name,
        phone = excluded.phone,
        referral_code =
          coalesce(public.profiles.referral_code, excluded.referral_code)
  returning * into v_profile;

  return to_jsonb(v_profile);
end $$;

revoke all on function public.complete_required_profile(text, text)
  from public, anon;
grant execute on function public.complete_required_profile(text, text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 5) Backfill/repair existing auth users.
--    Creates missing profiles (phone stays null for Google users until the
--    completion screen) and fills empty name/phone from metadata without
--    overwriting existing values. Skips a row only if another profile id
--    already owns that unique email, so re-running cannot fail on it.
-- ---------------------------------------------------------------------------
insert into public.profiles (
  id, email, role, full_name, phone, referral_code
)
select
  u.id,
  u.email,
  case
    when lower(coalesce(u.email, '')) = 'studyhubowner@gmail.com'
      then 'admin'
    else 'student'
  end,
  nullif(
    btrim(coalesce(
      u.raw_user_meta_data->>'full_name',
      u.raw_user_meta_data->>'name',
      u.raw_user_meta_data->>'display_name',
      ''
    )),
    ''
  ),
  public.normalize_indian_phone(
    coalesce(
      u.raw_user_meta_data->>'phone',
      u.raw_user_meta_data->>'phone_number',
      u.raw_user_meta_data->>'mobile'
    )
  ),
  public.make_referral_code(
    substr(
      coalesce(
        nullif(
          btrim(coalesce(
            u.raw_user_meta_data->>'full_name',
            u.raw_user_meta_data->>'name',
            u.raw_user_meta_data->>'display_name',
            ''
          )),
          ''
        ),
        ''
      ),
      1,
      10
    ),
    u.id
  )
from auth.users u
where u.email is not null
  and not exists (
    select 1
      from public.profiles p
     where p.id = u.id
        or lower(p.email) = lower(u.email)
  )
on conflict (id) do nothing;

update public.profiles p
   set full_name = coalesce(
         p.full_name,
         nullif(
           btrim(coalesce(
             u.raw_user_meta_data->>'full_name',
             u.raw_user_meta_data->>'name',
             u.raw_user_meta_data->>'display_name',
             ''
           )),
           ''
         )
       ),
       phone = coalesce(
         p.phone,
         public.normalize_indian_phone(
           coalesce(
             u.raw_user_meta_data->>'phone',
             u.raw_user_meta_data->>'phone_number',
             u.raw_user_meta_data->>'mobile'
           )
         )
       ),
       referral_code = coalesce(
         p.referral_code,
         public.make_referral_code(
           substr(coalesce(p.full_name, ''), 1, 10),
           p.id
         )
       )
  from auth.users u
 where u.id = p.id
   and (p.full_name is null or p.phone is null or p.referral_code is null);

-- ---------------------------------------------------------------------------
-- 6) Phone format constraint, added only when existing data satisfies it.
--    Phone remains nullable for Google users until completion.
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1
      from public.profiles
     where phone is not null
       and phone !~ '^\+91[6-9][0-9]{9}$'
  ) then
    alter table public.profiles
      drop constraint if exists profiles_phone_check;
    alter table public.profiles
      add constraint profiles_phone_check
      check (phone is null or phone ~ '^\+91[6-9][0-9]{9}$');
  else
    raise notice
      'profiles_phone_check not added: existing invalid phone values need cleanup first.';
  end if;
end $$;

notify pgrst, 'reload schema';

-- Verification after running (read-only):
--   select to_regprocedure('public.normalize_indian_phone(text)');
--   select public.normalize_indian_phone(null);              -- null
--   select public.normalize_indian_phone('98765 43210');     -- +919876543210
--   select tgname from pg_trigger
--    where tgrelid = 'auth.users'::regclass
--      and tgname = 'on_auth_user_created' and not tgisinternal;
--   select count(*) from auth.users u
--    where not exists (select 1 from public.profiles p where p.id = u.id);
