-- StudyHub: repair admin table grants (Edit Product permission denied).
-- Run AFTER 0001-0014. Safe to re-run; missing optional tables are skipped.
--
-- Root cause this fixes: RLS policies can allow the admin, but PostgreSQL
-- still requires table-level GRANTs before RLS is evaluated. If the grants
-- section of 0007 did not run (or was later revoked), saving a product
-- fails with: permission denied for table products.
--
-- Security model:
--   * authenticated receives CRUD grants only where RLS restricts writes
--     to public.is_admin() (owner, plus co-admin after 0014), or restricts
--     rows to the signed-in student.
--   * anon receives no write access to catalogue/admin tables and no
--     access to private student/payment tables.
--   * orders/order_items/purchases/manual_payments remain read-only from
--     the client; writes stay in security-definer RPCs / service role.
--   * profiles keep column-level update grants only (no role/email/etc).

-- ---------------------------------------------------------------------------
-- 1) Catalogue + resources: admin CRUD, student published/active reads.
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['products','bundles','bundle_products','coupons','resources']
  loop
    if to_regclass('public.' || t) is not null then
      execute format('alter table public.%I enable row level security', t);
      execute format('revoke all on public.%I from anon', t);
      execute format(
        'grant select, insert, update, delete on public.%I to authenticated', t);
    end if;
  end loop;
end $$;

-- Re-assert the exact read/write policies (drop + create = safe re-run).
do $$
begin
  if to_regclass('public.products') is not null then
    drop policy if exists "published products read" on public.products;
    create policy "published products read" on public.products
      for select to authenticated
      using (published or public.is_admin());
    drop policy if exists "admin products" on public.products;
    create policy "admin products" on public.products
      for all to authenticated
      using (public.is_admin()) with check (public.is_admin());
  end if;

  if to_regclass('public.bundles') is not null then
    drop policy if exists "published bundles read" on public.bundles;
    create policy "published bundles read" on public.bundles
      for select to authenticated
      using (published or public.is_admin());
    drop policy if exists "admin bundles" on public.bundles;
    create policy "admin bundles" on public.bundles
      for all to authenticated
      using (public.is_admin()) with check (public.is_admin());
  end if;

  if to_regclass('public.bundle_products') is not null then
    drop policy if exists "bundle products read" on public.bundle_products;
    create policy "bundle products read" on public.bundle_products
      for select to authenticated using (true);
    drop policy if exists "admin bundle products" on public.bundle_products;
    create policy "admin bundle products" on public.bundle_products
      for all to authenticated
      using (public.is_admin()) with check (public.is_admin());
  end if;

  if to_regclass('public.coupons') is not null then
    drop policy if exists "active coupons read" on public.coupons;
    create policy "active coupons read" on public.coupons
      for select to authenticated
      using (active or public.is_admin());
    drop policy if exists "admin coupons" on public.coupons;
    create policy "admin coupons" on public.coupons
      for all to authenticated
      using (public.is_admin()) with check (public.is_admin());
  end if;

  if to_regclass('public.resources') is not null then
    drop policy if exists "published resources read" on public.resources;
    create policy "published resources read" on public.resources
      for select to authenticated
      using (published or public.is_admin());
    drop policy if exists "admin resources" on public.resources;
    create policy "admin resources" on public.resources
      for all to authenticated
      using (public.is_admin()) with check (public.is_admin());
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2) Admin-managed support tables used directly by the dashboard.
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.sync_runs') is not null then
    alter table public.sync_runs enable row level security;
    revoke all on public.sync_runs from anon;
    grant select, insert, update, delete on public.sync_runs to authenticated;
    drop policy if exists "admin sync runs" on public.sync_runs;
    create policy "admin sync runs" on public.sync_runs
      for all to authenticated
      using (public.is_admin()) with check (public.is_admin());
  end if;

  if to_regclass('public.messages') is not null then
    alter table public.messages enable row level security;
    revoke all on public.messages from anon;
    grant insert on public.messages to anon, authenticated;
    grant select, update, delete on public.messages to authenticated;
    drop policy if exists "anyone can message" on public.messages;
    create policy "anyone can message" on public.messages
      for insert to anon, authenticated with check (true);
    drop policy if exists "admin messages" on public.messages;
    create policy "admin messages" on public.messages
      for select to authenticated using (public.is_admin());
    drop policy if exists "admin messages update" on public.messages;
    create policy "admin messages update" on public.messages
      for update to authenticated
      using (public.is_admin()) with check (public.is_admin());
    drop policy if exists "admin messages delete" on public.messages;
    create policy "admin messages delete" on public.messages
      for delete to authenticated using (public.is_admin());
  end if;

  if to_regclass('public.notifications') is not null then
    alter table public.notifications enable row level security;
    revoke insert, update, delete on public.notifications from anon;
    grant select, insert, update, delete on public.notifications
      to authenticated;
    -- Existing notification read/send/delete policies from 0008/0009 stay:
    -- reads are announcement/own/admin, writes are admin-only.
  end if;

  if to_regclass('public.quiz_questions') is not null then
    alter table public.quiz_questions enable row level security;
    revoke all on public.quiz_questions from anon;
    grant select, insert, update, delete on public.quiz_questions
      to authenticated;
    -- Existing 0010 policies stay: published read, admin writes.
  end if;

  if to_regclass('public.quiz_subjects') is not null then
    alter table public.quiz_subjects enable row level security;
    revoke all on public.quiz_subjects from anon;
    grant select, insert, update, delete on public.quiz_subjects
      to authenticated;
    -- Existing 0011 policies stay: student read, admin writes.
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 3) Private student/payment tables: authenticated SELECT only, RLS own/admin.
--    No client insert/update/delete grants are added here.
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'orders','order_items','purchases','manual_payments']
  loop
    if to_regclass('public.' || t) is not null then
      execute format('alter table public.%I enable row level security', t);
      execute format('revoke all on public.%I from anon', t);
      execute format(
        'revoke insert, update, delete on public.%I from authenticated', t);
      execute format('grant select on public.%I to authenticated', t);
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 4) Profiles: keep the narrow column grants; never widen role/email access.
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.profiles') is not null then
    alter table public.profiles enable row level security;
    revoke all on public.profiles from anon;
    revoke insert, update, delete on public.profiles from authenticated;
    grant select on public.profiles to authenticated;
    -- Grant only profile columns that exist (partial-migration safe).
    execute (
      select 'grant update (' || string_agg(quote_ident(column_name), ', ')
             || ') on public.profiles to authenticated'
      from information_schema.columns
      where table_schema = 'public' and table_name = 'profiles'
        and column_name in ('full_name','phone','course','university',
                            'avatar_url','referred_by_code')
    );
  end if;
end $$;

notify pgrst, 'reload schema';

-- Verification (run manually after this migration):
-- select has_table_privilege('authenticated','public.products','UPDATE'),
--        has_table_privilege('authenticated','public.bundles','UPDATE'),
--        has_table_privilege('authenticated','public.coupons','UPDATE'),
--        has_table_privilege('anon','public.products','UPDATE');
-- Expected: true, true, true, false. Then edit/save a product as admin,
-- and confirm a normal student still cannot update products.
