-- 0020_quiz_sessions_created_at.sql
-- Repair/compatibility for DBATU quiz sessions.
--
-- quiz_sessions originally used started_at only, while some admin queries
-- ordered by created_at. The frontend now orders sessions by started_at;
-- this migration also adds created_at for compatibility with older/newer
-- admin builds and backfills it from started_at.
--
-- It also renames the original quiz_sessions check constraints to the v2
-- names used by the corrected 0018 migration, avoiding duplicate-name
-- failures when 0018 is re-run after a partial first attempt. Safe to
-- re-run; no rows are deleted.

alter table public.quiz_sessions
  add column if not exists created_at timestamptz;

update public.quiz_sessions
   set created_at = coalesce(started_at, now())
 where created_at is null;

alter table public.quiz_sessions
  alter column created_at set default now(),
  alter column created_at set not null;

create index if not exists quiz_sessions_created_idx
  on public.quiz_sessions (created_at desc);

do $$
declare
  pair record;
begin
  for pair in
    select *
      from (values
        ('quiz_sessions_question_count_check', 'quiz_sessions_question_count_chk_v2'),
        ('quiz_sessions_score_check', 'quiz_sessions_score_total_chk_v2'),
        ('quiz_sessions_answers_check', 'quiz_sessions_answers_type_chk_v2'),
        ('quiz_sessions_expiry_check', 'quiz_sessions_expiry_after_start_chk_v2')
      ) as v(old_name, new_name)
  loop
    if exists (
      select 1
        from pg_constraint
       where conrelid = 'public.quiz_sessions'::regclass
         and conname = pair.old_name
    ) and not exists (
      select 1
        from pg_constraint
       where conrelid = 'public.quiz_sessions'::regclass
         and conname = pair.new_name
    ) then
      execute format(
        'alter table public.quiz_sessions rename constraint %I to %I',
        pair.old_name,
        pair.new_name
      );
    end if;
  end loop;
end $$;

comment on column public.quiz_sessions.created_at is
  'Compatibility timestamp mirroring started_at for admin ordering/reporting.';

notify pgrst, 'reload schema';
