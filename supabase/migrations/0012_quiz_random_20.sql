-- StudyHub: 20 random MCQs per quiz attempt/requiz.
-- Run AFTER 0010 + 0011 in Supabase SQL Editor. Safe to re-run.
--
-- No huge question seed is added here. The frontend expands every catalogue
-- subject to a 40-question local sample bank (src/lib/quizBank.js), merges
-- real admin-added rows from public.quiz_questions, draws 20 random
-- questions with shuffled options, and avoids the previous set when the
-- pool allows it. This migration only records attempt metadata so the
-- previous set can also be avoided after local storage is cleared.

alter table public.quiz_attempts
  add column if not exists question_ids text[] not null default '{}'::text[],
  add column if not exists is_random boolean not null default true;

-- Backfill question_ids from the answers JSON for older attempts.
update public.quiz_attempts a
set question_ids = coalesce((
  select array_agg(elem->>'question_id')
  from jsonb_array_elements(a.answers) as elem
  where nullif(elem->>'question_id', '') is not null
), '{}'::text[])
where coalesce(array_length(a.question_ids, 1), 0) = 0
  and jsonb_typeof(a.answers) = 'array';

create index if not exists quiz_attempts_user_mode_subject_idx
  on public.quiz_attempts(user_id, mode, subject, created_at desc);

comment on column public.quiz_attempts.question_ids is
  'Question IDs shown in this random 20-MCQ attempt; used to avoid repeats on requiz.';
comment on column public.quiz_attempts.is_random is
  'True when questions and options were shuffled for this attempt.';

notify pgrst, 'reload schema';
