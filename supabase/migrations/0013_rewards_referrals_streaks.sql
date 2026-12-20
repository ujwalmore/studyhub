-- StudyHub: Referral Rewards + Daily Streak Rewards (features 4 + 6).
-- Run AFTER 0010 (referral columns) in the Supabase SQL Editor.
-- Safe to re-run. The frontend works without this migration using local
-- fallbacks; running it makes streaks/referral counts follow the student
-- across devices and lets a student see who joined with their code
-- (display name + join date only, never email/phone).

create extension if not exists pgcrypto;

-- Referral columns normally come from 0010; add defensively so this file
-- can also run on a database that skipped part of 0010.
alter table public.profiles
  add column if not exists referral_code text,
  add column if not exists referred_by_code text,
  add column if not exists referred_by uuid references auth.users(id) on delete set null;

create unique index if not exists profiles_referral_code_uidx
  on public.profiles (upper(referral_code)) where referral_code is not null;
create index if not exists profiles_referred_by_idx
  on public.profiles (referred_by) where referred_by is not null;

-- Link any profile that stored only the code text (older sign-ups).
update public.profiles p
   set referred_by = r.id
  from public.profiles r
 where p.referred_by is null
   and p.referred_by_code is not null
   and upper(r.referral_code) = upper(p.referred_by_code)
   and r.id <> p.id;

-- ---------- Daily activity (login + quiz streak) ----------
create table if not exists public.daily_activity (
  user_id uuid not null references auth.users(id) on delete cascade,
  activity_date date not null default current_date,
  login_count int not null default 0 check (login_count >= 0),
  quiz_count int not null default 0 check (quiz_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, activity_date)
);
create index if not exists daily_activity_user_date_idx
  on public.daily_activity (user_id, activity_date desc);

alter table public.daily_activity enable row level security;

drop policy if exists "own daily activity read" on public.daily_activity;
create policy "own daily activity read" on public.daily_activity
  for select to authenticated
  using (user_id = auth.uid() or public.is_admin());

-- Writes go through record_daily_activity() only, so a student cannot
-- forge past streak days or another student's activity.
revoke all on public.daily_activity from anon, authenticated;
grant select on public.daily_activity to authenticated;

create or replace function public.record_daily_activity(p_kind text default 'login')
returns date
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if auth.uid() is null then
    raise exception 'Login required';
  end if;
  if p_kind not in ('login', 'quiz') then
    raise exception 'Unknown activity kind';
  end if;

  insert into public.daily_activity (user_id, activity_date, login_count, quiz_count)
  values (
    auth.uid(), v_today,
    case when p_kind = 'login' then 1 else 0 end,
    case when p_kind = 'quiz' then 1 else 0 end
  )
  on conflict (user_id, activity_date) do update
    set login_count = public.daily_activity.login_count + excluded.login_count,
        quiz_count = public.daily_activity.quiz_count + excluded.quiz_count,
        updated_at = now();

  return v_today;
end $$;

revoke all on function public.record_daily_activity(text) from public, anon;
grant execute on function public.record_daily_activity(text) to authenticated;

-- ---------- Rewards summary for the signed-in student ----------
-- Returns referral count/points, recent referred sign-ups (name + date
-- only), activity dates for the streak calendar, and quiz totals.
-- Points rule (mirrored in src/lib/growthFeatures.js):
--   50 points per referred sign-up.
-- Coupon rewards are NOT auto-created: at 3/5/10 friends the student can
-- request a reward coupon and the admin sends/verifies it, so discounts
-- stay under owner control.
create or replace function public.my_rewards_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_referral_count int := 0;
  v_recent jsonb := '[]'::jsonb;
  v_activity jsonb := '[]'::jsonb;
  v_quiz_points bigint := 0;
  v_quiz_attempts bigint := 0;
begin
  if v_uid is null then
    raise exception 'Login required';
  end if;

  select count(*) into v_referral_count
    from public.profiles
   where referred_by = v_uid;

  select coalesce(jsonb_agg(row_to_json(r) order by r.joined_at desc), '[]'::jsonb)
    into v_recent
    from (
      select coalesce(nullif(btrim(full_name), ''), 'StudyHub Student') as display_name,
             created_at as joined_at
        from public.profiles
       where referred_by = v_uid
       order by created_at desc
       limit 10
    ) r;

  select coalesce(jsonb_agg(activity_date order by activity_date), '[]'::jsonb)
    into v_activity
    from public.daily_activity
   where user_id = v_uid
     and activity_date >= ((now() at time zone 'Asia/Kolkata')::date - interval '400 days');

  if to_regclass('public.quiz_attempts') is not null then
    select coalesce(sum(score), 0), count(*)
      into v_quiz_points, v_quiz_attempts
      from public.quiz_attempts
     where user_id = v_uid;
  end if;

  return jsonb_build_object(
    'referral_count', v_referral_count,
    'referral_points', v_referral_count * 50,
    'recent_referrals', v_recent,
    'activity_dates', v_activity,
    'quiz_points', v_quiz_points,
    'quiz_attempts', v_quiz_attempts
  );
end $$;

revoke all on function public.my_rewards_summary() from public, anon;
grant execute on function public.my_rewards_summary() to authenticated;

notify pgrst, 'reload schema';
