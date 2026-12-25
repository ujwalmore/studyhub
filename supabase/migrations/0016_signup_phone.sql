-- StudyHub: required phone number at sign-up.
-- Run AFTER 0015 in Supabase SQL Editor. Safe to re-run.
-- The frontend requires a valid Indian mobile number and sends it in
-- auth user metadata as `phone` (normalized to +91XXXXXXXXXX), together
-- with `full_name`. This migration makes the profile trigger store both,
-- including when email confirmation means there is no immediate session.

alter table public.profiles
  add column if not exists full_name text,
  add column if not exists phone text,
  add column if not exists referral_code text,
  add column if not exists referred_by_code text,
  add column if not exists referred_by uuid references auth.users(id) on delete set null;

-- Keep the referral-code helper available if this file is re-run alone.
create or replace function public.make_referral_code(p_name text, p_id uuid)
returns text language sql immutable as $$
  select upper(
    coalesce(nullif(regexp_replace(coalesce(p_name,''), '[^A-Za-z]', '', 'g'), ''), 'STUDENT')
  ) || '-' || upper(substr(replace(p_id::text, '-', ''), 1, 6));
$$;

-- Normalize an Indian mobile number from sign-up metadata.
-- Accepts 9876543210, 919876543210 and +91 98765-43210.
-- Returns null for anything else so a bad metadata value can never
-- break account creation or store an invalid profile phone.
create or replace function public.normalize_indian_phone(p_phone text)
returns text language sql immutable as $$
  select case
    when regexp_replace(coalesce(p_phone, ''), '[\s-]', '', 'g') ~ '^\+91[6-9][0-9]{9}$'
      then regexp_replace(p_phone, '[\s-]', '', 'g')
    when regexp_replace(coalesce(p_phone, ''), '[\s-]', '', 'g') ~ '^91[6-9][0-9]{9}$'
      then '+' || regexp_replace(p_phone, '[\s-]', '', 'g')
    when regexp_replace(coalesce(p_phone, ''), '[\s-]', '', 'g') ~ '^[6-9][0-9]{9}$'
      then '+91' || regexp_replace(p_phone, '[\s-]', '', 'g')
    else null
  end;
$$;

-- Sign-up metadata (full_name, phone, referral_code_used) -> profile row.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_name text := nullif(btrim(coalesce(new.raw_user_meta_data->>'full_name', '')), '');
  v_phone text := public.normalize_indian_phone(new.raw_user_meta_data->>'phone');
  v_ref text := nullif(upper(btrim(coalesce(new.raw_user_meta_data->>'referral_code_used', ''))), '');
  v_referrer uuid;
begin
  if v_ref is not null then
    select id into v_referrer from public.profiles
     where upper(referral_code) = v_ref limit 1;
  end if;

  insert into public.profiles (
    id, email, role, full_name, phone, referral_code, referred_by_code, referred_by
  )
  values (
    new.id,
    new.email,
    case when lower(new.email) = 'studyhubowner@gmail.com' then 'admin' else 'student' end,
    v_name,
    v_phone,
    public.make_referral_code(substr(coalesce(v_name, split_part(new.email, '@', 1)), 1, 10), new.id),
    v_ref,
    v_referrer
  )
  on conflict (id) do update
    set full_name = coalesce(public.profiles.full_name, excluded.full_name),
        phone = coalesce(public.profiles.phone, excluded.phone),
        referral_code = coalesce(public.profiles.referral_code, excluded.referral_code),
        referred_by_code = coalesce(public.profiles.referred_by_code, excluded.referred_by_code),
        referred_by = coalesce(public.profiles.referred_by, excluded.referred_by);

  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Backfill existing profiles from sign-up metadata where the profile
-- phone/full name is still empty. Existing values are never overwritten.
update public.profiles p
   set phone = coalesce(p.phone, public.normalize_indian_phone(u.raw_user_meta_data->>'phone')),
       full_name = coalesce(p.full_name, nullif(btrim(coalesce(u.raw_user_meta_data->>'full_name', '')), ''))
  from auth.users u
 where u.id = p.id
   and (p.phone is null or p.full_name is null);

-- Stored profile phones must always be normalized Indian mobiles.
-- Nullable because older accounts created before this requirement may
-- not have a phone yet; new sign-ups are required to provide one.
alter table public.profiles drop constraint if exists profiles_phone_check;
alter table public.profiles add constraint profiles_phone_check
  check (phone is null or phone ~ '^\+91[6-9][0-9]{9}$');

-- Students may save their own name/phone; RLS and guard triggers from
-- earlier migrations still prevent role/email/suspension changes.
grant update (full_name, phone) on public.profiles to authenticated;

notify pgrst, 'reload schema';
