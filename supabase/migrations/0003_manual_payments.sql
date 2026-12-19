-- StudyHub manual UPI payments (PhonePe QR + admin approval).
-- Run AFTER 0001_schema.sql and 0002_seed.sql in Supabase SQL Editor
-- (or `supabase db push`). Idempotent-ish: safe to re-run.
-- Razorpay tables/functions are left dormant; nothing here deletes them.
-- NOTE: payer name + phone are compulsory. Fresh installs get that
-- validation here; databases that already ran 0003 must also run
-- 0004_name_phone_required.sql, which redefines submit_manual_payment.

-- 1) Allow manual-payment order statuses.
alter table public.orders drop constraint if exists orders_status_check;
alter table public.orders add constraint orders_status_check
  check (status in ('created','pending_approval','paid','rejected','failed','cancelled','refunded'));

-- 2) Manual payment submissions.
create table if not exists public.manual_payments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  amount int not null check (amount >= 0),          -- rupees, server-computed
  utr text not null,                                 -- UPI UTR / transaction ID
  screenshot_path text,                              -- private 'payment-proofs' bucket
  payer_name text default '',
  payer_phone text default '',
  status text not null default 'pending'
    check (status in ('pending','approved','rejected')),
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
-- One UTR can only ever be claimed once (case-insensitive).
create unique index if not exists manual_payments_utr_unique
  on public.manual_payments (upper(trim(utr)));
create index if not exists manual_payments_status_idx
  on public.manual_payments (status, created_at desc);
create index if not exists manual_payments_user_idx
  on public.manual_payments (user_id, created_at desc);

alter table public.manual_payments enable row level security;

drop policy if exists "own manual payments read" on public.manual_payments;
create policy "own manual payments read" on public.manual_payments
  for select using (user_id = auth.uid() or public.is_admin());
-- Inserts/updates happen ONLY via the security-definer RPCs below, so a
-- student cannot forge an amount or approve their own payment from client.
drop policy if exists "admin manual payments" on public.manual_payments;
create policy "admin manual payments" on public.manual_payments
  for all using (public.is_admin()) with check (public.is_admin());

-- 3) Private bucket for payment screenshots.
insert into storage.buckets (id, name, public) values
  ('payment-proofs','payment-proofs',false)
on conflict (id) do nothing;

-- Student may upload/read only inside their own folder: <user_id>/...
drop policy if exists "student upload own payment proof" on storage.objects;
create policy "student upload own payment proof" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'payment-proofs'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
drop policy if exists "student read own payment proof" on storage.objects;
create policy "student read own payment proof" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'payment-proofs'
    and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin())
  );
drop policy if exists "admin payment proofs" on storage.objects;
create policy "admin payment proofs" on storage.objects
  for all to authenticated
  using (bucket_id = 'payment-proofs' and public.is_admin())
  with check (bucket_id = 'payment-proofs' and public.is_admin());

-- 4) Submit a manual payment: server computes the amount from DB prices
--    (client total is never trusted), creates order + items + payment row
--    atomically with status pending_approval.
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
begin
  if v_uid is null then
    raise exception 'Please log in first';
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

  -- Validate items + compute total from database prices.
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

  if v_coupon = 'STUDY20' then
    v_discount := round(v_bundle_subtotal * 0.2);
  elsif v_coupon <> '' then
    -- Unknown coupons are ignored rather than failing the payment the
    -- student already made; admin verifies the amount against the UTR.
    v_coupon := null;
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
    'amount', v_total, 'status', 'pending_approval');
exception
  when unique_violation then
    raise exception 'This UTR has already been submitted. If this is a mistake, contact support on Telegram @StudyHubOwner.';
end $$;

-- 5) Admin approve/reject, atomically. Approve unlocks purchases
--    (bundles expand to their products). Double-approve is impossible:
--    the row is locked and must still be pending.
create or replace function public.review_manual_payment(
  p_payment_id uuid,
  p_approve boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pay public.manual_payments%rowtype;
begin
  if not public.is_admin() then
    raise exception 'Only the admin can review payments';
  end if;
  select * into v_pay from public.manual_payments
    where id = p_payment_id for update;
  if not found then
    raise exception 'Payment not found';
  end if;
  if v_pay.status <> 'pending' then
    raise exception 'Payment already %', v_pay.status;
  end if;

  if p_approve then
    update public.manual_payments
      set status = 'approved', reviewed_by = auth.uid(), reviewed_at = now()
      where id = p_payment_id;
    update public.orders
      set status = 'paid', paid_at = now()
      where id = v_pay.order_id;
    -- Direct products
    insert into public.purchases (user_id, product_id, order_id)
    select v_pay.user_id, oi.item_id, v_pay.order_id
      from public.order_items oi
      where oi.order_id = v_pay.order_id and oi.item_kind = 'product'
    on conflict (user_id, product_id) do nothing;
    -- Bundle products
    insert into public.purchases (user_id, product_id, order_id)
    select v_pay.user_id, bp.product_id, v_pay.order_id
      from public.order_items oi
      join public.bundle_products bp on bp.bundle_id = oi.item_id
      where oi.order_id = v_pay.order_id and oi.item_kind = 'bundle'
    on conflict (user_id, product_id) do nothing;
    return jsonb_build_object('ok', true, 'status', 'approved');
  else
    update public.manual_payments
      set status = 'rejected', reviewed_by = auth.uid(), reviewed_at = now()
      where id = p_payment_id;
    update public.orders
      set status = 'rejected'
      where id = v_pay.order_id;
    return jsonb_build_object('ok', true, 'status', 'rejected');
  end if;
end $$;

revoke all on function public.submit_manual_payment(text[], text, text, text, text, text) from public, anon;
revoke all on function public.review_manual_payment(uuid, boolean) from public, anon;
grant execute on function public.submit_manual_payment(text[], text, text, text, text, text) to authenticated;
grant execute on function public.review_manual_payment(uuid, boolean) to authenticated;
