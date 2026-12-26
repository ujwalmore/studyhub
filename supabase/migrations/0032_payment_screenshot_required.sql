-- 0032: payment screenshot compulsory.
-- Based on 0029: manual payment submit failed live with 23502 because
-- public.manual_payments.email is NOT NULL but submit_manual_payment
-- omitted it. Save the authenticated student's email (already loaded
-- into v_email) on both first submission and rejected-UTR resubmission.
begin;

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
  v_utr text := regexp_replace(coalesce(p_utr, ''), '[\s-]', '', 'g');
  v_payer_name text :=
    btrim(regexp_replace(coalesce(p_payer_name, ''), '\s+', ' ', 'g'));
  v_payer_phone text := public.normalize_indian_phone(p_payer_phone);
  v_quote jsonb;
  v_item jsonb;
  v_order_id uuid;
  v_payment_id uuid;
  v_existing public.manual_payments%rowtype;
  v_resubmit_id uuid;
  v_submission_count int := 1;
begin
  if v_uid is null then
    raise exception 'Please log in first';
  end if;
  if v_utr !~ '^[0-9]{12}$' then
    raise exception 'Enter the 12-digit UPI UTR / transaction ID from your payment app.';
  end if;
  if char_length(v_payer_name) < 2 then
    raise exception 'Payer name is compulsory (at least 2 characters)';
  end if;
  if v_payer_phone is null then
    raise exception 'Payer phone is compulsory: enter a valid 10-digit Indian mobile number';
  end if;
  if p_screenshot_path is null or btrim(p_screenshot_path) = '' then
    raise exception 'Payment screenshot is required.';
  end if;
  if p_screenshot_path !~ ('^' || v_uid::text || '/[A-Za-z0-9._-]+$') then
    raise exception 'Invalid screenshot path';
  end if;

  -- Serialise this student's checkouts and claims on this UTR.
  perform pg_advisory_xact_lock(
    hashtextextended('studyhub-checkout:' || v_uid::text, 0));
  perform pg_advisory_xact_lock(
    hashtextextended('studyhub-utr:' || v_utr, 0));

  -- Duplicate UTR handling: pending/approved anywhere is a hard duplicate;
  -- rejected for a different student stays blocked (UTR hijack guard);
  -- rejected for this student is a resubmission of that payment row.
  for v_existing in
    select * from public.manual_payments
     where utr = v_utr or upper(btrim(utr)) = v_utr
     order by created_at desc
     for update
  loop
    if v_existing.status in ('pending', 'approved') then
      raise exception 'This UTR has already been submitted. If this is a mistake, contact support on Telegram @StudyHubOwner.';
    elsif v_existing.user_id <> v_uid then
      raise exception 'This UTR has already been submitted. If this is a mistake, contact support on Telegram @StudyHubOwner.';
    elsif v_resubmit_id is null then
      v_resubmit_id := v_existing.id;
      v_submission_count := coalesce(v_existing.submission_count, 1) + 1;
    end if;
  end loop;

  -- Authoritative quote with catalogue rows locked for share, so price /
  -- contents cannot change between validation and the snapshot below.
  v_quote := public.quote_cart_internal(v_uid, p_item_ids, p_coupon, true);
  if not coalesce((v_quote->>'purchasable')::boolean, false) then
    raise exception '%',
      coalesce(v_quote->'blockers'->0->>'message',
               'This cart cannot be purchased right now.');
  end if;

  select email into v_email from auth.users where id = v_uid;
  if v_email is null then
    raise exception 'Account not found';
  end if;

  insert into public.orders (user_id, email, amount_paise, coupon, status)
  values (v_uid, v_email, (v_quote->>'total')::int * 100,
          nullif(v_quote->'coupon'->>'code', ''), 'pending_approval')
  returning id into v_order_id;

  for v_item in select * from jsonb_array_elements(v_quote->'items') loop
    insert into public.order_items (
      order_id, item_id, item_kind, price, title_snapshot,
      product_ids_snapshot, contents_snapshot, snapshot_source)
    values (
      v_order_id, v_item->>'id', v_item->>'kind',
      (v_item->>'price')::int, v_item->>'title',
      coalesce((select array_agg(x order by ord)
                  from jsonb_array_elements_text(v_item->'productIds')
                       with ordinality as t(x, ord)), '{}'::text[]),
      coalesce(v_item->'contents', '[]'::jsonb),
      'submit');
    insert into public.order_item_products (
      order_id, item_id, product_id,
      product_title_snapshot, product_price_snapshot)
    select v_order_id, v_item->>'id', elem->>'id', elem->>'title',
           nullif(elem->>'price', '')::int
      from jsonb_array_elements(coalesce(v_item->'contents', '[]'::jsonb)) elem
    on conflict (order_id, item_id, product_id) do nothing;
  end loop;

  begin
    if v_resubmit_id is not null then
      update public.manual_payments
         set order_id = v_order_id,
             amount = (v_quote->>'total')::int,
             utr = v_utr,
             screenshot_path = p_screenshot_path,
             payer_name = v_payer_name,
             payer_phone = v_payer_phone,
             email = v_email,
             status = 'pending',
             reviewed_by = null,
             reviewed_at = null,
             rejection_reason = null,
             submission_count = v_submission_count,
             last_resubmitted_at = now()
       where id = v_resubmit_id and status = 'rejected'
      returning id into v_payment_id;
      if v_payment_id is null then
        raise exception 'This UTR has already been submitted. If this is a mistake, contact support on Telegram @StudyHubOwner.';
      end if;
    else
      insert into public.manual_payments
        (order_id, user_id, email, amount, utr, screenshot_path,
         payer_name, payer_phone, submission_count)
      values
        (v_order_id, v_uid, v_email, (v_quote->>'total')::int, v_utr,
         p_screenshot_path, v_payer_name, v_payer_phone, 1)
      returning id into v_payment_id;
    end if;
  exception
    when unique_violation then
      raise exception 'This UTR has already been submitted. If this is a mistake, contact support on Telegram @StudyHubOwner.';
  end;

  return jsonb_build_object(
    'ok', true,
    'orderId', v_order_id,
    'paymentId', v_payment_id,
    'amount', (v_quote->>'total')::int,
    'discount', (v_quote->>'discount')::int,
    'coupon', v_quote->'coupon'->>'code',
    'status', 'pending_approval',
    'resubmitted', v_resubmit_id is not null,
    'submissionCount', v_submission_count,
    'expandedProductIds', v_quote->'expandedProductIds');
end $$;

revoke all on function public.submit_manual_payment(text[], text, text, text, text, text) from public, anon;
grant execute on function public.submit_manual_payment(text[], text, text, text, text, text) to authenticated;

commit;
