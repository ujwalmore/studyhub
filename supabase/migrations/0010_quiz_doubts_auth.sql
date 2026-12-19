-- StudyHub: login-first auth profile fields, Daily Quiz / MCQ practice,
-- Student Doubts, referral codes. Run AFTER 0009 in Supabase SQL Editor.
-- Safe to re-run. DO NOT deploy frontend before running this if you want
-- quiz/doubts/referral data saved in Supabase (frontend has local fallbacks
-- for trying the UI, but real multi-student data needs these tables).
--
-- IMPORTANT (auth gate): the frontend now requires login before material.
-- For defence in depth, after running this you may also tighten catalogue
-- reads to authenticated-only; policies at the end of this file do that for
-- products/bundles/resources/coupons (published rows, logged-in students).

create extension if not exists pgcrypto;

-- ---------- Profiles: full name / referral ----------
alter table public.profiles
  add column if not exists full_name text,
  add column if not exists phone text,
  add column if not exists course text,
  add column if not exists university text,
  add column if not exists avatar_url text,
  add column if not exists referral_code text,
  add column if not exists referred_by_code text,
  add column if not exists referred_by uuid references auth.users(id) on delete set null;

create unique index if not exists profiles_referral_code_uidx
  on public.profiles (upper(referral_code)) where referral_code is not null;

-- Deterministic, readable referral code: NAME + 6 chars from the user id.
create or replace function public.make_referral_code(p_name text, p_id uuid)
returns text language sql immutable as $$
  select upper(
    coalesce(nullif(regexp_replace(coalesce(p_name,''), '[^A-Za-z]', '', 'g'), ''), 'STUDENT')
  ) || '-' || upper(substr(replace(p_id::text, '-', ''), 1, 6));
$$;

-- Backfill referral codes for existing students (trim long names).
update public.profiles
   set referral_code = public.make_referral_code(
         substr(coalesce(full_name, split_part(email, '@', 1)), 1, 10), id)
 where referral_code is null;

-- Sign-up metadata (full_name, referral_code_used) -> profile row.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_name text := nullif(btrim(coalesce(new.raw_user_meta_data->>'full_name', '')), '');
  v_ref  text := nullif(upper(btrim(coalesce(new.raw_user_meta_data->>'referral_code_used', ''))), '');
  v_referrer uuid;
begin
  if v_ref is not null then
    select id into v_referrer from public.profiles
     where upper(referral_code) = v_ref limit 1;
  end if;
  insert into public.profiles (id, email, role, full_name, referral_code, referred_by_code, referred_by)
  values (
    new.id, new.email,
    case when lower(new.email) = 'studyhubowner@gmail.com' then 'admin' else 'student' end,
    v_name,
    public.make_referral_code(substr(coalesce(v_name, split_part(new.email, '@', 1)), 1, 10), new.id),
    v_ref, v_referrer
  )
  on conflict (id) do update
    set full_name = coalesce(public.profiles.full_name, excluded.full_name),
        referral_code = coalesce(public.profiles.referral_code, excluded.referral_code),
        referred_by_code = coalesce(public.profiles.referred_by_code, excluded.referred_by_code),
        referred_by = coalesce(public.profiles.referred_by, excluded.referred_by);
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Students may update only their own safe profile columns (never role/email/
-- referral ownership). Column grants + existing guard trigger enforce this.
revoke update on public.profiles from authenticated;
grant update (full_name, phone, course, university, avatar_url, referred_by_code)
  on public.profiles to authenticated;

-- ---------- Daily Quiz / MCQ ----------
create table if not exists public.quiz_questions (
  id uuid primary key default gen_random_uuid(),
  subject text not null,
  board text check (board in ('MSBTE','DBATU','Both')) default 'Both',
  semester int check (semester between 1 and 8),
  question text not null,
  options jsonb not null check (jsonb_typeof(options) = 'array' and jsonb_array_length(options) >= 2),
  correct_index int not null check (correct_index >= 0),
  explanation text default '',
  difficulty text check (difficulty in ('easy','medium','hard')) default 'medium',
  published boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists quiz_questions_subject_idx on public.quiz_questions(subject, published);

create table if not exists public.quiz_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  mode text not null default 'daily' check (mode in ('daily','subject')),
  subject text,
  quiz_date date not null default current_date,
  total int not null check (total > 0),
  score int not null check (score >= 0),
  answers jsonb not null default '[]'::jsonb,
  time_taken_seconds int,
  created_at timestamptz not null default now()
);
create index if not exists quiz_attempts_user_idx on public.quiz_attempts(user_id, created_at desc);
create index if not exists quiz_attempts_date_idx on public.quiz_attempts(quiz_date, score desc);

alter table public.quiz_questions enable row level security;
alter table public.quiz_attempts enable row level security;

drop policy if exists "students read published quiz" on public.quiz_questions;
create policy "students read published quiz" on public.quiz_questions
  for select to authenticated using (published or public.is_admin());
drop policy if exists "admin manages quiz" on public.quiz_questions;
create policy "admin manages quiz" on public.quiz_questions
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "own quiz attempts read" on public.quiz_attempts;
create policy "own quiz attempts read" on public.quiz_attempts
  for select to authenticated using (user_id = auth.uid() or public.is_admin());
drop policy if exists "own quiz attempts insert" on public.quiz_attempts;
create policy "own quiz attempts insert" on public.quiz_attempts
  for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "admin quiz attempts" on public.quiz_attempts;
create policy "admin quiz attempts" on public.quiz_attempts
  for delete to authenticated using (public.is_admin());

revoke all on public.quiz_questions, public.quiz_attempts from anon;
grant select, insert, update, delete on public.quiz_questions to authenticated; -- RLS restricts writes to admin
grant select, insert, delete on public.quiz_attempts to authenticated;          -- RLS restricts rows

-- Leaderboard without exposing emails: display name + best/total score.
create or replace function public.quiz_leaderboard(p_limit int default 20)
returns table (display_name text, total_score bigint, attempts bigint, best_score int)
language sql stable security definer set search_path = public as $$
  select coalesce(nullif(btrim(p.full_name), ''), split_part(p.email, '@', 1)) as display_name,
         sum(a.score)::bigint as total_score,
         count(*)::bigint as attempts,
         max(a.score) as best_score
    from public.quiz_attempts a
    join public.profiles p on p.id = a.user_id
   where auth.uid() is not null
   group by p.id, p.full_name, p.email
   order by total_score desc, attempts asc
   limit greatest(1, least(coalesce(p_limit, 20), 100));
$$;
revoke all on function public.quiz_leaderboard(int) from public, anon;
grant execute on function public.quiz_leaderboard(int) to authenticated;

-- Seed sample MCQs (idempotent by question text).
insert into public.quiz_questions (subject, board, semester, question, options, correct_index, explanation, difficulty)
select v.subject, v.board, v.semester, v.question, v.options::jsonb, v.correct_index, v.explanation, v.difficulty
from (values
  ('DSA','Both',3,'What is the time complexity of binary search on a sorted array?','["O(n)","O(log n)","O(n log n)","O(1)"]',1,'Each step halves the search space, so it takes log2(n) steps.','easy'),
  ('DSA','Both',3,'Which data structure uses LIFO order?','["Queue","Stack","Array","Graph"]',1,'A stack pushes and pops from the same end: Last In, First Out.','easy'),
  ('DSA','Both',3,'In a singly linked list, inserting at the head is:','["O(n)","O(log n)","O(1)","O(n^2)"]',2,'Only the head pointer changes; no traversal is needed.','medium'),
  ('DSA','Both',3,'Which traversal of a BST gives sorted order?','["Preorder","Inorder","Postorder","Level order"]',1,'Inorder visits left subtree, root, then right subtree — ascending order in a BST.','medium'),
  ('Java','Both',4,'Which keyword prevents a class from being inherited?','["static","final","abstract","private"]',1,'A final class cannot be extended.','easy'),
  ('Java','Both',4,'What is the size of an int in Java?','["2 bytes","4 bytes","8 bytes","Depends on OS"]',1,'Java int is always 32-bit (4 bytes), platform independent.','easy'),
  ('Java','Both',4,'Which collection does not allow duplicate elements?','["List","Set","Queue","Deque"]',1,'Set implementations such as HashSet store unique elements only.','easy'),
  ('Java','Both',4,'Method overloading is decided at:','["Runtime","Compile time","Class loading","Garbage collection"]',1,'The compiler picks the overload from argument types.','medium'),
  ('DBMS','Both',4,'Which normal form removes partial dependency?','["1NF","2NF","3NF","BCNF"]',1,'2NF requires every non-key attribute to depend on the whole primary key.','medium'),
  ('DBMS','Both',4,'Which SQL command removes a table structure completely?','["DELETE","TRUNCATE","DROP","REMOVE"]',2,'DROP deletes the table definition and its data.','easy'),
  ('DBMS','Both',4,'A primary key must be:','["Nullable and unique","Unique and not null","Only numeric","Same in every table"]',1,'Primary key values uniquely identify rows and cannot be NULL.','easy'),
  ('DBMS','Both',4,'Which join returns all rows from the left table?','["Inner join","Left outer join","Cross join","Self join"]',1,'Left outer join keeps unmatched left rows with NULLs on the right.','medium'),
  ('Python','Both',3,'What does len([1,2,3]) return?','["2","3","4","Error"]',1,'The list has three elements.','easy'),
  ('Python','Both',3,'Which symbol starts a comment in Python?','["//","#","/*","--"]',1,'Python comments start with #.','easy'),
  ('Python','Both',3,'Which type is immutable?','["list","dict","tuple","set"]',2,'Tuples cannot be changed after creation.','medium'),
  ('Python','Both',3,'What is the output of 2 ** 3?','["6","8","9","5"]',1,'** is exponentiation: 2^3 = 8.','easy'),
  ('Networks','Both',4,'Which layer routes packets between networks?','["Data link","Network","Transport","Application"]',1,'The network layer (IP) handles logical addressing and routing.','medium'),
  ('Networks','Both',4,'HTTP normally uses which port?','["21","25","80","443"]',2,'HTTP = 80, HTTPS = 443.','easy'),
  ('Networks','Both',4,'Which protocol is connection-oriented and reliable?','["UDP","TCP","IP","ICMP"]',1,'TCP provides ordered, acknowledged delivery.','easy'),
  ('Networks','Both',4,'DNS mainly converts:','["IP to MAC","Domain names to IP addresses","Files to packets","Signals to bits"]',1,'DNS resolves hostnames to IP addresses.','easy')
) as v(subject, board, semester, question, options, correct_index, explanation, difficulty)
where not exists (select 1 from public.quiz_questions q where q.question = v.question);

-- ---------- Student Doubts ----------
create table if not exists public.doubts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  author_name text default '',
  title text not null check (char_length(btrim(title)) >= 5),
  body text not null check (char_length(btrim(body)) >= 5),
  subject text default '',
  board text check (board in ('MSBTE','DBATU','Both')) default 'Both',
  semester int check (semester between 1 and 8),
  status text not null default 'open' check (status in ('open','resolved')),
  pinned boolean not null default false,
  hidden boolean not null default false,
  reports_count int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists doubts_list_idx on public.doubts(hidden, pinned desc, created_at desc);
create index if not exists doubts_subject_idx on public.doubts(subject, board, semester);

create table if not exists public.doubt_answers (
  id uuid primary key default gen_random_uuid(),
  doubt_id uuid not null references public.doubts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  author_name text default '',
  body text not null check (char_length(btrim(body)) >= 2),
  is_admin_answer boolean not null default false,
  hidden boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists doubt_answers_doubt_idx on public.doubt_answers(doubt_id, created_at);

create table if not exists public.doubt_reports (
  doubt_id uuid not null references public.doubts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  reason text default '',
  created_at timestamptz not null default now(),
  primary key (doubt_id, user_id)
);

alter table public.doubts enable row level security;
alter table public.doubt_answers enable row level security;
alter table public.doubt_reports enable row level security;

drop policy if exists "students read visible doubts" on public.doubts;
create policy "students read visible doubts" on public.doubts
  for select to authenticated
  using ((not hidden) or user_id = auth.uid() or public.is_admin());
drop policy if exists "students ask doubts" on public.doubts;
create policy "students ask doubts" on public.doubts
  for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "own or admin update doubts" on public.doubts;
create policy "own or admin update doubts" on public.doubts
  for update to authenticated
  using (user_id = auth.uid() or public.is_admin())
  with check (user_id = auth.uid() or public.is_admin());
drop policy if exists "own or admin delete doubts" on public.doubts;
create policy "own or admin delete doubts" on public.doubts
  for delete to authenticated using (user_id = auth.uid() or public.is_admin());

drop policy if exists "students read visible answers" on public.doubt_answers;
create policy "students read visible answers" on public.doubt_answers
  for select to authenticated
  using ((not hidden) or user_id = auth.uid() or public.is_admin());
drop policy if exists "students answer doubts" on public.doubt_answers;
create policy "students answer doubts" on public.doubt_answers
  for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "own or admin delete answers" on public.doubt_answers;
create policy "own or admin delete answers" on public.doubt_answers
  for delete to authenticated using (user_id = auth.uid() or public.is_admin());
drop policy if exists "admin hides answers" on public.doubt_answers;
create policy "admin hides answers" on public.doubt_answers
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "students report doubts" on public.doubt_reports;
create policy "students report doubts" on public.doubt_reports
  for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "admin reads reports" on public.doubt_reports;
create policy "admin reads reports" on public.doubt_reports
  for select to authenticated using (public.is_admin() or user_id = auth.uid());

revoke all on public.doubts, public.doubt_answers, public.doubt_reports from anon;
grant select, insert, update, delete on public.doubts to authenticated;
grant select, insert, update, delete on public.doubt_answers to authenticated;
grant select, insert on public.doubt_reports to authenticated;

-- Report + bump counter atomically (one report per student).
create or replace function public.report_doubt(p_doubt_id uuid, p_reason text default '')
returns int language plpgsql security definer set search_path = public as $$
declare v_count int;
begin
  if auth.uid() is null then raise exception 'Login required'; end if;
  insert into public.doubt_reports (doubt_id, user_id, reason)
  values (p_doubt_id, auth.uid(), coalesce(p_reason, ''))
  on conflict (doubt_id, user_id) do nothing;
  update public.doubts
     set reports_count = (select count(*) from public.doubt_reports where doubt_id = p_doubt_id),
         updated_at = now()
   where id = p_doubt_id
   returning reports_count into v_count;
  return coalesce(v_count, 0);
end $$;
revoke all on function public.report_doubt(uuid, text) from public, anon;
grant execute on function public.report_doubt(uuid, text) to authenticated;

-- ---------- Login-first catalogue reads (defence in depth) ----------
-- Logged-out visitors should only see Login / Sign Up / Forgot / Privacy /
-- Terms. Restrict published catalogue reads to authenticated students.
do $$
begin
  if to_regclass('public.products') is not null then
    execute 'drop policy if exists "published products read" on public.products';
    execute 'create policy "published products read" on public.products for select to authenticated using (published or public.is_admin())';
    execute 'revoke select on public.products from anon';
    execute 'grant select on public.products to authenticated';
  end if;
  if to_regclass('public.bundles') is not null then
    execute 'drop policy if exists "published bundles read" on public.bundles';
    execute 'create policy "published bundles read" on public.bundles for select to authenticated using (published or public.is_admin())';
    execute 'revoke select on public.bundles from anon';
    execute 'grant select on public.bundles to authenticated';
  end if;
  if to_regclass('public.resources') is not null then
    execute 'drop policy if exists "published resources read" on public.resources';
    execute 'create policy "published resources read" on public.resources for select to authenticated using (published or public.is_admin())';
    execute 'revoke select on public.resources from anon';
    execute 'grant select on public.resources to authenticated';
  end if;
  if to_regclass('public.coupons') is not null then
    execute 'drop policy if exists "active coupons read" on public.coupons';
    execute 'create policy "active coupons read" on public.coupons for select to authenticated using (active or public.is_admin())';
    execute 'revoke select on public.coupons from anon';
    execute 'grant select on public.coupons to authenticated';
  end if;
end $$;

notify pgrst, 'reload schema';
