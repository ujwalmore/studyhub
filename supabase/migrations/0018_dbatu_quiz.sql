-- StudyHub: DBATU official-syllabus quiz (programmes / subject banks /
-- mappings / server-graded sessions).
-- Run AFTER 0001-0017 in the Supabase SQL Editor. Safe to re-run.
-- This migration contains NO seed data: programmes, mappings and question
-- banks are loaded separately by an admin.
--
-- Security model (the important change):
--   * Students can no longer read public.quiz_questions directly, and can
--     no longer insert public.quiz_attempts directly. Correct answers and
--     explanations never leave the server before submission.
--   * A student starts a quiz with start_dbatu_quiz(mapping_id, exclude_ids)
--     which creates a quiz_sessions row holding 20 randomly drawn question
--     ids (no correct_index / explanation in the response), then submits
--     with submit_dbatu_quiz(session_id, answers, time_taken_seconds) which
--     grades server-side exactly once and inserts the attempt.
--     p_answers may be an object map {question_id: selected_index|null}
--     or an array of {question_id, selected_index} objects.
--   * Admin/co-admin (public.is_admin(), migration 0014) keep full CRUD on
--     programmes/banks/mappings/questions through RLS.
--   * A subject bank is publishable only with exactly 50 published, valid
--     questions. admin_import_quiz_questions() always leaves the bank in
--     'draft' (even when replacing a published bank: it unpublishes first,
--     inside the same transaction); publish afterwards with
--     admin_set_subject_bank_status(bank_id, 'published'). While a bank is
--     published, triggers refuse any insert/update/delete that would move
--     its published-question count away from 50.
--   * quiz_questions.status ('draft'|'published'|'archived') is the source
--     of truth; the legacy published boolean is kept in sync by trigger.
--     On INSERT, omitting status derives it from published (legacy rows /
--     legacy admin inserts keep working); when both are supplied, status
--     wins. On UPDATE, whichever of status/published changed wins.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 0) Helpers
-- ---------------------------------------------------------------------------

-- Whitespace normalisation used for duplicate detection. Case, symbols and
-- non-Latin scripts are preserved on purpose: Vu/(bD) vs Vu/(bd), -1 vs 1
-- and Devanagari questions/options are genuinely different. Mirrors
-- normalizeQuizText() in src/lib/dbatuQuiz.js.
create or replace function public.normalize_quiz_text(p_value text)
returns text
language sql
immutable
parallel safe
as $$
  select btrim(regexp_replace(coalesce(p_value, ''), '\s+', ' ', 'g'));
$$;

-- A bank question is valid only as a complete, unambiguous MCQ: non-empty
-- question, exactly 4 distinct non-empty string options, correct_index
-- 0-3, and non-empty explanation / syllabus unit / known difficulty.
create or replace function public.quiz_bank_question_is_valid(
  p_question text,
  p_options jsonb,
  p_correct_index int,
  p_explanation text,
  p_unit text,
  p_difficulty text
)
returns boolean
language sql
immutable
parallel safe
as $$
  select coalesce(
    btrim(coalesce(p_question, '')) <> ''
    and public.normalize_quiz_text(p_question) <> ''
    and p_correct_index between 0 and 3
    and btrim(coalesce(p_explanation, '')) <> ''
    and btrim(coalesce(p_unit, '')) <> ''
    and lower(btrim(coalesce(p_difficulty, ''))) in ('easy', 'medium', 'hard')
    and (case
           when jsonb_typeof(p_options) = 'array'
                and jsonb_array_length(p_options) = 4
           then (
             select count(*) = 4
                    and count(distinct public.normalize_quiz_text(e.elem #>> '{}')) = 4
               from jsonb_array_elements(p_options) as e(elem)
              where jsonb_typeof(e.elem) = 'string'
                and btrim(e.elem #>> '{}') <> ''
                and public.normalize_quiz_text(e.elem #>> '{}') <> ''
           )
           else false
         end),
    false);
$$;

revoke all on function public.normalize_quiz_text(text) from public, anon;
grant execute on function public.normalize_quiz_text(text) to authenticated;
revoke all on function public.quiz_bank_question_is_valid(text, jsonb, int, text, text, text)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 1) Programmes, subject banks, mappings
-- ---------------------------------------------------------------------------

create table if not exists public.quiz_programmes (
  id uuid primary key default gen_random_uuid(),
  slug text not null,
  name text not null,
  short_name text,
  family text,
  aliases jsonb not null default '[]'::jsonb,
  branch_codes jsonb not null default '[]'::jsonb,
  status text not null default 'draft'
    check (status in ('draft', 'published', 'awaited', 'archived')),
  gaps jsonb not null default '[]'::jsonb,
  source_title text,
  source_url text,
  effective_year text,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint quiz_programmes_slug_unique unique (slug),
  constraint quiz_programmes_slug_check check (btrim(slug) <> ''),
  constraint quiz_programmes_name_check check (btrim(name) <> ''),
  constraint quiz_programmes_aliases_check check (jsonb_typeof(aliases) = 'array'),
  constraint quiz_programmes_branch_codes_check check (jsonb_typeof(branch_codes) = 'array'),
  constraint quiz_programmes_gaps_check check (jsonb_typeof(gaps) in ('array', 'object')),
  constraint quiz_programmes_source_url_check
    check (source_url is null or source_url ~* '^https?://')
);

create table if not exists public.quiz_subject_banks (
  id uuid primary key default gen_random_uuid(),
  canonical_key text not null,
  title text not null,
  normalized_title text not null default '',
  course_code text,
  category text,
  status text not null default 'draft'
    check (status in ('draft', 'published', 'awaited', 'archived')),
  required_question_count int not null default 50
    check (required_question_count = 50),
  source_title text,
  source_url text,
  effective_year text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint quiz_subject_banks_canonical_key_unique unique (canonical_key),
  constraint quiz_subject_banks_canonical_key_check check (btrim(canonical_key) <> ''),
  constraint quiz_subject_banks_title_check check (btrim(title) <> ''),
  constraint quiz_subject_banks_metadata_check check (jsonb_typeof(metadata) = 'object'),
  constraint quiz_subject_banks_source_url_check
    check (source_url is null or source_url ~* '^https?://')
);

create table if not exists public.quiz_subject_mappings (
  id uuid primary key default gen_random_uuid(),
  programme_id uuid not null
    references public.quiz_programmes(id) on delete cascade,
  subject_bank_id uuid
    references public.quiz_subject_banks(id) on delete set null,
  year int not null check (year between 1 and 4),
  semester int not null check (semester between 1 and 8),
  course_code text,
  title_as_printed text not null,
  category text,
  credits numeric check (credits is null or credits >= 0),
  flags jsonb not null default '{}'::jsonb,
  status text not null default 'awaited'
    check (status in ('official', 'awaited', 'excluded', 'archived')),
  source_title text,
  source_url text,
  effective_year text,
  sort_order int not null default 0,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint quiz_subject_mappings_title_check check (btrim(title_as_printed) <> ''),
  constraint quiz_subject_mappings_flags_check
    check (jsonb_typeof(flags) in ('array', 'object')),
  constraint quiz_subject_mappings_metadata_check check (jsonb_typeof(metadata) = 'object'),
  constraint quiz_subject_mappings_source_url_check
    check (source_url is null or source_url ~* '^https?://'),
  -- Semester 1-2 = Year 1, 3-4 = Year 2, 5-6 = Year 3, 7-8 = Year 4.
  constraint quiz_subject_mappings_year_semester_check
    check (year = ((semester - 1) / 2) + 1)
);

-- Columns for a partially-created table from an interrupted earlier run.
alter table public.quiz_programmes
  add column if not exists short_name text,
  add column if not exists family text,
  add column if not exists aliases jsonb not null default '[]'::jsonb,
  add column if not exists branch_codes jsonb not null default '[]'::jsonb,
  add column if not exists status text not null default 'draft',
  add column if not exists gaps jsonb not null default '[]'::jsonb,
  add column if not exists source_title text,
  add column if not exists source_url text,
  add column if not exists effective_year text,
  add column if not exists sort_order int not null default 0,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();
alter table public.quiz_subject_banks
  add column if not exists normalized_title text not null default '',
  add column if not exists course_code text,
  add column if not exists category text,
  add column if not exists status text not null default 'draft',
  add column if not exists required_question_count int not null default 50,
  add column if not exists source_title text,
  add column if not exists source_url text,
  add column if not exists effective_year text,
  add column if not exists metadata jsonb not null default '{}'::jsonb,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();
alter table public.quiz_subject_mappings
  add column if not exists subject_bank_id uuid
    references public.quiz_subject_banks(id) on delete set null,
  add column if not exists course_code text,
  add column if not exists category text,
  add column if not exists credits numeric,
  add column if not exists flags jsonb not null default '{}'::jsonb,
  add column if not exists status text not null default 'awaited',
  add column if not exists source_title text,
  add column if not exists source_url text,
  add column if not exists effective_year text,
  add column if not exists sort_order int not null default 0,
  add column if not exists metadata jsonb not null default '{}'::jsonb,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

-- Check constraints for the same partial-run case. NOT VALID so legacy bad
-- rows cannot fail the migration; they still bind every insert/update.
do $$
declare r record;
begin
  for r in select * from (values
    ('quiz_programmes', 'quiz_programmes_status_check',
     'status in (''draft'', ''published'', ''awaited'', ''archived'')'),
    ('quiz_subject_banks', 'quiz_subject_banks_status_check',
     'status in (''draft'', ''published'', ''awaited'', ''archived'')'),
    ('quiz_subject_banks', 'quiz_subject_banks_required_count_check',
     'required_question_count = 50'),
    ('quiz_subject_mappings', 'quiz_subject_mappings_status_check',
     'status in (''official'', ''awaited'', ''excluded'', ''archived'')'),
    ('quiz_subject_mappings', 'quiz_subject_mappings_year_check',
     'year between 1 and 4'),
    ('quiz_subject_mappings', 'quiz_subject_mappings_semester_check',
     'semester between 1 and 8'),
    ('quiz_subject_mappings', 'quiz_subject_mappings_year_semester_check',
     'year = ((semester - 1) / 2) + 1'),
    ('quiz_subject_mappings', 'quiz_subject_mappings_credits_check',
     'credits is null or credits >= 0')
  ) as v(table_name, constraint_name, expression)
  loop
    if not exists (
      select 1 from pg_constraint
       where conrelid = ('public.' || r.table_name)::regclass
         and conname = r.constraint_name
    ) then
      execute format('alter table public.%I add constraint %I check (%s) not valid',
                     r.table_name, r.constraint_name, r.expression);
    end if;
  end loop;
end $$;

create unique index if not exists quiz_programmes_slug_uidx
  on public.quiz_programmes (slug);
create unique index if not exists quiz_subject_banks_canonical_key_uidx
  on public.quiz_subject_banks (canonical_key);
-- One mapping row per programme/year/semester/subject-as-printed/code/status.
-- Expression index so NULL course codes still collide instead of slipping
-- past a plain unique constraint; title is compared normalised.
create unique index if not exists quiz_subject_mappings_unique_uidx
  on public.quiz_subject_mappings (
    programme_id, year, semester,
    public.normalize_quiz_text(title_as_printed),
    coalesce(lower(btrim(course_code)), ''),
    status
  );
create index if not exists quiz_programmes_status_sort_idx
  on public.quiz_programmes (status, sort_order, name);
create index if not exists quiz_subject_banks_status_idx
  on public.quiz_subject_banks (status, normalized_title);
create index if not exists quiz_subject_mappings_programme_idx
  on public.quiz_subject_mappings (programme_id, year, semester, sort_order);
create index if not exists quiz_subject_mappings_bank_idx
  on public.quiz_subject_mappings (subject_bank_id, status);

-- ---------------------------------------------------------------------------
-- 2) Extend quiz_questions / quiz_attempts; add quiz_sessions
-- ---------------------------------------------------------------------------

-- Legacy columns later migrations added; repeated so this file also repairs
-- a database where 0011/0012/0017 were skipped.
alter table public.quiz_questions
  add column if not exists department text default 'All',
  add column if not exists is_sample boolean not null default false,
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists subject_bank_id uuid
    references public.quiz_subject_banks(id) on delete restrict,
  add column if not exists mapping_id uuid
    references public.quiz_subject_mappings(id) on delete set null,
  add column if not exists unit text,
  add column if not exists source_title text,
  add column if not exists source_url text,
  add column if not exists effective_year text,
  add column if not exists normalized_question text,
  add column if not exists status text;

-- Backfill only rows that need it (legacy published flag is the truth here).
update public.quiz_questions
   set status = case when published then 'published' else 'draft' end
 where status is null;
update public.quiz_questions
   set normalized_question = public.normalize_quiz_text(question)
 where normalized_question is null or normalized_question = '';

-- No default on status: the guard trigger derives it from `published` when
-- an insert omits it, so legacy admin inserts keep their meaning.
alter table public.quiz_questions alter column status drop default;
alter table public.quiz_questions alter column status set not null;
alter table public.quiz_questions alter column normalized_question set default '';
update public.quiz_questions set normalized_question = '' where normalized_question is null;
alter table public.quiz_questions alter column normalized_question set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.quiz_questions'::regclass
       and conname = 'quiz_questions_status_check'
  ) then
    alter table public.quiz_questions
      add constraint quiz_questions_status_check
      check (status in ('draft', 'published', 'archived')) not valid;
  end if;
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.quiz_questions'::regclass
       and conname = 'quiz_questions_source_url_check'
  ) then
    alter table public.quiz_questions
      add constraint quiz_questions_source_url_check
      check (source_url is null or source_url ~* '^https?://') not valid;
  end if;
end $$;

-- No duplicate question text (normalised) inside one bank. Legacy questions
-- with no bank are unaffected.
create unique index if not exists quiz_questions_bank_normalized_uidx
  on public.quiz_questions (subject_bank_id, normalized_question)
  where subject_bank_id is not null;
create index if not exists quiz_questions_bank_status_idx
  on public.quiz_questions (subject_bank_id, status);
create index if not exists quiz_questions_mapping_idx
  on public.quiz_questions (mapping_id) where mapping_id is not null;

alter table public.quiz_attempts
  add column if not exists department text,
  add column if not exists semester int,
  add column if not exists question_ids text[] not null default '{}'::text[],
  add column if not exists is_random boolean not null default true,
  add column if not exists programme_id uuid
    references public.quiz_programmes(id) on delete set null,
  add column if not exists subject_bank_id uuid
    references public.quiz_subject_banks(id) on delete set null,
  add column if not exists mapping_id uuid
    references public.quiz_subject_mappings(id) on delete set null,
  add column if not exists session_id uuid;

create table if not exists public.quiz_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  programme_id uuid references public.quiz_programmes(id) on delete set null,
  mapping_id uuid references public.quiz_subject_mappings(id) on delete set null,
  subject_bank_id uuid references public.quiz_subject_banks(id) on delete set null,
  mode text not null default 'subject' check (mode in ('daily', 'subject')),
  question_ids uuid[] not null default '{}'::uuid[],
  answers jsonb not null default '[]'::jsonb,
  score int check (score is null or score >= 0),
  total int not null default 20 check (total > 0),
  started_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '2 hours'),
  submitted_at timestamptz,
  attempt_id uuid references public.quiz_attempts(id) on delete set null,
  constraint quiz_sessions_question_count_chk_v2
    check (cardinality(question_ids) = total),
  constraint quiz_sessions_score_total_chk_v2
    check (score is null or score <= total),
  constraint quiz_sessions_answers_type_chk_v2
    check (jsonb_typeof(answers) in ('array', 'object')),
  constraint quiz_sessions_expiry_after_start_chk_v2 check (expires_at > started_at)
);

alter table public.quiz_sessions
  add column if not exists programme_id uuid
    references public.quiz_programmes(id) on delete set null,
  add column if not exists mapping_id uuid
    references public.quiz_subject_mappings(id) on delete set null,
  add column if not exists subject_bank_id uuid
    references public.quiz_subject_banks(id) on delete set null,
  add column if not exists mode text not null default 'subject',
  add column if not exists question_ids uuid[] not null default '{}'::uuid[],
  add column if not exists answers jsonb not null default '[]'::jsonb,
  add column if not exists score int,
  add column if not exists total int not null default 20,
  add column if not exists started_at timestamptz not null default now(),
  add column if not exists expires_at timestamptz not null default (now() + interval '2 hours'),
  add column if not exists submitted_at timestamptz,
  add column if not exists attempt_id uuid
    references public.quiz_attempts(id) on delete set null;

-- quiz_attempts.session_id -> quiz_sessions (added after sessions exist).
do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.quiz_attempts'::regclass
       and conname = 'quiz_attempts_session_id_fk'
  ) then
    alter table public.quiz_attempts
      add constraint quiz_attempts_session_id_fk
      foreign key (session_id) references public.quiz_sessions(id)
      on delete set null;
  end if;
end $$;

-- One attempt per session, one session per attempt.
create unique index if not exists quiz_attempts_session_uidx
  on public.quiz_attempts (session_id) where session_id is not null;
create unique index if not exists quiz_sessions_attempt_uidx
  on public.quiz_sessions (attempt_id) where attempt_id is not null;
create index if not exists quiz_sessions_user_idx
  on public.quiz_sessions (user_id, started_at desc);
create index if not exists quiz_sessions_mapping_idx
  on public.quiz_sessions (mapping_id, started_at desc);
create index if not exists quiz_sessions_open_expiry_idx
  on public.quiz_sessions (expires_at) where submitted_at is null;
create index if not exists quiz_attempts_programme_idx
  on public.quiz_attempts (programme_id, created_at desc) where programme_id is not null;
create index if not exists quiz_attempts_bank_idx
  on public.quiz_attempts (subject_bank_id, created_at desc) where subject_bank_id is not null;
create index if not exists quiz_attempts_mapping_idx
  on public.quiz_attempts (mapping_id, created_at desc) where mapping_id is not null;

-- ---------------------------------------------------------------------------
-- 3) Write triggers: normalisation, status/published sync, publish gate
-- ---------------------------------------------------------------------------

create or replace function public.quiz_programmes_before_write()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.slug := lower(btrim(coalesce(new.slug, '')));
  new.name := btrim(coalesce(new.name, ''));
  new.short_name := nullif(btrim(coalesce(new.short_name, '')), '');
  new.family := nullif(btrim(coalesce(new.family, '')), '');
  new.aliases := coalesce(new.aliases, '[]'::jsonb);
  new.branch_codes := coalesce(new.branch_codes, '[]'::jsonb);
  new.gaps := coalesce(new.gaps, '[]'::jsonb);
  new.status := lower(btrim(coalesce(nullif(btrim(coalesce(new.status, '')), ''), 'draft')));
  new.source_title := nullif(btrim(coalesce(new.source_title, '')), '');
  new.source_url := nullif(btrim(coalesce(new.source_url, '')), '');
  new.effective_year := nullif(btrim(coalesce(new.effective_year, '')), '');
  new.sort_order := coalesce(new.sort_order, 0);
  if tg_op = 'UPDATE' then new.updated_at := now(); end if;
  return new;
end $$;

create or replace function public.quiz_subject_banks_before_write()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.canonical_key := lower(btrim(coalesce(new.canonical_key, '')));
  new.title := btrim(coalesce(new.title, ''));
  new.normalized_title := public.normalize_quiz_text(new.title);
  new.course_code := nullif(btrim(coalesce(new.course_code, '')), '');
  new.category := nullif(btrim(coalesce(new.category, '')), '');
  new.status := lower(btrim(coalesce(nullif(btrim(coalesce(new.status, '')), ''), 'draft')));
  new.required_question_count := coalesce(new.required_question_count, 50);
  new.source_title := nullif(btrim(coalesce(new.source_title, '')), '');
  new.source_url := nullif(btrim(coalesce(new.source_url, '')), '');
  new.effective_year := nullif(btrim(coalesce(new.effective_year, '')), '');
  new.metadata := coalesce(new.metadata, '{}'::jsonb);
  if tg_op = 'UPDATE' then new.updated_at := now(); end if;
  return new;
end $$;

create or replace function public.quiz_subject_mappings_before_write()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.title_as_printed := btrim(coalesce(new.title_as_printed, ''));
  new.course_code := nullif(btrim(coalesce(new.course_code, '')), '');
  new.category := nullif(btrim(coalesce(new.category, '')), '');
  new.flags := coalesce(new.flags, '{}'::jsonb);
  new.status := lower(btrim(coalesce(nullif(btrim(coalesce(new.status, '')), ''), 'awaited')));
  new.source_title := nullif(btrim(coalesce(new.source_title, '')), '');
  new.source_url := nullif(btrim(coalesce(new.source_url, '')), '');
  new.effective_year := nullif(btrim(coalesce(new.effective_year, '')), '');
  new.sort_order := coalesce(new.sort_order, 0);
  new.metadata := coalesce(new.metadata, '{}'::jsonb);
  if tg_op = 'UPDATE' then new.updated_at := now(); end if;
  return new;
end $$;

-- Publish gate for every path (RPC and direct admin update alike): a bank
-- may become 'published' only with exactly 50 published, valid questions.
-- A bank can never be inserted already published, because no question can
-- reference it yet; create it as draft, import, then publish.
create or replace function public.quiz_subject_banks_publish_gate()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count int;
begin
  if new.status <> 'published' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    raise exception 'Create the subject bank as draft, import exactly 50 questions, then publish it.';
  end if;
  if old.status = 'published'
     and new.required_question_count is not distinct from old.required_question_count then
    return new;
  end if;
  select count(*) into v_count
    from public.quiz_questions q
   where q.subject_bank_id = new.id
     and q.status = 'published'
     and public.quiz_bank_question_is_valid(
           q.question, q.options, q.correct_index, q.explanation, q.unit, q.difficulty);
  if v_count <> 50 then
    raise exception 'Subject bank cannot be published: it has % published valid questions, exactly 50 are required.', v_count;
  end if;
  return new;
end $$;

drop trigger if exists quiz_programmes_before_write on public.quiz_programmes;
create trigger quiz_programmes_before_write
  before insert or update on public.quiz_programmes
  for each row execute function public.quiz_programmes_before_write();
drop trigger if exists quiz_subject_banks_before_write on public.quiz_subject_banks;
create trigger quiz_subject_banks_before_write
  before insert or update on public.quiz_subject_banks
  for each row execute function public.quiz_subject_banks_before_write();
drop trigger if exists quiz_subject_banks_publish_gate on public.quiz_subject_banks;
create trigger quiz_subject_banks_publish_gate
  before insert or update of status, required_question_count on public.quiz_subject_banks
  for each row execute function public.quiz_subject_banks_publish_gate();
drop trigger if exists quiz_subject_mappings_before_write on public.quiz_subject_mappings;
create trigger quiz_subject_mappings_before_write
  before insert or update on public.quiz_subject_mappings
  for each row execute function public.quiz_subject_mappings_before_write();

-- Backfill normalised bank titles for rows created before this migration.
update public.quiz_subject_banks
   set normalized_title = public.normalize_quiz_text(title)
 where normalized_title is distinct from public.normalize_quiz_text(title);

-- Question guard (replaces the 0017 version, keeping its legacy rules):
--   * every question: non-empty text, >= 2 options, correct_index in range,
--     known difficulty; normalised text and status/published kept in sync.
--   * bank questions additionally: exactly 4 distinct non-empty options,
--     correct_index 0-3, explanation, unit and difficulty all required.
--   * while a bank is published, no insert/update/delete may move its
--     published-question count away from 50. Editing a published question
--     in place is allowed; adding/removing/unpublishing/moving one is not.
--     admin_import_quiz_questions() unpublishes the bank to 'draft' first
--     (same transaction), which is the supported replace path.
-- The bank row is locked FOR UPDATE whenever its published set is touched,
-- so concurrent edits cannot race the count check.
create or replace function public.guard_quiz_question_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_bank_status text;
  v_published_count int;
  v_leaving_published_bank boolean := false;
  v_entering_published_bank boolean := false;
begin
  if tg_op = 'DELETE' then
    if old.subject_bank_id is not null and old.status = 'published' then
      select b.status into v_bank_status
        from public.quiz_subject_banks b
       where b.id = old.subject_bank_id
       for update;
      if v_bank_status = 'published' then
        raise exception 'Cannot delete a published question from a published subject bank (exactly 50 must stay published). Set the bank to draft first, or replace it with admin_import_quiz_questions.';
      end if;
    end if;
    return old;
  end if;

  -- Normalise text fields; derived columns are never trusted from clients.
  new.question := btrim(coalesce(new.question, ''));
  new.normalized_question := public.normalize_quiz_text(new.question);
  new.explanation := coalesce(new.explanation, '');
  new.difficulty := lower(btrim(coalesce(
    nullif(btrim(coalesce(new.difficulty, '')), ''), 'medium')));
  new.unit := nullif(btrim(coalesce(new.unit, '')), '');
  new.source_title := nullif(btrim(coalesce(new.source_title, '')), '');
  new.source_url := nullif(btrim(coalesce(new.source_url, '')), '');
  new.effective_year := nullif(btrim(coalesce(new.effective_year, '')), '');

  -- status <-> published sync (status wins when both are supplied).
  if tg_op = 'INSERT' then
    if new.status is null then
      new.status := case when coalesce(new.published, true)
                         then 'published' else 'draft' end;
    end if;
    new.status := lower(btrim(new.status));
    new.published := (new.status = 'published');
  else
    if new.status is null then
      new.status := old.status;
    end if;
    new.status := lower(btrim(new.status));
    if new.status is distinct from old.status then
      new.published := (new.status = 'published');
    elsif new.published is distinct from old.published then
      new.status := case
                      when new.published then 'published'
                      when old.status = 'archived' then 'archived'
                      else 'draft'
                    end;
    else
      new.published := (new.status = 'published');
    end if;
  end if;

  -- Validation.
  if new.question = '' then
    raise exception 'Quiz question text is required.';
  end if;
  if jsonb_typeof(new.options) <> 'array' or jsonb_array_length(new.options) < 2 then
    raise exception 'Quiz question needs at least 2 options.';
  end if;
  if new.correct_index is null
     or new.correct_index < 0
     or new.correct_index >= jsonb_array_length(new.options) then
    raise exception 'Correct option is outside the options list.';
  end if;
  if new.difficulty not in ('easy', 'medium', 'hard') then
    raise exception 'Difficulty must be easy, medium or hard.';
  end if;
  if new.subject_bank_id is not null
     and not public.quiz_bank_question_is_valid(
           new.question, new.options, new.correct_index,
           new.explanation, new.unit, new.difficulty) then
    raise exception 'Subject-bank questions need exactly 4 distinct non-empty options, correct_index 0-3, an explanation, a syllabus unit and difficulty easy/medium/hard.';
  end if;

  -- Published-bank count guard.
  if tg_op = 'UPDATE' then
    v_leaving_published_bank :=
      old.subject_bank_id is not null
      and old.status = 'published'
      and (new.subject_bank_id is distinct from old.subject_bank_id
           or new.status <> 'published');
    v_entering_published_bank :=
      new.subject_bank_id is not null
      and new.status = 'published'
      and (new.subject_bank_id is distinct from old.subject_bank_id
           or old.status <> 'published');
  else
    v_entering_published_bank :=
      new.subject_bank_id is not null and new.status = 'published';
  end if;

  if v_leaving_published_bank then
    select b.status into v_bank_status
      from public.quiz_subject_banks b
     where b.id = old.subject_bank_id
     for update;
    if v_bank_status = 'published' then
      raise exception 'Cannot remove or unpublish a question from a published subject bank (exactly 50 must stay published). Set the bank to draft first, or replace it with admin_import_quiz_questions.';
    end if;
  end if;

  if v_entering_published_bank then
    select b.status into v_bank_status
      from public.quiz_subject_banks b
     where b.id = new.subject_bank_id
     for update;
    if v_bank_status = 'published' then
      select count(*) into v_published_count
        from public.quiz_questions q
       where q.subject_bank_id = new.subject_bank_id
         and q.status = 'published'
         and q.id <> new.id;
      if v_published_count >= 50 then
        raise exception 'Published subject bank already has 50 published questions; set it to draft before changing its questions.';
      end if;
    end if;
  end if;

  new.updated_at := now();
  return new;
end $$;

drop trigger if exists guard_quiz_question_fields on public.quiz_questions;
create trigger guard_quiz_question_fields
  before insert or update or delete on public.quiz_questions
  for each row execute function public.guard_quiz_question_fields();

revoke all on function public.quiz_programmes_before_write() from public, anon, authenticated;
revoke all on function public.quiz_subject_banks_before_write() from public, anon, authenticated;
revoke all on function public.quiz_subject_mappings_before_write() from public, anon, authenticated;
revoke all on function public.quiz_subject_banks_publish_gate() from public, anon, authenticated;
revoke all on function public.guard_quiz_question_fields() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4) RLS + grants
--    Students (authenticated, not admin) may read only the published/awaited
--    catalogue. They get NO direct access to quiz_questions (answers stay
--    server-side), cannot insert/update attempts, and can only read their
--    own sessions/attempts. Admin/co-admin via public.is_admin() manage the
--    catalogue and questions; sessions are select-only for everyone through
--    the API (writes happen only inside the security-definer RPCs).
-- ---------------------------------------------------------------------------

alter table public.quiz_programmes enable row level security;
alter table public.quiz_subject_banks enable row level security;
alter table public.quiz_subject_mappings enable row level security;
alter table public.quiz_questions enable row level security;
alter table public.quiz_attempts enable row level security;
alter table public.quiz_sessions enable row level security;

revoke all on public.quiz_programmes, public.quiz_subject_banks,
  public.quiz_subject_mappings, public.quiz_questions,
  public.quiz_attempts, public.quiz_sessions from public, anon;

grant select, insert, update, delete on public.quiz_programmes to authenticated;
grant select, insert, update, delete on public.quiz_subject_banks to authenticated;
grant select, insert, update, delete on public.quiz_subject_mappings to authenticated;
-- Grant exists so admins can work; RLS below restricts every row to admins.
grant select, insert, update, delete on public.quiz_questions to authenticated;
-- Attempts are created only by submit_dbatu_quiz(); admins may delete.
revoke insert, update on public.quiz_attempts from authenticated;
grant select, delete on public.quiz_attempts to authenticated;
-- Sessions are created/updated only by the RPCs.
revoke insert, update, delete on public.quiz_sessions from authenticated;
grant select on public.quiz_sessions to authenticated;

-- Programmes: students see published + awaited; admin manages all.
drop policy if exists "students read visible quiz programmes" on public.quiz_programmes;
create policy "students read visible quiz programmes" on public.quiz_programmes
  for select to authenticated
  using (status in ('published', 'awaited'));
drop policy if exists "admin manages quiz programmes" on public.quiz_programmes;
create policy "admin manages quiz programmes" on public.quiz_programmes
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Subject banks: students see published + awaited (draft = in preparation,
-- hidden); admin manages all.
drop policy if exists "students read visible quiz subject banks" on public.quiz_subject_banks;
create policy "students read visible quiz subject banks" on public.quiz_subject_banks
  for select to authenticated
  using (status in ('published', 'awaited'));
drop policy if exists "admin manages quiz subject banks" on public.quiz_subject_banks;
create policy "admin manages quiz subject banks" on public.quiz_subject_banks
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Mappings: students see official + awaited rows of a visible programme;
-- admin manages all.
drop policy if exists "students read visible quiz subject mappings" on public.quiz_subject_mappings;
create policy "students read visible quiz subject mappings" on public.quiz_subject_mappings
  for select to authenticated
  using (
    status in ('official', 'awaited')
    and exists (
      select 1 from public.quiz_programmes p
       where p.id = programme_id
         and p.status in ('published', 'awaited')
    )
  );
drop policy if exists "admin manages quiz subject mappings" on public.quiz_subject_mappings;
create policy "admin manages quiz subject mappings" on public.quiz_subject_mappings
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Questions: admin only. The old student-read policy is removed on purpose:
-- students receive questions exclusively through start_dbatu_quiz(), which
-- never returns correct_index or explanation.
drop policy if exists "students read published quiz" on public.quiz_questions;
drop policy if exists "admin manages quiz" on public.quiz_questions;
create policy "admin manages quiz" on public.quiz_questions
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Attempts: own/admin read, admin delete, no client insert/update.
drop policy if exists "own quiz attempts read" on public.quiz_attempts;
create policy "own quiz attempts read" on public.quiz_attempts
  for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
drop policy if exists "own quiz attempts insert" on public.quiz_attempts;
drop policy if exists "admin quiz attempts" on public.quiz_attempts;
create policy "admin quiz attempts" on public.quiz_attempts
  for delete to authenticated
  using (public.is_admin());

-- Sessions: own/admin read only.
drop policy if exists "own quiz sessions read" on public.quiz_sessions;
create policy "own quiz sessions read" on public.quiz_sessions
  for select to authenticated
  using (user_id = auth.uid() or public.is_admin());

-- ---------------------------------------------------------------------------
-- 5) Student RPCs: start (20 random, no answers) + submit (server grading)
-- ---------------------------------------------------------------------------

create or replace function public.start_dbatu_quiz(
  p_mapping_id uuid,
  p_exclude_question_ids uuid[] default '{}'::uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_programme_id uuid;
  v_bank_id uuid;
  v_mapping public.quiz_subject_mappings%rowtype;
  v_programme public.quiz_programmes%rowtype;
  v_bank public.quiz_subject_banks%rowtype;
  v_exclude uuid[];
  v_question_ids uuid[];
  v_published_valid_count int;
  v_session public.quiz_sessions%rowtype;
  v_questions jsonb;
begin
  if v_uid is null then
    raise exception 'Login required to start a quiz.';
  end if;
  if p_mapping_id is null then
    raise exception 'Subject mapping is required.';
  end if;

  select m.programme_id, m.subject_bank_id
    into v_programme_id, v_bank_id
    from public.quiz_subject_mappings m
   where m.id = p_mapping_id;
  if not found then
    raise exception 'Subject not found.';
  end if;

  -- Hold the catalogue rows still while checking them, so an admin cannot
  -- unpublish/replace the bank halfway through starting a session.
  perform 1 from public.quiz_programmes where id = v_programme_id for share;
  if v_bank_id is not null then
    perform 1 from public.quiz_subject_banks where id = v_bank_id for share;
  end if;
  perform 1 from public.quiz_subject_mappings where id = p_mapping_id for share;

  select * into v_mapping from public.quiz_subject_mappings where id = p_mapping_id;
  select * into v_programme from public.quiz_programmes where id = v_mapping.programme_id;
  if v_mapping.subject_bank_id is not null then
    select * into v_bank from public.quiz_subject_banks where id = v_mapping.subject_bank_id;
  end if;

  if v_mapping.status <> 'official' then
    raise exception 'Official syllabus awaited for this subject.';
  end if;
  if v_programme.status <> 'published' then
    raise exception 'This programme is not published yet.';
  end if;
  if v_bank.id is null or v_bank.status <> 'published' then
    raise exception 'Question bank in preparation for this subject.';
  end if;

  select count(*) into v_published_valid_count
    from public.quiz_questions q
   where q.subject_bank_id = v_bank.id
     and q.status = 'published'
     and public.quiz_bank_question_is_valid(
           q.question, q.options, q.correct_index, q.explanation, q.unit, q.difficulty);
  if v_published_valid_count <> 50 then
    raise exception 'Question bank in preparation for this subject.';
  end if;

  select coalesce(array_agg(x), '{}'::uuid[]) into v_exclude
    from unnest(coalesce(p_exclude_question_ids, '{}'::uuid[])) as x
   where x is not null;

  -- Draw 20, avoiding the previous set whenever the 50-question pool allows.
  select coalesce(array_agg(id), '{}'::uuid[]) into v_question_ids
    from (
      select q.id
        from public.quiz_questions q
       where q.subject_bank_id = v_bank.id
         and q.status = 'published'
         and public.quiz_bank_question_is_valid(
               q.question, q.options, q.correct_index, q.explanation, q.unit, q.difficulty)
         and not (q.id = any (v_exclude))
       order by random()
       limit 20
    ) picked;

  if cardinality(v_question_ids) < 20 then
    v_question_ids := v_question_ids || coalesce((
      select array_agg(id)
        from (
          select q.id
            from public.quiz_questions q
           where q.subject_bank_id = v_bank.id
             and q.status = 'published'
             and public.quiz_bank_question_is_valid(
                   q.question, q.options, q.correct_index, q.explanation, q.unit, q.difficulty)
             and not (q.id = any (v_question_ids))
           order by random()
           limit 20 - cardinality(v_question_ids)
        ) filler
    ), '{}'::uuid[]);
  end if;

  if cardinality(v_question_ids) <> 20 then
    raise exception 'Question bank in preparation for this subject.';
  end if;

  insert into public.quiz_sessions (
    user_id, programme_id, mapping_id, subject_bank_id, mode,
    question_ids, answers, total, started_at, expires_at
  ) values (
    v_uid, v_programme.id, v_mapping.id, v_bank.id, 'subject',
    v_question_ids, '[]'::jsonb, 20, now(), now() + interval '2 hours'
  )
  returning * into v_session;

  -- Questions in drawn order; correct_index/explanation are never included.
  select coalesce(jsonb_agg(
           jsonb_build_object(
             'id', q.id,
             'question_id', q.id,
             'question', q.question,
             'options', q.options,
             'difficulty', q.difficulty,
             'unit', q.unit,
             'subject', v_bank.title
           ) order by picked.ord), '[]'::jsonb)
    into v_questions
    from unnest(v_question_ids) with ordinality as picked(qid, ord)
    join public.quiz_questions q on q.id = picked.qid;

  return jsonb_build_object(
    'session_id', v_session.id,
    'id', v_session.id,
    'session', jsonb_build_object(
      'id', v_session.id,
      'programme_id', v_session.programme_id,
      'mapping_id', v_session.mapping_id,
      'subject_bank_id', v_session.subject_bank_id,
      'mode', v_session.mode,
      'total', v_session.total,
      'started_at', v_session.started_at,
      'expires_at', v_session.expires_at
    ),
    'programme_id', v_programme.id,
    'mapping_id', v_mapping.id,
    'subject_bank_id', v_bank.id,
    'subject', v_bank.title,
    'title_as_printed', v_mapping.title_as_printed,
    'course_code', coalesce(v_mapping.course_code, v_bank.course_code),
    'semester', v_mapping.semester,
    'total', v_session.total,
    'expires_at', v_session.expires_at,
    'questions', v_questions
  );
end $$;

create or replace function public.submit_dbatu_quiz(
  p_session_id uuid,
  p_answers jsonb,
  p_time_taken_seconds int default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_session public.quiz_sessions%rowtype;
  v_answer_map jsonb := '{}'::jsonb;
  v_bad_count int;
  v_answer_count int;
  v_distinct_count int;
  v_score int;
  v_total int;
  v_graded_count int;
  v_review jsonb;
  v_attempt_answers jsonb;
  v_session_answers jsonb;
  v_subject text;
  v_department text;
  v_semester int;
  v_attempt_id uuid;
  v_uuid_pattern constant text :=
    '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
begin
  if v_uid is null then
    raise exception 'Login required to submit a quiz.';
  end if;
  if p_session_id is null then
    raise exception 'Quiz session is required.';
  end if;
  if p_time_taken_seconds is not null
     and (p_time_taken_seconds < 0 or p_time_taken_seconds > 86400) then
    raise exception 'Invalid time taken.';
  end if;

  -- Locking the session row makes submission exactly-once, even if the
  -- student double-taps or two requests race.
  select * into v_session
    from public.quiz_sessions
   where id = p_session_id and user_id = v_uid
   for update;
  if not found then
    raise exception 'Quiz session not found.';
  end if;
  if v_session.submitted_at is not null then
    raise exception 'This quiz has already been submitted.';
  end if;
  if v_session.expires_at <= now() then
    raise exception 'This quiz session has expired. Please start a new quiz.';
  end if;

  -- Normalise p_answers (object map or array of objects) into
  -- {question_id: selected_index|null}. Missing questions count as
  -- unanswered; unknown/duplicate questions and out-of-range selections
  -- are rejected.
  if p_answers is null then
    v_answer_map := '{}'::jsonb;
  elsif jsonb_typeof(p_answers) = 'object' then
    select count(*) into v_bad_count
      from jsonb_each(p_answers) as e(key, value)
     where case
             when e.key !~ v_uuid_pattern then true
             when not (e.key::uuid = any (v_session.question_ids)) then true
             when e.value = 'null'::jsonb then false
             when jsonb_typeof(e.value) = 'number'
                  and (e.value #>> '{}') ~ '^[0-3](\.0+)?$' then false
             when jsonb_typeof(e.value) = 'string'
                  and (e.value #>> '{}') ~ '^[0-3]$' then false
             else true
           end;
    if v_bad_count > 0 then
      raise exception 'Answers must map each session question_id to a selected_index between 0 and 3, or null.';
    end if;
    select coalesce(jsonb_object_agg(
             e.key,
             case when e.value = 'null'::jsonb then null
                  else ((e.value #>> '{}')::numeric)::int end), '{}'::jsonb)
      into v_answer_map
      from jsonb_each(p_answers) as e(key, value);
  elsif jsonb_typeof(p_answers) = 'array' then
    with parsed as (
      select coalesce(elem ->> 'question_id', elem ->> 'id') as qid,
             coalesce(elem -> 'selected_index', elem -> 'selected',
                      elem -> 'answer_index') as sel
        from jsonb_array_elements(p_answers) as elem
    )
    select count(*) filter (
             where case
                     when qid is null or qid !~ v_uuid_pattern then true
                     when not (qid::uuid = any (v_session.question_ids)) then true
                     when sel is null or sel = 'null'::jsonb then false
                     when jsonb_typeof(sel) = 'number'
                          and (sel #>> '{}') ~ '^[0-3](\.0+)?$' then false
                     when jsonb_typeof(sel) = 'string'
                          and (sel #>> '{}') ~ '^[0-3]$' then false
                     else true
                   end),
           count(*),
           count(distinct qid)
      into v_bad_count, v_answer_count, v_distinct_count
      from parsed;
    if v_bad_count > 0 then
      raise exception 'Answers must list each session question_id with a selected_index between 0 and 3, or null.';
    end if;
    if v_answer_count <> v_distinct_count then
      raise exception 'Duplicate answers for the same question.';
    end if;
    select coalesce(jsonb_object_agg(
             parsed.qid,
             case when parsed.sel is null or parsed.sel = 'null'::jsonb then null
                  else ((parsed.sel #>> '{}')::numeric)::int end), '{}'::jsonb)
      into v_answer_map
      from (
        select coalesce(elem ->> 'question_id', elem ->> 'id') as qid,
               coalesce(elem -> 'selected_index', elem -> 'selected',
                        elem -> 'answer_index') as sel
          from jsonb_array_elements(p_answers) as elem
      ) parsed;
  else
    raise exception 'Answers must be an object map or an array of {question_id, selected_index}.';
  end if;

  v_total := cardinality(v_session.question_ids);

  select count(*) filter (where s.selected_index is not null
                             and s.selected_index = s.correct_index),
         count(*),
         coalesce(jsonb_agg(jsonb_build_object(
           'question_id', s.id,
           'id', s.id,
           'question', s.question,
           'options', s.options,
           'selected_index', s.selected_index,
           'selected', s.selected_index,
           'correct_index', s.correct_index,
           'explanation', s.explanation,
           'is_correct', (s.selected_index is not null
                          and s.selected_index = s.correct_index),
           'unit', s.unit,
           'difficulty', s.difficulty,
           'subject', s.subject
         ) order by s.ord), '[]'::jsonb),
         coalesce(jsonb_agg(jsonb_build_object(
           'question_id', s.id,
           'selected', s.selected_index,
           'selected_index', s.selected_index,
           'correct_index', s.correct_index,
           'is_correct', (s.selected_index is not null
                          and s.selected_index = s.correct_index)
         ) order by s.ord), '[]'::jsonb),
         coalesce(jsonb_agg(jsonb_build_object(
           'question_id', s.id,
           'selected_index', s.selected_index
         ) order by s.ord), '[]'::jsonb)
    into v_score, v_graded_count, v_review, v_attempt_answers, v_session_answers
    from (
      select q.id, q.question, q.options, q.correct_index, q.explanation,
             q.unit, q.difficulty, q.subject, picked.ord,
             (v_answer_map ->> q.id::text)::int as selected_index
        from unnest(v_session.question_ids) with ordinality as picked(qid, ord)
        join public.quiz_questions q on q.id = picked.qid
    ) s;

  if v_graded_count <> v_total then
    raise exception 'A question in this session is no longer available. Please start a new quiz.';
  end if;
  v_score := coalesce(v_score, 0);

  select coalesce(b.title, m.title_as_printed, 'DBATU Quiz'),
         coalesce(p.short_name, p.name, 'DBATU'),
         m.semester
    into v_subject, v_department, v_semester
    from (select 1) as one
    left join public.quiz_subject_banks b on b.id = v_session.subject_bank_id
    left join public.quiz_subject_mappings m on m.id = v_session.mapping_id
    left join public.quiz_programmes p on p.id = v_session.programme_id;

  insert into public.quiz_attempts (
    user_id, mode, subject, department, semester, quiz_date, total, score,
    answers, time_taken_seconds, question_ids, is_random,
    programme_id, subject_bank_id, mapping_id, session_id
  ) values (
    v_uid, v_session.mode, v_subject, v_department, v_semester, current_date,
    v_total, v_score, v_attempt_answers, p_time_taken_seconds,
    coalesce((select array_agg(qid::text order by ord)
                from unnest(v_session.question_ids) with ordinality as t(qid, ord)),
             '{}'::text[]),
    true,
    v_session.programme_id, v_session.subject_bank_id, v_session.mapping_id,
    v_session.id
  )
  returning id into v_attempt_id;

  update public.quiz_sessions
     set answers = v_session_answers,
         score = v_score,
         total = v_total,
         submitted_at = now(),
         attempt_id = v_attempt_id
   where id = v_session.id;

  return jsonb_build_object(
    'attempt_id', v_attempt_id,
    'id', v_attempt_id,
    'session_id', v_session.id,
    'score', v_score,
    'total', v_total,
    'review', v_review,
    'answers', v_review
  );
end $$;

-- ---------------------------------------------------------------------------
-- 6) Admin RPCs: atomic 50-question import + publish gate
-- ---------------------------------------------------------------------------

-- Imports exactly 50 validated questions into a bank, atomically.
--   * p_replace = false: the bank must currently hold no questions.
--   * p_replace = true: existing bank questions are deleted and replaced.
-- Either way the bank is first set to 'draft' inside this transaction and
-- stays 'draft' afterwards, so a published bank is never left serving a
-- half-replaced set; publish with admin_set_subject_bank_status().
-- Each question object: {question, options[4], correct_index 0-3,
-- explanation, unit, difficulty easy|medium|hard,
-- source_title?, source_url?, effective_year?}.
create or replace function public.admin_import_quiz_questions(
  p_subject_bank_id uuid,
  p_questions jsonb,
  p_replace boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_bank public.quiz_subject_banks%rowtype;
  v_elem jsonb;
  v_idx int;
  v_question text;
  v_options jsonb;
  v_correct_text text;
  v_correct_index int;
  v_explanation text;
  v_unit text;
  v_difficulty text;
  v_normalized text;
  v_seen text[] := '{}'::text[];
  v_existing_count int;
  v_imported_count int;
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'Only an admin can import quiz questions.';
  end if;
  if p_subject_bank_id is null then
    raise exception 'Subject bank is required.';
  end if;
  if p_questions is null or jsonb_typeof(p_questions) <> 'array'
     or jsonb_array_length(p_questions) <> 50 then
    raise exception 'Exactly 50 questions are required; found %.',
      case when p_questions is not null and jsonb_typeof(p_questions) = 'array'
           then jsonb_array_length(p_questions) else 0 end;
  end if;

  select * into v_bank
    from public.quiz_subject_banks
   where id = p_subject_bank_id
   for update;
  if not found then
    raise exception 'Subject bank not found.';
  end if;

  select count(*) into v_existing_count
    from public.quiz_questions
   where subject_bank_id = v_bank.id;
  if v_existing_count > 0 and not coalesce(p_replace, false) then
    raise exception 'This subject bank already has % questions. Pass p_replace = true to replace them.', v_existing_count;
  end if;

  -- Validate the whole payload before touching any row.
  for v_elem, v_idx in
    select elem, ord
      from jsonb_array_elements(p_questions) with ordinality as t(elem, ord)
  loop
    if jsonb_typeof(v_elem) <> 'object' then
      raise exception 'Question % must be an object.', v_idx;
    end if;
    v_question := btrim(coalesce(v_elem ->> 'question', v_elem ->> 'question_text', ''));
    v_options := v_elem -> 'options';
    v_correct_text := coalesce(v_elem ->> 'correct_index',
                               v_elem ->> 'correct_option_index');
    if v_correct_text is null or v_correct_text !~ '^[0-3](\.0+)?$' then
      raise exception 'Question %: correct_index must be between 0 and 3.', v_idx;
    end if;
    v_correct_index := (v_correct_text::numeric)::int;
    v_explanation := btrim(coalesce(v_elem ->> 'explanation', ''));
    v_unit := btrim(coalesce(v_elem ->> 'unit', v_elem ->> 'unit_name',
                             v_elem ->> 'chapter', ''));
    v_difficulty := lower(btrim(coalesce(v_elem ->> 'difficulty', '')));
    if not public.quiz_bank_question_is_valid(
         v_question, v_options, v_correct_index,
         v_explanation, v_unit, v_difficulty) then
      raise exception 'Question % is invalid: it needs a non-empty question, exactly 4 distinct non-empty options, correct_index 0-3, an explanation, a syllabus unit and difficulty easy/medium/hard.', v_idx;
    end if;
    v_normalized := public.normalize_quiz_text(v_question);
    if v_normalized = any (v_seen) then
      raise exception 'Question % duplicates an earlier question in this import.', v_idx;
    end if;
    v_seen := array_append(v_seen, v_normalized);
  end loop;

  -- Unpublish first (same transaction): the published-bank guard then
  -- allows the delete/insert below, and students stop being served this
  -- bank until an admin publishes it again.
  update public.quiz_subject_banks
     set status = 'draft'
   where id = v_bank.id;

  if coalesce(p_replace, false) then
    delete from public.quiz_questions where subject_bank_id = v_bank.id;
  end if;

  insert into public.quiz_questions (
    subject, department, board, semester, question, options, correct_index,
    explanation, difficulty, published, status, is_sample, created_by,
    subject_bank_id, mapping_id, unit, source_title, source_url, effective_year
  )
  select v_bank.title,
         'DBATU',
         'DBATU',
         (select min(m.semester)
            from public.quiz_subject_mappings m
           where m.subject_bank_id = v_bank.id and m.status = 'official'),
         btrim(coalesce(elem ->> 'question', elem ->> 'question_text', '')),
         elem -> 'options',
         (coalesce(elem ->> 'correct_index',
                   elem ->> 'correct_option_index')::numeric)::int,
         btrim(coalesce(elem ->> 'explanation', '')),
         lower(btrim(coalesce(elem ->> 'difficulty', ''))),
         true,
         'published',
         false,
         auth.uid(),
         v_bank.id,
         null,
         btrim(coalesce(elem ->> 'unit', elem ->> 'unit_name',
                        elem ->> 'chapter', '')),
         coalesce(nullif(btrim(coalesce(elem ->> 'source_title', '')), ''),
                  v_bank.source_title),
         coalesce(nullif(btrim(coalesce(elem ->> 'source_url', '')), ''),
                  v_bank.source_url),
         coalesce(nullif(btrim(coalesce(elem ->> 'effective_year', '')), ''),
                  v_bank.effective_year)
    from jsonb_array_elements(p_questions) as elem;

  select count(*) into v_imported_count
    from public.quiz_questions
   where subject_bank_id = v_bank.id and status = 'published';

  return jsonb_build_object(
    'subject_bank_id', v_bank.id,
    'imported', 50,
    'replaced', coalesce(p_replace, false),
    'status', 'draft',
    'published_question_count', v_imported_count,
    'message', 'Imported 50 questions. The bank is draft; publish it with admin_set_subject_bank_status.'
  );
end $$;

-- Sets a bank status. Publishing is gated on exactly 50 published, valid
-- questions (the publish-gate trigger enforces the same rule for direct
-- admin updates).
create or replace function public.admin_set_subject_bank_status(
  p_subject_bank_id uuid,
  p_status text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_bank public.quiz_subject_banks%rowtype;
  v_status text := lower(btrim(coalesce(p_status, '')));
  v_published_valid_count int;
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'Only an admin can change a subject bank status.';
  end if;
  if p_subject_bank_id is null then
    raise exception 'Subject bank is required.';
  end if;
  if v_status not in ('draft', 'published', 'awaited', 'archived') then
    raise exception 'Status must be draft, published, awaited or archived.';
  end if;

  select * into v_bank
    from public.quiz_subject_banks
   where id = p_subject_bank_id
   for update;
  if not found then
    raise exception 'Subject bank not found.';
  end if;

  select count(*) into v_published_valid_count
    from public.quiz_questions q
   where q.subject_bank_id = v_bank.id
     and q.status = 'published'
     and public.quiz_bank_question_is_valid(
           q.question, q.options, q.correct_index, q.explanation, q.unit, q.difficulty);
  if v_status = 'published' and v_published_valid_count <> 50 then
    raise exception 'Subject bank cannot be published: it has % published valid questions, exactly 50 are required.', v_published_valid_count;
  end if;

  update public.quiz_subject_banks
     set status = v_status
   where id = v_bank.id
  returning * into v_bank;

  return jsonb_build_object(
    'subject_bank_id', v_bank.id,
    'id', v_bank.id,
    'canonical_key', v_bank.canonical_key,
    'title', v_bank.title,
    'status', v_bank.status,
    'published_question_count', v_published_valid_count
  );
end $$;


create or replace function public.admin_quiz_bank_stats()
returns table (subject_bank_id uuid, total_count bigint, published_count bigint, draft_count bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'Admin only';
  end if;
  return query
    select b.id,
           count(q.id)::bigint,
           count(q.id) filter (where q.status = 'published')::bigint,
           count(q.id) filter (where q.status = 'draft')::bigint
      from public.quiz_subject_banks b
      left join public.quiz_questions q on q.subject_bank_id = b.id
     group by b.id;
end $$;

revoke all on function public.admin_quiz_bank_stats() from public, anon;
revoke all on function public.start_dbatu_quiz(uuid, uuid[]) from public, anon;
revoke all on function public.submit_dbatu_quiz(uuid, jsonb, int) from public, anon;
revoke all on function public.admin_import_quiz_questions(uuid, jsonb, boolean) from public, anon;
revoke all on function public.admin_set_subject_bank_status(uuid, text) from public, anon;
grant execute on function public.admin_quiz_bank_stats() to authenticated;
grant execute on function public.start_dbatu_quiz(uuid, uuid[]) to authenticated;
grant execute on function public.submit_dbatu_quiz(uuid, jsonb, int) to authenticated;
grant execute on function public.admin_import_quiz_questions(uuid, jsonb, boolean) to authenticated;
grant execute on function public.admin_set_subject_bank_status(uuid, text) to authenticated;

comment on table public.quiz_programmes is
  'DBATU programmes for the official-syllabus quiz; students read published/awaited only.';
comment on table public.quiz_subject_banks is
  'Deduplicated DBATU subject question banks; publishable only with exactly 50 published valid MCQs.';
comment on table public.quiz_subject_mappings is
  'Programme year/semester -> subject bank mapping, transcribed from official DBATU course structures.';
comment on table public.quiz_sessions is
  'Server-created quiz sessions (20 drawn question ids); graded once by submit_dbatu_quiz.';
comment on function public.admin_quiz_bank_stats() is
  'Admin-only per-bank question counts without loading every question into the browser.';
comment on function public.start_dbatu_quiz(uuid, uuid[]) is
  'Starts a 20-question DBATU quiz session for an official mapping; response never contains correct answers.';
comment on function public.submit_dbatu_quiz(uuid, jsonb, int) is
  'Grades a quiz session server-side exactly once, inserts the attempt and returns score + review.';
comment on function public.admin_import_quiz_questions(uuid, jsonb, boolean) is
  'Admin-only atomic import of exactly 50 validated MCQs; leaves the bank in draft.';
comment on function public.admin_set_subject_bank_status(uuid, text) is
  'Admin-only bank status change; publishing requires exactly 50 published valid questions.';

notify pgrst, 'reload schema';

-- Verification after running (read-only):
-- select to_regclass('public.quiz_programmes'), to_regclass('public.quiz_subject_banks'),
--        to_regclass('public.quiz_subject_mappings'), to_regclass('public.quiz_sessions');
-- select to_regprocedure('public.start_dbatu_quiz(uuid,uuid[])'),
--        to_regprocedure('public.submit_dbatu_quiz(uuid,jsonb,integer)'),
--        to_regprocedure('public.admin_import_quiz_questions(uuid,jsonb,boolean)'),
--        to_regprocedure('public.admin_set_subject_bank_status(uuid,text)');
-- select policyname, cmd from pg_policies
--  where schemaname = 'public'
--    and tablename in ('quiz_questions', 'quiz_attempts', 'quiz_sessions')
--  order by tablename, policyname;
-- Expected: four tables, four RPCs; quiz_questions has only the admin policy,
-- quiz_attempts has own-read + admin-delete, quiz_sessions own-read only.
