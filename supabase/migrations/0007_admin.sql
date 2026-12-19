-- StudyHub: best admin dashboard support.
-- Run AFTER 0001-0006 in Supabase SQL Editor (or `supabase db push`).
-- Safe to re-run.
--
-- Security model:
--   * The dashboard UI is shown only to studyhubowner@gmail.com, but the
--     UI is never the security boundary.
--   * Every admin RPC below checks public.is_admin() server-side. is_admin()
--     (0001) requires BOTH role='admin' AND the owner email, and the
--     guard_admin_role trigger prevents any other email becoming admin.
--   * Table CRUD from the dashboard is limited by the existing admin RLS
--     policies. Students keep only their previous own-row / published /
--     active-coupon access; anon gets no private-table access.
--   * Student suspension is possible only through the admin RPC. The
--     profile guard still prevents students changing role/email/suspended,
--     and prevents even the admin client changing protected identity fields.

-- ---------------------------------------------------------------------------
-- 1) Profile columns used by the Students tab (no-op if 0005/0006 already ran)
-- ---------------------------------------------------------------------------
alter table public.profiles add column if not exists full_name text;
alter table public.profiles add column if not exists phone text;
alter table public.profiles add column if not exists course text;
alter table public.profiles add column if not exists university text;
alter table public.profiles add column if not exists avatar_url text;

-- ---------------------------------------------------------------------------
-- 2) Messages: read/replied tracking for the admin Messages tab
-- ---------------------------------------------------------------------------
alter table public.messages add column if not exists is_read boolean not null default false;
alter table public.messages add column if not exists replied_at timestamptz;
alter table public.messages add column if not exists updated_at timestamptz not null default now();
create index if not exists messages_created_idx on public.messages (created_at desc);
create index if not exists messages_unread_idx on public.messages (is_read, created_at desc);

alter table public.messages enable row level security;
drop policy if exists "anyone can message" on public.messages;
create policy "anyone can message" on public.messages
  for insert to anon, authenticated with check (true);
drop policy if exists "admin messages" on public.messages;
create policy "admin messages" on public.messages
  for select using (public.is_admin());
drop policy if exists "admin messages update" on public.messages;
create policy "admin messages update" on public.messages
  for update using (public.is_admin()) with check (public.is_admin());
drop policy if exists "admin messages delete" on public.messages;
create policy "admin messages delete" on public.messages
  for delete using (public.is_admin());

-- ---------------------------------------------------------------------------
-- 3) Grants matching RLS. Grants alone never bypass RLS: a student session
--    still sees only published catalogue rows, active coupons, published
--    resources and its own orders/payments/profile.
-- ---------------------------------------------------------------------------
revoke all on public.profiles, public.orders, public.order_items,
  public.purchases, public.manual_payments, public.sync_runs from anon;

grant select on public.products, public.bundles, public.bundle_products,
  public.coupons, public.resources to anon, authenticated;
grant insert, update, delete on public.products, public.bundles,
  public.bundle_products, public.coupons, public.resources to authenticated;
-- The policies on the tables above restrict writes (and unpublished reads)
-- to public.is_admin().

grant select on public.profiles, public.orders, public.order_items,
  public.purchases, public.manual_payments to authenticated;
-- Students update only editable profile columns (0005/0006). Re-assert it so
-- running 0007 cannot accidentally widen profile access.
revoke insert, update, delete on public.profiles from authenticated;
grant update (full_name, phone, course, university, avatar_url)
  on public.profiles to authenticated;

grant select, insert, update, delete on public.sync_runs to authenticated;
-- sync_runs RLS policy is admin-only for every operation.

grant insert on public.messages to anon, authenticated;
grant select, update, delete on public.messages to authenticated;
-- messages select/update/delete policies above are admin-only.

-- Helpful indexes for dashboard lists/searches (safe if already present).
create index if not exists orders_created_idx on public.orders (created_at desc);
create index if not exists orders_user_created_idx on public.orders (user_id, created_at desc);
create index if not exists orders_status_created_idx on public.orders (status, created_at desc);
create index if not exists profiles_created_idx on public.profiles (created_at desc);
create index if not exists sync_runs_started_idx on public.sync_runs (started_at desc);
create index if not exists products_published_idx on public.products (published, featured);
create index if not exists bundles_published_idx on public.bundles (published);

-- ---------------------------------------------------------------------------
-- 4) Profile guard: students cannot change protected fields. The owner admin
--    may change ONLY `suspended` (through the RPC below); id/email/role/
--    created_at remain immutable from every client session.
-- ---------------------------------------------------------------------------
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
       or new.created_at is distinct from old.created_at then
      raise exception 'Protected profile fields cannot be changed from the website.';
    end if;
    if new.suspended is distinct from old.suspended then
      if not public.is_admin() then
        raise exception 'Only the admin can suspend or unsuspend a student.';
      end if;
      if lower(old.email) = 'studyhubowner@gmail.com' or old.role = 'admin' then
        raise exception 'The admin account cannot be suspended.';
      end if;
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
    new.course := nullif(regexp_replace(btrim(coalesce(new.course, '')), '\s+', ' ', 'g'), '');
    new.university := nullif(regexp_replace(btrim(coalesce(new.university, '')), '\s+', ' ', 'g'), '');
    new.avatar_url := nullif(btrim(coalesce(new.avatar_url, '')), '');
    if new.avatar_url is not null and new.avatar_url !~* '^https://' then
      raise exception 'Avatar photo link must start with https://';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists guard_profile_fields on public.profiles;
create trigger guard_profile_fields before update on public.profiles
  for each row execute function public.guard_profile_fields();

-- ---------------------------------------------------------------------------
-- 5) Admin-only student suspend / unsuspend RPC
-- ---------------------------------------------------------------------------
create or replace function public.admin_set_student_suspended(
  p_student_id uuid,
  p_suspended boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_student public.profiles%rowtype;
begin
  if not public.is_admin() then
    raise exception 'Only the admin can suspend or unsuspend students';
  end if;
  if p_student_id is null or p_suspended is null then
    raise exception 'Student and suspension status are required';
  end if;

  select * into v_student
    from public.profiles
   where id = p_student_id
   for update;
  if not found then
    raise exception 'Student not found';
  end if;
  if lower(v_student.email) = 'studyhubowner@gmail.com' or v_student.role = 'admin' then
    raise exception 'The admin account cannot be suspended';
  end if;

  update public.profiles
     set suspended = p_suspended
   where id = p_student_id;

  return jsonb_build_object(
    'ok', true,
    'studentId', p_student_id,
    'email', v_student.email,
    'suspended', p_suspended
  );
end $$;

revoke all on function public.admin_set_student_suspended(uuid, boolean)
  from public, anon;
grant execute on function public.admin_set_student_suspended(uuid, boolean)
  to authenticated;
-- Authenticated students may call the RPC endpoint, but is_admin() inside
-- the function rejects every non-owner session before any data is touched.

-- ---------------------------------------------------------------------------
-- 6) Admin-only exact dashboard statistics
--    Revenue = approved manual payments + paid orders that have no approved
--    manual payment (future Razorpay), so an approved manual order is never
--    counted twice.
-- ---------------------------------------------------------------------------
create or replace function public.admin_dashboard_stats()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_manual_revenue numeric := 0;
  v_other_paid_revenue numeric := 0;
  v_resources jsonb := '{}'::jsonb;
begin
  if not public.is_admin() then
    raise exception 'Only the admin can view dashboard statistics';
  end if;

  select coalesce(sum(amount), 0) into v_manual_revenue
    from public.manual_payments
   where status = 'approved';

  select coalesce(sum(o.amount_paise), 0) / 100.0 into v_other_paid_revenue
    from public.orders o
   where o.status = 'paid'
     and not exists (
       select 1 from public.manual_payments mp
        where mp.order_id = o.id and mp.status = 'approved'
     );

  select coalesce(jsonb_object_agg(section, total), '{}'::jsonb)
    into v_resources
    from (
      select section, count(*)::bigint as total
        from public.resources
       group by section
    ) counts;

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

revoke all on function public.admin_dashboard_stats() from public, anon;
grant execute on function public.admin_dashboard_stats() to authenticated;

-- ---------------------------------------------------------------------------
-- 7) Manual-payment submission: honour coupons managed in the dashboard and
--    block suspended students. Signature and compulsory name/phone/UTR
--    validation are unchanged from 0004; amount is still server-computed.
-- ---------------------------------------------------------------------------
create or replace function public.submit_manual_payment(
  p_item_ids text[],
  p_coupon text default null,
  p_utr text default null,
  p_screenshot_path text default null,
  p_payer_name text default '',
  p_payer_phone text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_utr text := upper(trim(coalesce(p_utr, '')));
  v_payer_name text := trim(regexp_replace(coalesce(p_payer_name, ''), '\s+', ' ', 'g'));
  v_payer_phone text := regexp_replace(coalesce(p_payer_phone, ''), '[\s-]', '', 'g');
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
  if v_uid is null then
    raise exception 'Please log in first';
  end if;
  if exists (
    select 1 from public.profiles
     where id = v_uid and suspended
       and lower(email) <> 'studyhubowner@gmail.com'
  ) then
    raise exception 'Your account is suspended. Please contact support on Telegram @StudyHubOwner.';
  end if;
  if v_utr !~ '^[A-Z0-9]{6,30}$' then
    raise exception 'Enter a valid UTR / transaction ID (6-30 letters or numbers)';
  end if;
  if length(v_payer_name) < 2 then
    raise exception 'Payer name is compulsory (at least 2 characters)';
  end if;
  if v_payer_phone like '+91%' then
    v_payer_phone := substring(v_payer_phone from 4);
  elsif v_payer_phone ~ '^91[0-9]{10}$' then
    v_payer_phone := substring(v_payer_phone from 3);
  end if;
  if v_payer_phone !~ '^[6-9][0-9]{9}$' then
    raise exception 'Payer phone is compulsory: enter a valid 10-digit Indian mobile number';
  end if;
  v_payer_phone := '+91' || v_payer_phone;
  if p_item_ids is null or array_length(p_item_ids, 1) is null then
    raise exception 'Cart is empty';
  end if;
  if p_screenshot_path is not null
     and split_part(p_screenshot_path, '/', 1) <> v_uid::text then
    raise exception 'Invalid screenshot path';
  end if;
  select email into v_email from auth.users where id = v_uid;

  foreach v_item in array p_item_ids loop
    select price into v_price from public.products
      where id = v_item and published;
    if found then
      v_kind := 'product';
    else
      select price into v_price from public.bundles
        where id = v_item and published;
      if not found then
        raise exception 'Unknown or unpublished item: %', v_item;
      end if;
      v_kind := 'bundle';
      v_bundle_subtotal := v_bundle_subtotal + v_price;
    end if;
    v_subtotal := v_subtotal + v_price;
  end loop;

  if v_coupon <> '' then
    select percent_off, applies_to
      into v_coupon_percent, v_coupon_applies
      from public.coupons
     where upper(code) = v_coupon and active;
    if found then
      if v_coupon_applies = 'all' then
        v_discount := round(v_subtotal * v_coupon_percent / 100.0);
      else
        v_discount := round(v_bundle_subtotal * v_coupon_percent / 100.0);
      end if;
      if v_discount <= 0 then
        -- e.g. a bundles-only coupon used on products only.
        v_coupon := null;
      end if;
    else
      -- Unknown/inactive coupons are ignored rather than failing a payment
      -- the student may already have made; admin verifies UTR + amount.
      v_coupon := null;
    end if;
  else
    v_coupon := null;
  end if;

  v_total := v_subtotal - v_discount;
  if v_total <= 0 then
    raise exception 'Order total must be more than zero';
  end if;

  insert into public.orders (user_id, email, amount_paise, coupon, status)
  values (v_uid, v_email, v_total * 100, v_coupon, 'pending_approval')
  returning id into v_order_id;

  foreach v_item in array p_item_ids loop
    select price into v_price from public.products where id = v_item;
    if found then
      v_kind := 'product';
    else
      select price into v_price from public.bundles where id = v_item;
      v_kind := 'bundle';
    end if;
    insert into public.order_items (order_id, item_id, item_kind, price)
    values (v_order_id, v_item, v_kind, v_price)
    on conflict (order_id, item_id) do nothing;
  end loop;

  insert into public.manual_payments
    (order_id, user_id, amount, utr, screenshot_path, payer_name, payer_phone)
  values
    (v_order_id, v_uid, v_total, v_utr, p_screenshot_path,
     v_payer_name, v_payer_phone)
  returning id into v_payment_id;

  return jsonb_build_object(
    'ok', true, 'orderId', v_order_id, 'paymentId', v_payment_id,
    'amount', v_total, 'discount', v_discount, 'coupon', v_coupon,
    'status', 'pending_approval');
exception
  when unique_violation then
    raise exception 'This UTR has already been submitted. If this is a mistake, contact support on Telegram @StudyHubOwner.';
end $$;

revoke all on function public.submit_manual_payment(text[], text, text, text, text, text)
  from public, anon;
grant execute on function public.submit_manual_payment(text[], text, text, text, text, text)
  to authenticated;

-- Make PostgREST pick up new columns/functions immediately.
notify pgrst, 'reload schema';
