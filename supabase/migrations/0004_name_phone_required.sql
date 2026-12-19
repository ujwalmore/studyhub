-- StudyHub: payer name + phone compulsory in manual UPI payment.
-- Run AFTER 0003_manual_payments.sql. This redefines
-- submit_manual_payment with server-side validation so it also applies
-- to databases where 0003 was already run:
--   * payer name required, at least 2 characters (whitespace collapsed)
--   * payer phone required, valid 10-digit Indian mobile
--     (spaces/hyphens and an optional +91 / 91 prefix are accepted;
--      stored normalised as +91XXXXXXXXXX)
-- Amount, UTR, coupon, screenshot-path and approval behaviour are
-- unchanged from 0003. Safe to re-run.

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

revoke all on function public.submit_manual_payment(text[], text, text, text, text, text) from public, anon;
grant execute on function public.submit_manual_payment(text[], text, text, text, text, text) to authenticated;
