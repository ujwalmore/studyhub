-- StudyHub: admin/database audit fixes.
-- Run AFTER 0001-0016 in Supabase SQL Editor. Safe to re-run.
-- Only the exact TEST AUDIT DELETE rows named at the end are deleted.
-- New check constraints are NOT VALID where old rows
-- could violate them: they protect new/updated rows without failing this
-- migration or destroying existing data.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1) Defensive columns used by the current frontend/admin dashboard.
-- ---------------------------------------------------------------------------
alter table if exists public.profiles
  add column if not exists full_name text,
  add column if not exists phone text,
  add column if not exists course text,
  add column if not exists university text,
  add column if not exists avatar_url text,
  add column if not exists referral_code text,
  add column if not exists referred_by_code text,
  add column if not exists referred_by uuid references auth.users(id) on delete set null,
  add column if not exists suspended boolean not null default false;

alter table if exists public.messages
  add column if not exists name text,
  add column if not exists email text,
  add column if not exists is_read boolean not null default false,
  add column if not exists replied_at timestamptz,
  add column if not exists updated_at timestamptz not null default now();

alter table if exists public.notifications
  add column if not exists title text,
  add column if not exists body text,
  add column if not exists link text,
  add column if not exists recipient_id uuid references auth.users(id) on delete cascade,
  add column if not exists created_by uuid references auth.users(id) on delete set null,
  add column if not exists created_at timestamptz not null default now();

alter table if exists public.quiz_questions
  add column if not exists department text default 'All',
  add column if not exists is_sample boolean not null default false,
  add column if not exists updated_at timestamptz not null default now();
alter table if exists public.quiz_attempts
  add column if not exists department text,
  add column if not exists semester int,
  add column if not exists question_ids text[] not null default '{}'::text[],
  add column if not exists is_random boolean not null default true;

alter table if exists public.doubts
  add column if not exists author_name text default '',
  add column if not exists pinned boolean not null default false,
  add column if not exists hidden boolean not null default false,
  add column if not exists reports_count int not null default 0,
  add column if not exists updated_at timestamptz not null default now();
alter table if exists public.doubt_answers
  add column if not exists author_name text default '',
  add column if not exists is_admin_answer boolean not null default false,
  add column if not exists hidden boolean not null default false;

-- Helpful indexes (only where the table exists).
do $$
declare stmt text;
begin
  foreach stmt in array array[
    'create index if not exists profiles_role_created_idx on public.profiles(role, created_at desc)',
    'create index if not exists manual_payments_status_created_idx on public.manual_payments(status, created_at desc)',
    'create index if not exists orders_status_created_idx on public.orders(status, created_at desc)',
    'create index if not exists messages_unread_created_idx on public.messages(is_read, created_at desc)',
    'create index if not exists notifications_recipient_created_idx on public.notifications(recipient_id, created_at desc)',
    'create index if not exists quiz_questions_admin_idx on public.quiz_questions(department, semester, subject, published)',
    'create index if not exists doubts_admin_idx on public.doubts(hidden, pinned desc, reports_count desc, created_at desc)',
    'create index if not exists resources_section_published_idx on public.resources(section, published, synced_at desc)',
    'create index if not exists sync_runs_started_idx on public.sync_runs(started_at desc)'
  ] loop
    begin execute stmt; exception when undefined_table then null; end;
  end loop;
end $$;

-- Future-row validation without rejecting legacy rows during migration.
do $$
declare r record;
begin
  for r in select * from (values
    ('products','products_semester_range_check','semester is null or semester between 1 and 8'),
    ('products','products_original_price_check','original_price is null or original_price >= 0'),
    ('products','products_rating_check','rating is null or rating between 0 and 5'),
    ('products','products_sales_check','sales is null or sales >= 0'),
    ('bundles','bundles_semester_range_check','semester is null or semester between 1 and 8'),
    ('bundles','bundles_original_price_check','original_price is null or original_price >= 0'),
    ('quiz_questions','quiz_questions_correct_index_check','correct_index >= 0 and correct_index < jsonb_array_length(options)'),
    ('notifications','notifications_title_length_check','char_length(btrim(coalesce(title,''''))) between 1 and 160'),
    ('notifications','notifications_body_length_check','char_length(btrim(coalesce(body,''''))) between 1 and 2000'),
    ('notifications','notifications_link_check','link is null or (char_length(link) <= 1000 and link ~* ''^(https://|/)'')'),
    ('messages','messages_body_length_check','char_length(btrim(body)) between 1 and 2000'),
    ('messages','messages_name_length_check','name is null or char_length(name) <= 120'),
    ('messages','messages_email_length_check','email is null or char_length(email) <= 254')
  ) as v(table_name, constraint_name, expression)
  loop
    if to_regclass('public.' || r.table_name) is not null
       and not exists (select 1 from pg_constraint where conname = r.constraint_name) then
      execute format('alter table public.%I add constraint %I check (%s) not valid',
                     r.table_name, r.constraint_name, r.expression);
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 2) RLS + grants repair for every admin/student table.
--    Grants are intentionally broad only where RLS restricts the rows.
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'profiles','products','bundles','bundle_products','coupons','orders',
    'order_items','purchases','manual_payments','resources','sync_runs',
    'messages','notifications','notification_reads','quiz_questions',
    'quiz_subjects','quiz_attempts','doubts','doubt_answers','doubt_reports',
    'daily_activity','presence_heartbeats'
  ] loop
    if to_regclass('public.' || t) is not null then
      execute format('alter table public.%I enable row level security', t);
      execute format('revoke all on public.%I from anon', t);
    end if;
  end loop;
end $$;

-- Catalogue/resources/quiz/doubts: authenticated CRUD grants, RLS decides.
do $$
declare t text;
begin
  foreach t in array array[
    'products','bundles','bundle_products','coupons','resources','sync_runs',
    'quiz_questions','quiz_subjects','doubts','doubt_answers'
  ] loop
    if to_regclass('public.' || t) is not null then
      execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    end if;
  end loop;
end $$;

-- Private records: client read-only; writes stay in RPCs/service role.
do $$
declare t text;
begin
  foreach t in array array['orders','order_items','purchases','manual_payments','daily_activity'] loop
    if to_regclass('public.' || t) is not null then
      execute format('revoke insert, update, delete on public.%I from authenticated', t);
      execute format('grant select on public.%I to authenticated', t);
    end if;
  end loop;
  if to_regclass('public.quiz_attempts') is not null then
    revoke update on public.quiz_attempts from authenticated;
    grant select, insert, delete on public.quiz_attempts to authenticated;
  end if;
  if to_regclass('public.doubt_reports') is not null then
    revoke update, delete on public.doubt_reports from authenticated;
    grant select, insert on public.doubt_reports to authenticated;
  end if;
  if to_regclass('public.notification_reads') is not null then
    revoke delete on public.notification_reads from authenticated;
    grant select, insert, update on public.notification_reads to authenticated;
  end if;
  if to_regclass('public.notifications') is not null then
    grant select on public.notifications to anon, authenticated;
    grant insert, update, delete on public.notifications to authenticated;
  end if;
  if to_regclass('public.messages') is not null then
    grant insert on public.messages to anon, authenticated;
    grant select, update, delete on public.messages to authenticated;
  end if;
  if to_regclass('public.presence_heartbeats') is not null then
    revoke all on public.presence_heartbeats from anon, authenticated;
  end if;
  if to_regclass('public.profiles') is not null then
    revoke insert, update, delete on public.profiles from authenticated;
    grant select on public.profiles to authenticated;
    grant update (full_name, phone, course, university, avatar_url, referred_by_code)
      on public.profiles to authenticated;
  end if;
end $$;

-- Re-assert policies. Each block is skipped if an optional table is absent.
do $$
begin
  if to_regclass('public.products') is not null then
    drop policy if exists "published products read" on public.products;
    create policy "published products read" on public.products for select to authenticated using (published or public.is_admin());
    drop policy if exists "admin products" on public.products;
    create policy "admin products" on public.products for all to authenticated using (public.is_admin()) with check (public.is_admin());
  end if;
  if to_regclass('public.bundles') is not null then
    drop policy if exists "published bundles read" on public.bundles;
    create policy "published bundles read" on public.bundles for select to authenticated using (published or public.is_admin());
    drop policy if exists "admin bundles" on public.bundles;
    create policy "admin bundles" on public.bundles for all to authenticated using (public.is_admin()) with check (public.is_admin());
  end if;
  if to_regclass('public.bundle_products') is not null then
    drop policy if exists "bundle products read" on public.bundle_products;
    create policy "bundle products read" on public.bundle_products for select to authenticated using (true);
    drop policy if exists "admin bundle products" on public.bundle_products;
    create policy "admin bundle products" on public.bundle_products for all to authenticated using (public.is_admin()) with check (public.is_admin());
  end if;
  if to_regclass('public.coupons') is not null then
    drop policy if exists "active coupons read" on public.coupons;
    create policy "active coupons read" on public.coupons for select to authenticated using (active or public.is_admin());
    drop policy if exists "admin coupons" on public.coupons;
    create policy "admin coupons" on public.coupons for all to authenticated using (public.is_admin()) with check (public.is_admin());
  end if;
  if to_regclass('public.resources') is not null then
    drop policy if exists "published resources read" on public.resources;
    create policy "published resources read" on public.resources for select to authenticated using (published or public.is_admin());
    drop policy if exists "admin resources" on public.resources;
    create policy "admin resources" on public.resources for all to authenticated using (public.is_admin()) with check (public.is_admin());
  end if;
  if to_regclass('public.sync_runs') is not null then
    drop policy if exists "admin sync runs" on public.sync_runs;
    create policy "admin sync runs" on public.sync_runs for all to authenticated using (public.is_admin()) with check (public.is_admin());
  end if;
  if to_regclass('public.orders') is not null then
    drop policy if exists "own orders read" on public.orders;
    create policy "own orders read" on public.orders for select to authenticated using (user_id = auth.uid() or public.is_admin());
  end if;
  if to_regclass('public.order_items') is not null then
    drop policy if exists "own order items read" on public.order_items;
    create policy "own order items read" on public.order_items for select to authenticated
      using (exists (select 1 from public.orders o where o.id = order_id and (o.user_id = auth.uid() or public.is_admin())));
  end if;
  if to_regclass('public.purchases') is not null then
    drop policy if exists "own purchases read" on public.purchases;
    create policy "own purchases read" on public.purchases for select to authenticated using (user_id = auth.uid() or public.is_admin());
  end if;
  if to_regclass('public.manual_payments') is not null then
    drop policy if exists "own manual payments read" on public.manual_payments;
    create policy "own manual payments read" on public.manual_payments for select to authenticated using (user_id = auth.uid() or public.is_admin());
    drop policy if exists "admin manual payments" on public.manual_payments;
    create policy "admin manual payments" on public.manual_payments for all to authenticated using (public.is_admin()) with check (public.is_admin());
  end if;
  if to_regclass('public.messages') is not null then
    drop policy if exists "anyone can message" on public.messages;
    create policy "anyone can message" on public.messages for insert to anon, authenticated with check (true);
    drop policy if exists "admin messages" on public.messages;
    create policy "admin messages" on public.messages for select to authenticated using (public.is_admin());
    drop policy if exists "admin messages update" on public.messages;
    create policy "admin messages update" on public.messages for update to authenticated using (public.is_admin()) with check (public.is_admin());
    drop policy if exists "admin messages delete" on public.messages;
    create policy "admin messages delete" on public.messages for delete to authenticated using (public.is_admin());
  end if;
  if to_regclass('public.notifications') is not null then
    drop policy if exists "read announcements and own notifications" on public.notifications;
    create policy "read announcements and own notifications" on public.notifications for select to anon, authenticated
      using (recipient_id is null or recipient_id = auth.uid() or public.is_admin());
    drop policy if exists "admin reads all notifications" on public.notifications;
    create policy "admin reads all notifications" on public.notifications for select to authenticated using (public.is_admin());
    drop policy if exists "admin sends notifications" on public.notifications;
    create policy "admin sends notifications" on public.notifications for insert to authenticated
      with check (public.is_admin() and (created_by is null or created_by = auth.uid()));
    drop policy if exists "admin updates notifications" on public.notifications;
    create policy "admin updates notifications" on public.notifications for update to authenticated
      using (public.is_admin()) with check (public.is_admin());
    drop policy if exists "admin deletes notifications" on public.notifications;
    create policy "admin deletes notifications" on public.notifications for delete to authenticated using (public.is_admin());
  end if;
  if to_regclass('public.notification_reads') is not null then
    drop policy if exists "own notification reads" on public.notification_reads;
    create policy "own notification reads" on public.notification_reads for select to authenticated using (user_id = auth.uid() or public.is_admin());
    drop policy if exists "mark own notifications read" on public.notification_reads;
    create policy "mark own notifications read" on public.notification_reads for insert to authenticated with check (user_id = auth.uid());
    drop policy if exists "update own notification reads" on public.notification_reads;
    create policy "update own notification reads" on public.notification_reads for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
  end if;
  if to_regclass('public.quiz_questions') is not null then
    drop policy if exists "students read published quiz" on public.quiz_questions;
    create policy "students read published quiz" on public.quiz_questions for select to authenticated using (published or public.is_admin());
    drop policy if exists "admin manages quiz" on public.quiz_questions;
    create policy "admin manages quiz" on public.quiz_questions for all to authenticated using (public.is_admin()) with check (public.is_admin());
  end if;
  if to_regclass('public.quiz_subjects') is not null then
    drop policy if exists "students read quiz catalogue" on public.quiz_subjects;
    create policy "students read quiz catalogue" on public.quiz_subjects for select to authenticated using (true);
    drop policy if exists "admin manages quiz catalogue" on public.quiz_subjects;
    create policy "admin manages quiz catalogue" on public.quiz_subjects for all to authenticated using (public.is_admin()) with check (public.is_admin());
  end if;
  if to_regclass('public.quiz_attempts') is not null then
    drop policy if exists "own quiz attempts read" on public.quiz_attempts;
    create policy "own quiz attempts read" on public.quiz_attempts for select to authenticated using (user_id = auth.uid() or public.is_admin());
    drop policy if exists "own quiz attempts insert" on public.quiz_attempts;
    create policy "own quiz attempts insert" on public.quiz_attempts for insert to authenticated with check (user_id = auth.uid());
    drop policy if exists "admin quiz attempts" on public.quiz_attempts;
    create policy "admin quiz attempts" on public.quiz_attempts for delete to authenticated using (public.is_admin());
  end if;
  if to_regclass('public.doubts') is not null then
    drop policy if exists "students read visible doubts" on public.doubts;
    create policy "students read visible doubts" on public.doubts for select to authenticated using ((not hidden) or user_id = auth.uid() or public.is_admin());
    drop policy if exists "students ask doubts" on public.doubts;
    create policy "students ask doubts" on public.doubts for insert to authenticated with check (user_id = auth.uid());
    drop policy if exists "own or admin update doubts" on public.doubts;
    create policy "own or admin update doubts" on public.doubts for update to authenticated
      using (user_id = auth.uid() or public.is_admin()) with check (user_id = auth.uid() or public.is_admin());
    drop policy if exists "own or admin delete doubts" on public.doubts;
    create policy "own or admin delete doubts" on public.doubts for delete to authenticated using (user_id = auth.uid() or public.is_admin());
  end if;
  if to_regclass('public.doubt_answers') is not null then
    drop policy if exists "students read visible answers" on public.doubt_answers;
    create policy "students read visible answers" on public.doubt_answers for select to authenticated using ((not hidden) or user_id = auth.uid() or public.is_admin());
    drop policy if exists "students answer doubts" on public.doubt_answers;
    create policy "students answer doubts" on public.doubt_answers for insert to authenticated
      with check (user_id = auth.uid() and is_admin_answer = public.is_admin());
    drop policy if exists "own or admin delete answers" on public.doubt_answers;
    create policy "own or admin delete answers" on public.doubt_answers for delete to authenticated using (user_id = auth.uid() or public.is_admin());
    drop policy if exists "admin hides answers" on public.doubt_answers;
    create policy "admin hides answers" on public.doubt_answers for update to authenticated using (public.is_admin()) with check (public.is_admin());
  end if;
  if to_regclass('public.doubt_reports') is not null then
    drop policy if exists "students report doubts" on public.doubt_reports;
    create policy "students report doubts" on public.doubt_reports for insert to authenticated with check (user_id = auth.uid());
    drop policy if exists "admin reads reports" on public.doubt_reports;
    create policy "admin reads reports" on public.doubt_reports for select to authenticated using (public.is_admin() or user_id = auth.uid());
  end if;
  if to_regclass('public.daily_activity') is not null then
    drop policy if exists "own daily activity read" on public.daily_activity;
    create policy "own daily activity read" on public.daily_activity for select to authenticated using (user_id = auth.uid() or public.is_admin());
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 3) Storage buckets: limits, MIME types and admin/owner policies.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('covers','covers',true,5242880,array['image/jpeg','image/png','image/webp','image/gif']),
  ('product-files','product-files',false,52428800,array[
    'application/pdf','application/zip','application/x-zip-compressed',
    'application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-powerpoint','application/vnd.openxmlformats-officedocument.presentationml.presentation']),
  ('payment-proofs','payment-proofs',false,5242880,array[
    'image/jpeg','image/png','image/webp','image/gif','image/heic','image/heif'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "covers public read" on storage.objects;
create policy "covers public read" on storage.objects for select using (bucket_id = 'covers');
drop policy if exists "admin covers write" on storage.objects;
create policy "admin covers write" on storage.objects for all to authenticated
  using (bucket_id = 'covers' and public.is_admin())
  with check (bucket_id = 'covers' and public.is_admin());
drop policy if exists "admin product files" on storage.objects;
create policy "admin product files" on storage.objects for all to authenticated
  using (bucket_id = 'product-files' and public.is_admin())
  with check (bucket_id = 'product-files' and public.is_admin());
drop policy if exists "student upload own payment proof" on storage.objects;
create policy "student upload own payment proof" on storage.objects for insert to authenticated
  with check (bucket_id = 'payment-proofs' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "student read own payment proof" on storage.objects;
create policy "student read own payment proof" on storage.objects for select to authenticated
  using (bucket_id = 'payment-proofs' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));
drop policy if exists "admin payment proofs" on storage.objects;
create policy "admin payment proofs" on storage.objects for all to authenticated
  using (bucket_id = 'payment-proofs' and public.is_admin())
  with check (bucket_id = 'payment-proofs' and public.is_admin());

-- ---------------------------------------------------------------------------
-- 4) Guard triggers: students cannot forge admin doubt/answer/message fields.
-- ---------------------------------------------------------------------------
create or replace function public.guard_doubt_fields()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null then
    if tg_op = 'INSERT' then
      new.user_id := auth.uid();
      if not public.is_admin() then
        new.pinned := false; new.hidden := false; new.reports_count := 0; new.status := 'open';
      end if;
      select coalesce(nullif(btrim(full_name), ''), split_part(email, '@', 1))
        into new.author_name from public.profiles where id = auth.uid();
    elsif tg_op = 'UPDATE' then
      if new.user_id is distinct from old.user_id or new.created_at is distinct from old.created_at then
        raise exception 'Protected doubt fields cannot be changed.';
      end if;
      if not public.is_admin() then
        if new.pinned is distinct from old.pinned
           or new.hidden is distinct from old.hidden
           or new.author_name is distinct from old.author_name then
          raise exception 'Only an admin can pin, hide or rename a doubt author.';
        end if;
        if new.reports_count is distinct from old.reports_count
           and coalesce(current_setting('studyhub.report_rpc', true), '') <> '1' then
          raise exception 'Report count is managed by StudyHub.';
        end if;
      end if;
      new.updated_at := now();
    end if;
  end if;
  return new;
end $$;

create or replace function public.guard_doubt_answer_fields()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null then
    if tg_op = 'INSERT' then
      new.user_id := auth.uid();
      new.is_admin_answer := public.is_admin();
      if not public.is_admin() then new.hidden := false; end if;
      select coalesce(nullif(btrim(full_name), ''), split_part(email, '@', 1))
        into new.author_name from public.profiles where id = auth.uid();
    elsif tg_op = 'UPDATE' then
      if new.id is distinct from old.id
         or new.doubt_id is distinct from old.doubt_id
         or new.user_id is distinct from old.user_id
         or new.author_name is distinct from old.author_name
         or new.body is distinct from old.body
         or new.is_admin_answer is distinct from old.is_admin_answer
         or new.created_at is distinct from old.created_at then
        raise exception 'Only answer visibility can be changed.';
      end if;
    end if;
  end if;
  return new;
end $$;

create or replace function public.guard_message_fields()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.body := btrim(coalesce(new.body, ''));
  new.name := nullif(btrim(coalesce(new.name, '')), '');
  new.email := nullif(lower(btrim(coalesce(new.email, ''))), '');
  if char_length(new.body) not between 1 and 2000 then
    raise exception 'Message must be between 1 and 2000 characters.';
  end if;
  if new.email is not null and new.email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Enter a valid email address.';
  end if;
  if tg_op = 'INSERT' and auth.uid() is not null then
    -- Logged-in feedback always carries the real account identity.
    select coalesce(nullif(btrim(full_name), ''), split_part(email, '@', 1)), email
      into new.name, new.email from public.profiles where id = auth.uid();
    if new.email is null then
      select split_part(email, '@', 1), email into new.name, new.email
        from auth.users where id = auth.uid();
    end if;
    new.is_read := false; new.replied_at := null;
  end if;
  if tg_op = 'UPDATE' then new.updated_at := now(); end if;
  return new;
end $$;

create or replace function public.guard_quiz_question_fields()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if jsonb_typeof(new.options) <> 'array' or jsonb_array_length(new.options) < 2 then
    raise exception 'Quiz question needs at least 2 options.';
  end if;
  if new.correct_index < 0 or new.correct_index >= jsonb_array_length(new.options) then
    raise exception 'Correct option is outside the options list.';
  end if;
  new.updated_at := now();
  return new;
end $$;

do $$
begin
  if to_regclass('public.doubts') is not null then
    drop trigger if exists guard_doubt_fields on public.doubts;
    create trigger guard_doubt_fields before insert or update on public.doubts
      for each row execute function public.guard_doubt_fields();
  end if;
  if to_regclass('public.doubt_answers') is not null then
    drop trigger if exists guard_doubt_answer_fields on public.doubt_answers;
    create trigger guard_doubt_answer_fields before insert or update on public.doubt_answers
      for each row execute function public.guard_doubt_answer_fields();
  end if;
  if to_regclass('public.messages') is not null then
    drop trigger if exists guard_message_fields on public.messages;
    create trigger guard_message_fields before insert or update on public.messages
      for each row execute function public.guard_message_fields();
  end if;
  if to_regclass('public.quiz_questions') is not null then
    drop trigger if exists guard_quiz_question_fields on public.quiz_questions;
    create trigger guard_quiz_question_fields before insert or update on public.quiz_questions
      for each row execute function public.guard_quiz_question_fields();
  end if;
end $$;

-- Report RPC marks its own counter update so the guard can allow it.
create or replace function public.report_doubt(p_doubt_id uuid, p_reason text default '')
returns int language plpgsql security definer set search_path = public as $$
declare v_count int;
begin
  if auth.uid() is null then raise exception 'Login required'; end if;
  if not exists (select 1 from public.doubts where id = p_doubt_id and (not hidden or user_id = auth.uid() or public.is_admin())) then
    raise exception 'Doubt not found';
  end if;
  insert into public.doubt_reports (doubt_id, user_id, reason)
  values (p_doubt_id, auth.uid(), left(coalesce(p_reason, ''), 500))
  on conflict (doubt_id, user_id) do nothing;
  perform set_config('studyhub.report_rpc', '1', true);
  update public.doubts
     set reports_count = (select count(*) from public.doubt_reports where doubt_id = p_doubt_id),
         updated_at = now()
   where id = p_doubt_id
   returning reports_count into v_count;
  perform set_config('studyhub.report_rpc', '', true);
  return coalesce(v_count, 0);
end $$;

-- ---------------------------------------------------------------------------
-- 5) Atomic admin RPCs + required-phone completion.
-- ---------------------------------------------------------------------------
create or replace function public.complete_required_profile(p_full_name text, p_phone text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_name text := regexp_replace(btrim(coalesce(p_full_name, '')), '\s+', ' ', 'g');
  v_phone text := public.normalize_indian_phone(p_phone);
  v_profile public.profiles%rowtype;
begin
  if v_uid is null then raise exception 'Please log in first'; end if;
  if char_length(v_name) < 2 then raise exception 'Please enter your full name.'; end if;
  if v_phone is null then raise exception 'Please enter a valid 10-digit Indian mobile number. Phone number is required.'; end if;
  select email into v_email from auth.users where id = v_uid;
  if v_email is null then raise exception 'Account not found'; end if;

  insert into public.profiles (id, email, role, full_name, phone, referral_code)
  values (
    v_uid, v_email,
    case when lower(v_email) = 'studyhubowner@gmail.com' then 'admin' else 'student' end,
    v_name, v_phone,
    public.make_referral_code(substr(v_name, 1, 10), v_uid)
  )
  on conflict (id) do update
    set full_name = excluded.full_name,
        phone = excluded.phone,
        referral_code = coalesce(public.profiles.referral_code, excluded.referral_code)
  returning * into v_profile;
  return to_jsonb(v_profile);
end $$;

create or replace function public.admin_save_bundle(
  p_bundle jsonb,
  p_product_ids text[] default '{}'::text[],
  p_is_new boolean default false
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_id text := btrim(coalesce(p_bundle->>'id', ''));
  v_title text := regexp_replace(btrim(coalesce(p_bundle->>'title', '')), '\s+', ' ', 'g');
  v_price int := nullif(p_bundle->>'price', '')::int;
  v_original int := nullif(p_bundle->>'original_price', '')::int;
  v_semester int := nullif(p_bundle->>'semester', '')::int;
  v_published boolean := coalesce((p_bundle->>'published')::boolean, false);
  v_product_ids text[] := coalesce(p_product_ids, '{}'::text[]);
  v_missing int;
begin
  if not public.is_admin() then raise exception 'Only an admin can save bundles'; end if;
  if v_id = '' or v_title = '' or v_price is null or v_price < 0 then
    raise exception 'Bundle ID, title and a valid price are required.';
  end if;
  if v_semester is not null and v_semester not between 1 and 8 then raise exception 'Semester must be between 1 and 8.'; end if;
  if v_original is not null and v_original < 0 then raise exception 'Original price must be 0 or more.'; end if;
  select coalesce(array_agg(distinct x), '{}'::text[]) into v_product_ids from unnest(v_product_ids) x where btrim(x) <> '';
  if v_published and coalesce(array_length(v_product_ids, 1), 0) = 0 then
    raise exception 'A published bundle must include at least one product.';
  end if;
  select count(*) into v_missing from unnest(v_product_ids) x
   where not exists (select 1 from public.products p where p.id = x);
  if v_missing > 0 then raise exception 'One or more selected products no longer exist. Refresh and try again.'; end if;

  if p_is_new then
    insert into public.bundles (id, title, semester, price, original_price, emoji, gradient, published)
    values (v_id, v_title, v_semester, v_price, v_original,
            coalesce(nullif(p_bundle->>'emoji', ''), '🎒'),
            coalesce(nullif(p_bundle->>'gradient', ''), 'from-pink-400 via-violet-500 to-blue-500'),
            v_published);
  else
    update public.bundles
       set title = v_title, semester = v_semester, price = v_price,
           original_price = v_original,
           emoji = coalesce(nullif(p_bundle->>'emoji', ''), '🎒'),
           gradient = coalesce(nullif(p_bundle->>'gradient', ''), 'from-pink-400 via-violet-500 to-blue-500'),
           published = v_published
     where id = v_id;
    if not found then raise exception 'Bundle not found. Refresh and try again.'; end if;
  end if;

  delete from public.bundle_products where bundle_id = v_id;
  insert into public.bundle_products (bundle_id, product_id)
  select v_id, x from unnest(v_product_ids) x
  on conflict do nothing;
  return jsonb_build_object('ok', true, 'id', v_id, 'productCount', coalesce(array_length(v_product_ids, 1), 0));
end $$;

create or replace function public.admin_send_notification(
  p_title text,
  p_body text,
  p_link text default null,
  p_recipient_id uuid default null
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_row public.notifications%rowtype;
begin
  if not public.is_admin() then raise exception 'Only an admin can send notifications'; end if;
  if char_length(btrim(coalesce(p_title, ''))) not between 1 and 160 then raise exception 'Notification title must be 1-160 characters.'; end if;
  if char_length(btrim(coalesce(p_body, ''))) not between 1 and 2000 then raise exception 'Notification message must be 1-2000 characters.'; end if;
  if nullif(btrim(coalesce(p_link, '')), '') is not null
     and (char_length(btrim(p_link)) > 1000 or btrim(p_link) !~* '^(https://|/)') then
    raise exception 'Notification link must start with https:// or /';
  end if;
  if p_recipient_id is not null and not exists (select 1 from public.profiles where id = p_recipient_id) then
    raise exception 'Selected student account was not found. Refresh and try again.';
  end if;
  insert into public.notifications (title, body, link, recipient_id, created_by)
  values (btrim(p_title), btrim(p_body), nullif(btrim(coalesce(p_link, '')), ''), p_recipient_id, auth.uid())
  returning * into v_row;
  return to_jsonb(v_row);
end $$;

-- Exact overview, including co-admin count.
create or replace function public.admin_dashboard_stats()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_manual_revenue numeric := 0;
  v_other_paid_revenue numeric := 0;
  v_resources jsonb := '{}'::jsonb;
begin
  if not public.is_admin() then raise exception 'Only an admin can view dashboard statistics'; end if;
  select coalesce(sum(amount), 0) into v_manual_revenue from public.manual_payments where status = 'approved';
  select coalesce(sum(o.amount_paise), 0) / 100.0 into v_other_paid_revenue
    from public.orders o
   where o.status = 'paid'
     and not exists (select 1 from public.manual_payments mp where mp.order_id = o.id and mp.status = 'approved');
  select coalesce(jsonb_object_agg(section, total), '{}'::jsonb) into v_resources
    from (select section, count(*)::bigint as total from public.resources group by section) counts;
  return jsonb_build_object(
    'revenueApproved', v_manual_revenue + v_other_paid_revenue,
    'manualRevenueApproved', v_manual_revenue,
    'otherPaidRevenue', v_other_paid_revenue,
    'pendingPayments', (select count(*) from public.manual_payments where status = 'pending'),
    'approvedPayments', (select count(*) from public.manual_payments where status = 'approved'),
    'rejectedPayments', (select count(*) from public.manual_payments where status = 'rejected'),
    'orders', (select count(*) from public.orders),
    'paidOrders', (select count(*) from public.orders where status = 'paid'),
    'students', (select count(*) from public.profiles where role = 'student'),
    'coAdmins', (select count(*) from public.profiles where role = 'co_admin'),
    'totalAccounts', (select count(*) from public.profiles),
    'suspendedStudents', (select count(*) from public.profiles where role = 'student' and suspended),
    'products', (select count(*) from public.products),
    'publishedProducts', (select count(*) from public.products where published),
    'productsWithoutFile', (select count(*) from public.products where published and nullif(btrim(coalesce(file_path, '')), '') is null),
    'bundles', (select count(*) from public.bundles),
    'coupons', (select count(*) from public.coupons),
    'activeCoupons', (select count(*) from public.coupons where active),
    'messages', (select count(*) from public.messages),
    'unreadMessages', (select count(*) from public.messages where not coalesce(is_read, false)),
    'resourcesBySection', v_resources,
    'resourcesTotal', (select count(*) from public.resources)
  );
end $$;

-- ---------------------------------------------------------------------------
-- 6) Manual payments: dedupe cart, sell only deliverable items, safe review.
-- ---------------------------------------------------------------------------
create or replace function public.submit_manual_payment(
  p_item_ids text[],
  p_coupon text default null,
  p_utr text default null,
  p_screenshot_path text default null,
  p_payer_name text default '',
  p_payer_phone text default ''
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_utr text := upper(trim(coalesce(p_utr, '')));
  v_payer_name text := trim(regexp_replace(coalesce(p_payer_name, ''), '\s+', ' ', 'g'));
  v_payer_phone text := public.normalize_indian_phone(p_payer_phone);
  v_items text[];
  v_item text;
  v_kind text;
  v_price int;
  v_subtotal int := 0;
  v_bundle_subtotal int := 0;
  v_discount int := 0;
  v_total int;
  v_order_id uuid;
  v_payment_id uuid;
  v_coupon text := upper(trim(coalesce(p_coupon, '')));
  v_coupon_percent int;
  v_coupon_applies text;
begin
  if v_uid is null then raise exception 'Please log in first'; end if;
  if exists (select 1 from public.profiles where id = v_uid and suspended and lower(email) <> 'studyhubowner@gmail.com') then
    raise exception 'Your account is suspended. Please contact support on Telegram @StudyHubOwner.';
  end if;
  if v_utr !~ '^[A-Z0-9]{6,30}$' then raise exception 'Enter a valid UTR / transaction ID (6-30 letters or numbers)'; end if;
  if length(v_payer_name) < 2 then raise exception 'Payer name is compulsory (at least 2 characters)'; end if;
  if v_payer_phone is null then raise exception 'Payer phone is compulsory: enter a valid 10-digit Indian mobile number'; end if;

  -- Dedupe while preserving cart order: duplicate IDs must never charge twice.
  select coalesce(array_agg(item_id order by first_pos), '{}'::text[]) into v_items
    from (select item_id, min(pos) as first_pos
            from unnest(coalesce(p_item_ids, '{}'::text[])) with ordinality as u(item_id, pos)
           where btrim(item_id) <> '' group by item_id) deduped;
  if coalesce(array_length(v_items, 1), 0) = 0 then raise exception 'Cart is empty'; end if;
  if p_screenshot_path is not null
     and p_screenshot_path !~ ('^' || v_uid::text || '/[A-Za-z0-9._-]+$') then
    raise exception 'Invalid screenshot path';
  end if;
  select email into v_email from auth.users where id = v_uid;

  foreach v_item in array v_items loop
    select price into v_price from public.products
     where id = v_item and published and nullif(btrim(coalesce(file_path, '')), '') is not null;
    if found then
      v_kind := 'product';
    elsif exists (select 1 from public.products where id = v_item and published) then
      raise exception 'This product file is not ready yet. Please contact support before paying.';
    else
      select price into v_price from public.bundles b
       where b.id = v_item and b.published
         and exists (select 1 from public.bundle_products bp join public.products p on p.id = bp.product_id
                      where bp.bundle_id = b.id and nullif(btrim(coalesce(p.file_path, '')), '') is not null)
         and not exists (select 1 from public.bundle_products bp join public.products p on p.id = bp.product_id
                          where bp.bundle_id = b.id and nullif(btrim(coalesce(p.file_path, '')), '') is null);
      if not found then
        if exists (select 1 from public.bundles where id = v_item and published) then
          raise exception 'This bundle is not ready yet. Please contact support before paying.';
        end if;
        raise exception 'Unknown or unpublished item: %', v_item;
      end if;
      v_kind := 'bundle';
      v_bundle_subtotal := v_bundle_subtotal + v_price;
    end if;
    v_subtotal := v_subtotal + v_price;
  end loop;

  if v_coupon <> '' then
    select percent_off, applies_to into v_coupon_percent, v_coupon_applies
      from public.coupons where upper(code) = v_coupon and active;
    if found then
      v_discount := round((case when v_coupon_applies = 'all' then v_subtotal else v_bundle_subtotal end)
                          * v_coupon_percent / 100.0);
      if v_discount <= 0 then v_coupon := null; end if;
    else
      v_coupon := null;
    end if;
  else
    v_coupon := null;
  end if;
  v_total := v_subtotal - v_discount;
  if v_total <= 0 then raise exception 'Order total must be more than zero'; end if;

  insert into public.orders (user_id, email, amount_paise, coupon, status)
  values (v_uid, v_email, v_total * 100, v_coupon, 'pending_approval')
  returning id into v_order_id;

  foreach v_item in array v_items loop
    select price into v_price from public.products where id = v_item;
    if found then v_kind := 'product';
    else select price into v_price from public.bundles where id = v_item; v_kind := 'bundle'; end if;
    insert into public.order_items (order_id, item_id, item_kind, price)
    values (v_order_id, v_item, v_kind, v_price)
    on conflict (order_id, item_id) do nothing;
  end loop;

  insert into public.manual_payments (order_id, user_id, amount, utr, screenshot_path, payer_name, payer_phone)
  values (v_order_id, v_uid, v_total, v_utr, p_screenshot_path, v_payer_name, v_payer_phone)
  returning id into v_payment_id;

  return jsonb_build_object('ok', true, 'orderId', v_order_id, 'paymentId', v_payment_id,
                            'amount', v_total, 'discount', v_discount, 'coupon', v_coupon,
                            'status', 'pending_approval');
exception
  when unique_violation then
    raise exception 'This UTR has already been submitted. If this is a mistake, contact support on Telegram @StudyHubOwner.';
end $$;

create or replace function public.review_manual_payment(p_payment_id uuid, p_approve boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_pay public.manual_payments%rowtype;
begin
  if not public.is_admin() then raise exception 'Only an admin can review payments'; end if;
  select * into v_pay from public.manual_payments where id = p_payment_id for update;
  if not found then raise exception 'Payment not found'; end if;
  if v_pay.status <> 'pending' then raise exception 'Payment already %', v_pay.status; end if;

  if p_approve then
    update public.manual_payments set status = 'approved', reviewed_by = auth.uid(), reviewed_at = now() where id = p_payment_id;
    update public.orders set status = 'paid', paid_at = now() where id = v_pay.order_id;
    -- Only products that still exist can be granted; a deleted catalogue row
    -- must not make the whole approval fail.
    insert into public.purchases (user_id, product_id, order_id)
    select v_pay.user_id, oi.item_id, v_pay.order_id
      from public.order_items oi
      join public.products p on p.id = oi.item_id
     where oi.order_id = v_pay.order_id and oi.item_kind = 'product'
    on conflict (user_id, product_id) do nothing;
    insert into public.purchases (user_id, product_id, order_id)
    select v_pay.user_id, bp.product_id, v_pay.order_id
      from public.order_items oi
      join public.bundle_products bp on bp.bundle_id = oi.item_id
      join public.products p on p.id = bp.product_id
     where oi.order_id = v_pay.order_id and oi.item_kind = 'bundle'
    on conflict (user_id, product_id) do nothing;
    return jsonb_build_object('ok', true, 'status', 'approved');
  else
    update public.manual_payments set status = 'rejected', reviewed_by = auth.uid(), reviewed_at = now() where id = p_payment_id;
    update public.orders set status = 'rejected' where id = v_pay.order_id;
    return jsonb_build_object('ok', true, 'status', 'rejected');
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 7) RPC execute grants (functions check admin/owner internally).
-- ---------------------------------------------------------------------------
do $$
declare sig text;
begin
  foreach sig in array array[
    'public.is_owner()','public.is_co_admin()','public.is_admin()',
    'public.admin_dashboard_stats()','public.admin_set_student_suspended(uuid,boolean)',
    'public.list_co_admins()','public.assign_co_admin(text)','public.remove_co_admin(text)',
    'public.submit_manual_payment(text[],text,text,text,text,text)',
    'public.review_manual_payment(uuid,boolean)',
    'public.admin_notifications()','public.my_notifications()',
    'public.quiz_leaderboard(integer)','public.report_doubt(uuid,text)',
    'public.record_daily_activity(text)','public.my_rewards_summary()',
    'public.complete_required_profile(text,text)',
    'public.admin_save_bundle(jsonb,text[],boolean)',
    'public.admin_send_notification(text,text,text,uuid)'
  ] loop
    if to_regprocedure(sig) is not null then
      execute format('revoke all on function %s from public, anon', sig);
      execute format('grant execute on function %s to authenticated', sig);
    end if;
  end loop;
  -- Presence + student notifications are intentionally callable signed-out.
  if to_regprocedure('public.presence_heartbeat(text)') is not null then
    grant execute on function public.presence_heartbeat(text) to anon, authenticated;
  end if;
  if to_regprocedure('public.live_visitor_count()') is not null then
    grant execute on function public.live_visitor_count() to anon, authenticated;
  end if;
  if to_regprocedure('public.my_notifications()') is not null then
    grant execute on function public.my_notifications() to anon, authenticated;
  end if;
end $$;

revoke all on function public.guard_doubt_fields() from public, anon, authenticated;
revoke all on function public.guard_doubt_answer_fields() from public, anon, authenticated;
revoke all on function public.guard_message_fields() from public, anon, authenticated;
revoke all on function public.guard_quiz_question_fields() from public, anon, authenticated;


-- ---------------------------------------------------------------------------
-- 8) Exact audit-test cleanup + safer catalogue defaults.
--    Exact titles/code only; no pattern deletes.
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.products') is not null then
    alter table public.products alter column published set default false;
  end if;
  if to_regclass('public.bundles') is not null then
    alter table public.bundles alter column published set default false;
  end if;
  if to_regclass('public.bundle_products') is not null then
    delete from public.bundle_products
     where bundle_id in (select id from public.bundles where title = 'TEST AUDIT DELETE BUNDLE')
        or product_id in (select id from public.products where title = 'TEST AUDIT DELETE PRODUCT');
  end if;
  if to_regclass('public.bundles') is not null then
    delete from public.bundles where title = 'TEST AUDIT DELETE BUNDLE';
  end if;
  if to_regclass('public.products') is not null then
    delete from public.products where title = 'TEST AUDIT DELETE PRODUCT';
  end if;
  if to_regclass('public.coupons') is not null then
    delete from public.coupons where code = 'TESTAUDITDELETE';
  end if;
  if to_regclass('public.doubts') is not null then
    delete from public.doubts where title = 'TEST AUDIT DELETE';
  end if;
end $$;

notify pgrst, 'reload schema';

-- Verification after running (read-only):
-- select to_regprocedure('public.admin_save_bundle(jsonb,text[],boolean)'),
--        to_regprocedure('public.admin_send_notification(text,text,text,uuid)'),
--        to_regprocedure('public.complete_required_profile(text,text)');
-- select has_table_privilege('authenticated','public.products','UPDATE'),
--        has_table_privilege('anon','public.products','UPDATE');
-- Expected: three function signatures; true, false.
