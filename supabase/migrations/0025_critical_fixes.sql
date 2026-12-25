-- StudyHub: critical database fixes.
-- Run AFTER 0001-0024 in the Supabase SQL Editor (or `supabase db push`).
-- Idempotent / safe to re-run. No catalogue, payment, purchase or resource
-- rows are deleted. Paid product files stay Locked: this migration never
-- grants products.file_path to students and never creates a student policy
-- on the private product-files bucket.
--
-- Frontend contracts introduced / changed here:
--   * quote_cart(p_item_ids text[], p_coupon text) -> jsonb
--       Server-priced quote. Call BEFORE showing the UPI QR / amount.
--       purchasable=false + blockers[] means: do not take payment yet.
--   * submit_manual_payment(...)  (same signature as before)
--       UTR must be exactly 12 digits. Invalid coupons, already-owned,
--       already-pending and overlapping items are rejected, not ignored.
--       A rejected payment resubmitted by the same student with the same
--       UTR reuses the payment row (resubmitted=true, new orderId).
--   * review_manual_payment(p_payment_id uuid, p_approve boolean)
--     review_manual_payment(p_payment_id uuid, p_approve boolean,
--                           p_reason text)
--       Approval grants the product IDs snapshotted at submit time,
--       all-or-none. Rejection reason is shown to the student.
--   * admin_list_manual_payments(p_status text, p_limit int, p_offset int)
--       Owner sees full payment details. Co-admin sees masked UTR /
--       payer phone / email / name and no screenshot path, but can still
--       approve/reject through review_manual_payment().
--   * my_manual_payments() -> jsonb (own payments + snapshot items)
--   * admin_validate_bundles() -> jsonb (price/count/readiness issues)
--   * admin_list_doubts(...) / admin_moderate_doubt(...) -> jsonb
--       Admin source of truth for doubts (incl. hidden/reported).
--   * resource_counts() -> jsonb (exact aggregate counts, no 1000-row cap)
--   * admin_resource_duplicates(p_limit int) -> jsonb
--   * is_active_student(), has_purchased_product(text),
--     can_view_paid_product(text), my_purchased_product_ids()
--       The paid-file viewer Edge Function should gate on
--       can_view_paid_product() before minting any signed URL.
--
-- Behaviour changes to be aware of:
--   * Students without a completed profile phone (and suspended students)
--     can no longer read products/bundles/resources/quiz/doubts through
--     RLS. Admins (owner + co-admin) are unaffected. Support messages
--     remain open to suspended/incomplete students.
--   * Support messages, payment proofs and direct orders/payments rows
--     are owner-only. Co-admins use the masked RPC above.
--   * A published bundle whose title claims e.g. "(6 subjects)" while it
--     contains a different number of products is not purchasable and
--     cannot be (re)published until title and contents agree.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1) Defensive columns + identity helpers (live schema may be partially
--    migrated, so nothing below assumes 0014/0016/0022/0024 fully landed).
-- ---------------------------------------------------------------------------
alter table if exists public.profiles
  add column if not exists full_name text,
  add column if not exists phone text,
  add column if not exists suspended boolean not null default false;

do $$
begin
  -- Allow co_admin even if 0014's role-constraint change never landed.
  if to_regclass('public.profiles') is not null then
    alter table public.profiles drop constraint if exists profiles_role_check;
    alter table public.profiles
      add constraint profiles_role_check
      check (role in ('student', 'co_admin', 'admin')) not valid;
  end if;
  if to_regclass('public.orders') is not null then
    alter table public.orders drop constraint if exists orders_status_check;
    alter table public.orders
      add constraint orders_status_check
      check (status in ('created', 'pending_approval', 'paid', 'rejected',
                        'failed', 'cancelled', 'refunded')) not valid;
  end if;
end $$;

-- Recreate the phone normaliser (0024) so helpers below never depend on a
-- possibly-missing function. Returns null for invalid input.
create or replace function public.normalize_indian_phone(p_phone text)
returns text
language sql
immutable
set search_path = public
as $$
  with cleaned as (
    select regexp_replace(coalesce(p_phone, ''), '[^0-9+]', '', 'g') as value
  ), digits as (
    select case when value like '+%' then substr(value, 2) else value end as value
      from cleaned
  ), national as (
    select case
             when value ~ '^0091[6-9][0-9]{9}$' then substr(value, 5)
             when value ~ '^91[6-9][0-9]{9}$' then substr(value, 3)
             when value ~ '^[6-9][0-9]{9}$' then value
             else null
           end as value
      from digits
  )
  select case when value is null then null else '+91' || value end
    from national;
$$;
revoke all on function public.normalize_indian_phone(text)
  from public, anon, authenticated;

create or replace function public.is_owner()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
     where id = auth.uid()
       and lower(email) = 'studyhubowner@gmail.com'
       and role = 'admin'
       and not coalesce(suspended, false)
  );
$$;

create or replace function public.is_co_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
     where id = auth.uid()
       and lower(email) <> 'studyhubowner@gmail.com'
       and role = 'co_admin'
       and not coalesce(suspended, false)
  );
$$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_owner() or public.is_co_admin();
$$;

create or replace function public.current_user_is_suspended()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
     where id = auth.uid() and coalesce(suspended, false)
  );
$$;

-- Active student = profile row exists, role student, not suspended, and a
-- valid Indian mobile phone is on file (the required-phone gate).
create or replace function public.is_active_student(p_user_id uuid)
returns boolean language plpgsql stable security definer set search_path = public as $$
begin
  if p_user_id is null then
    return false;
  end if;
  -- Do not let one student probe another student's profile completeness.
  if p_user_id is distinct from auth.uid() and not public.is_admin() then
    return false;
  end if;
  return exists (
    select 1 from public.profiles
     where id = p_user_id
       and role = 'student'
       and not coalesce(suspended, false)
       and public.normalize_indian_phone(phone) is not null
  );
end $$;

create or replace function public.is_active_student()
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_active_student(auth.uid());
$$;

-- Purchaser helpers. has_purchased_product is a pure ownership fact;
-- can_view_paid_product is the viewer gate (admin, or active student who
-- purchased a product whose private file is actually ready). It returns
-- only a boolean -- never a file path -- so paid content stays Locked.
create or replace function public.has_purchased_product(p_product_id text)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null
     and p_product_id is not null
     and exists (
       select 1 from public.purchases
        where user_id = auth.uid() and product_id = p_product_id
     );
$$;

create or replace function public.can_view_paid_product(p_product_id text)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin()
      or (
        public.is_active_student()
        and public.has_purchased_product(p_product_id)
        and exists (
          select 1 from public.products
           where id = p_product_id
             and nullif(btrim(coalesce(file_path, '')), '') is not null
        )
      );
$$;

create or replace function public.my_purchased_product_ids()
returns text[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(product_id order by created_at, product_id),
                  '{}'::text[])
    from public.purchases
   where user_id = auth.uid();
$$;

-- Masking helpers for the co-admin payment view (internal only).
create or replace function public.mask_email(p_email text)
returns text language sql immutable set search_path = public as $$
  select case
           when p_email is null or btrim(p_email) = '' then null
           when position('@' in p_email) > 1
             then left(btrim(p_email), 1) || '***@' ||
                  split_part(btrim(p_email), '@', 2)
           else '***'
         end;
$$;

create or replace function public.mask_phone(p_phone text)
returns text language sql immutable set search_path = public as $$
  select case
           when p_phone is null or btrim(p_phone) = '' then null
           else '******' || right(regexp_replace(p_phone, '[^0-9]', '', 'g'), 4)
         end;
$$;

create or replace function public.mask_utr(p_utr text)
returns text language sql immutable set search_path = public as $$
  select case
           when p_utr is null or btrim(p_utr) = '' then null
           else '********' || right(btrim(p_utr), 4)
         end;
$$;

create or replace function public.mask_person_name(p_name text)
returns text language sql immutable set search_path = public as $$
  select case
           when p_name is null or btrim(p_name) = '' then null
           else left(btrim(p_name), 1) || '***'
         end;
$$;

revoke all on function public.mask_email(text) from public, anon, authenticated;
revoke all on function public.mask_phone(text) from public, anon, authenticated;
revoke all on function public.mask_utr(text) from public, anon, authenticated;
revoke all on function public.mask_person_name(text) from public, anon, authenticated;

-- Claimed subject count in a bundle title, e.g. "(6 subjects)" -> 6.
create or replace function public.bundle_claimed_count(p_title text)
returns int language sql immutable set search_path = public as $$
  select nullif(substring(coalesce(p_title, '')
                          from '\(([0-9]+)[[:space:]]+subjects?\)'), '')::int;
$$;
revoke all on function public.bundle_claimed_count(text)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2) Order snapshot: what the student paid for is frozen at submit time.
--    Later bundle edits must not change what an approval grants.
-- ---------------------------------------------------------------------------
alter table if exists public.order_items
  add column if not exists title_snapshot text,
  add column if not exists product_ids_snapshot text[] not null default '{}'::text[],
  add column if not exists contents_snapshot jsonb not null default '[]'::jsonb,
  add column if not exists snapshot_source text;

alter table if exists public.manual_payments
  add column if not exists rejection_reason text,
  add column if not exists submission_count int not null default 1,
  add column if not exists last_resubmitted_at timestamptz;

-- Normalised snapshot rows (one per product an order will grant).
-- product_id deliberately has NO foreign key to products: the snapshot must
-- survive catalogue deletion so approval can fail all-or-none with a clear
-- message instead of silently granting a partial bundle.
create table if not exists public.order_item_products (
  order_id uuid not null,
  item_id text not null,
  product_id text not null,
  product_title_snapshot text,
  product_price_snapshot int,
  created_at timestamptz not null default now(),
  primary key (order_id, item_id, product_id),
  foreign key (order_id, item_id)
    references public.order_items (order_id, item_id) on delete cascade
);
alter table public.order_item_products enable row level security;
revoke all on table public.order_item_products from public, anon, authenticated;
grant select on table public.order_item_products to authenticated;
drop policy if exists "own order item products read" on public.order_item_products;
create policy "own order item products read" on public.order_item_products
  for select to authenticated
  using (exists (
    select 1 from public.orders o
     where o.id = order_id
       and (o.user_id = auth.uid() or public.is_owner())
  ));

create index if not exists order_items_item_idx
  on public.order_items (item_id, item_kind);
create index if not exists order_item_products_product_idx
  on public.order_item_products (product_id);
create index if not exists purchases_user_idx
  on public.purchases (user_id, created_at desc);
create index if not exists bundle_products_product_idx
  on public.bundle_products (product_id);
create index if not exists orders_user_status_idx
  on public.orders (user_id, status, created_at desc);
create index if not exists manual_payments_utr_status_idx
  on public.manual_payments (utr, status);

-- Backfill snapshots for existing orders from the current catalogue.
-- Best effort for legacy rows: a bundle deleted before this migration
-- leaves an empty snapshot, and approval of such a payment will refuse
-- (all-or-none) rather than grant the wrong products.
update public.order_items oi
   set title_snapshot = coalesce(oi.title_snapshot, p.title),
       product_ids_snapshot = array[oi.item_id],
       contents_snapshot = jsonb_build_array(jsonb_build_object(
         'id', p.id, 'title', p.title, 'price', p.price)),
       snapshot_source = coalesce(oi.snapshot_source, 'backfill_current')
  from public.products p
 where oi.item_kind = 'product'
   and p.id = oi.item_id
   and coalesce(cardinality(oi.product_ids_snapshot), 0) = 0;

update public.order_items oi
   set title_snapshot = coalesce(oi.title_snapshot, b.title),
       product_ids_snapshot = coalesce(contents.ids, '{}'::text[]),
       contents_snapshot = coalesce(contents.items, '[]'::jsonb),
       snapshot_source = coalesce(oi.snapshot_source, 'backfill_current')
  from public.bundles b
  left join lateral (
    select array_agg(p.id order by p.title, p.id) as ids,
           jsonb_agg(jsonb_build_object(
             'id', p.id, 'title', p.title, 'price', p.price)
             order by p.title, p.id) as items
      from public.bundle_products bp
      join public.products p on p.id = bp.product_id
     where bp.bundle_id = b.id
  ) contents on true
 where oi.item_kind = 'bundle'
   and b.id = oi.item_id
   and coalesce(cardinality(oi.product_ids_snapshot), 0) = 0;

insert into public.order_item_products
  (order_id, item_id, product_id, product_title_snapshot, product_price_snapshot)
select oi.order_id, oi.item_id,
       elem->>'id', elem->>'title',
       nullif(elem->>'price', '')::int
  from public.order_items oi
  cross join lateral jsonb_array_elements(
    case when jsonb_typeof(oi.contents_snapshot) = 'array'
         then oi.contents_snapshot else '[]'::jsonb end) elem
 where nullif(elem->>'id', '') is not null
on conflict (order_id, item_id, product_id) do nothing;

-- UTR uniqueness: one 12-digit UTR may be pending/approved only once, but a
-- REJECTED row must not permanently burn the UTR (same-student resubmit
-- reuses that row in submit_manual_payment). Replace the old global unique
-- index with a partial one when existing data allows it; if duplicate
-- active UTRs already exist, keep the old index and say so -- resubmit-by-
-- reuse still works either way.
do $$
declare
  v_dupes int;
begin
  select count(*) into v_dupes
    from (
      select utr
        from public.manual_payments
       where status in ('pending', 'approved')
         and utr ~ '^[0-9]{12}$'
       group by utr
      having count(*) > 1
    ) d;
  if v_dupes = 0 then
    create unique index if not exists manual_payments_utr_active_unique
      on public.manual_payments (utr)
      where status in ('pending', 'approved') and utr ~ '^[0-9]{12}$';
    drop index if exists public.manual_payments_utr_unique;
  else
    raise notice 'manual_payments_utr_active_unique not created: % duplicate active UTR(s) need manual cleanup first.', v_dupes;
  end if;
end $$;

-- Exactly-12-digit UTRs for every new/changed value. Status-only updates of
-- legacy alphanumeric rows (approving an old payment) are not blocked.
create or replace function public.guard_manual_payment_utr()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.utr is distinct from old.utr then
    new.utr := regexp_replace(coalesce(new.utr, ''), '[\s-]', '', 'g');
    if new.utr !~ '^[0-9]{12}$' then
      raise exception 'Enter the 12-digit UPI UTR / transaction ID from your payment app.';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists guard_manual_payment_utr on public.manual_payments;
create trigger guard_manual_payment_utr
  before insert or update of utr on public.manual_payments
  for each row execute function public.guard_manual_payment_utr();
revoke all on function public.guard_manual_payment_utr()
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3) Server-side cart quote. One pricing/validation engine shared by
--    quote_cart() (display, before payment) and submit_manual_payment()
--    (authoritative, with row locks). Client totals are never trusted.
-- ---------------------------------------------------------------------------
create or replace function public.quote_cart_internal(
  p_user_id uuid,
  p_item_ids text[],
  p_coupon text,
  p_lock boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_items text[];
  v_item text;
  v_product public.products%rowtype;
  v_bundle public.bundles%rowtype;
  v_has_product boolean;
  v_has_bundle boolean;
  v_contents jsonb;
  v_content_ids text[];
  v_contents_total int;
  v_not_ready_ids text[];
  v_unpublished_ids text[];
  v_claimed int;
  v_item_json jsonb;
  v_items_json jsonb := '[]'::jsonb;
  v_blockers jsonb := '[]'::jsonb;
  v_warnings jsonb := '[]'::jsonb;
  v_subtotal int := 0;
  v_bundle_subtotal int := 0;
  v_discount int := 0;
  v_total int := 0;
  v_coupon text := upper(btrim(coalesce(p_coupon, '')));
  v_coupon_row public.coupons%rowtype;
  v_coupon_found boolean := false;
  v_eligible int := 0;
  v_owned_ids text[] := '{}'::text[];
  v_pending_ids text[] := '{}'::text[];
  v_expanded_ids text[] := '{}'::text[];
  v_overlap_ids text[];
  v_item_owned boolean;
  v_item_pending boolean;
  v_profile public.profiles%rowtype;
  v_is_admin_user boolean := false;
begin
  if p_user_id is null then
    raise exception 'Please log in first';
  end if;

  -- Dedupe while preserving cart order; cap cart size defensively.
  select coalesce(array_agg(item_id order by first_pos), '{}'::text[])
    into v_items
    from (select btrim(item_id) as item_id, min(pos) as first_pos
            from unnest(coalesce(p_item_ids, '{}'::text[]))
                 with ordinality as u(item_id, pos)
           where btrim(coalesce(item_id, '')) <> ''
           group by btrim(item_id)) deduped;
  if coalesce(cardinality(v_items), 0) = 0 then
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
      'code', 'cart_empty', 'itemId', null,
      'message', 'Cart is empty.'));
  end if;
  if coalesce(cardinality(v_items), 0) > 50 then
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
      'code', 'cart_too_large', 'itemId', null,
      'message', 'Cart has too many items. Please buy in smaller batches.'));
    v_items := v_items[1:50];
  end if;

  -- Profile gate (admins may still buy/test; students need phone + active).
  select * into v_profile from public.profiles where id = p_user_id;
  v_is_admin_user := found
    and not coalesce(v_profile.suspended, false)
    and ((v_profile.role = 'admin'
          and lower(v_profile.email) = 'studyhubowner@gmail.com')
         or v_profile.role = 'co_admin');
  if not v_is_admin_user then
    if v_profile.id is null then
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'profile_missing', 'itemId', null,
        'message', 'Please complete your profile first.'));
    elsif coalesce(v_profile.suspended, false) then
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'account_suspended', 'itemId', null,
        'message', 'Your account is suspended. Please contact support on Telegram @StudyHubOwner.'));
    elsif public.normalize_indian_phone(v_profile.phone) is null then
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'phone_required', 'itemId', null,
        'message', 'Please add your mobile number to your profile before buying.'));
    end if;
  end if;

  select coalesce(array_agg(product_id), '{}'::text[])
    into v_owned_ids
    from public.purchases where user_id = p_user_id;

  -- Products already covered by a payment waiting for approval (snapshot
  -- contents, so a bundle edit cannot hide a pending overlap).
  select coalesce(array_agg(distinct pid), '{}'::text[])
    into v_pending_ids
    from public.manual_payments mp
    join public.orders o on o.id = mp.order_id
    join public.order_items oi on oi.order_id = o.id
    cross join lateral unnest(
      case when coalesce(cardinality(oi.product_ids_snapshot), 0) > 0
           then oi.product_ids_snapshot
           when oi.item_kind = 'product' then array[oi.item_id]
           else coalesce((select array_agg(bp.product_id)
                            from public.bundle_products bp
                           where bp.bundle_id = oi.item_id), '{}'::text[])
      end) as pid
   where mp.user_id = p_user_id
     and mp.status = 'pending'
     and o.status = 'pending_approval';

  foreach v_item in array coalesce(v_items, '{}'::text[]) loop
    v_product := null;
    v_bundle := null;
    if p_lock then
      select * into v_product from public.products where id = v_item for share;
      v_has_product := found;
      select * into v_bundle from public.bundles where id = v_item for share;
      v_has_bundle := found;
    else
      select * into v_product from public.products where id = v_item;
      v_has_product := found;
      select * into v_bundle from public.bundles where id = v_item;
      v_has_bundle := found;
    end if;

    if v_has_product and v_has_bundle then
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'ambiguous_item', 'itemId', v_item,
        'message', 'This item is configured incorrectly. Please contact support before paying.'));
      v_items_json := v_items_json || jsonb_build_array(jsonb_build_object(
        'id', v_item, 'kind', 'ambiguous', 'title', null, 'price', null,
        'published', false, 'fileReady', false, 'owned', false,
        'pending', false, 'productIds', '[]'::jsonb, 'productCount', 0,
        'contents', '[]'::jsonb, 'contentsTotal', null));
      continue;
    end if;

    if not v_has_product and not v_has_bundle then
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'unknown_item', 'itemId', v_item,
        'message', 'One item in your cart is no longer available. Please remove it and try again.'));
      v_items_json := v_items_json || jsonb_build_array(jsonb_build_object(
        'id', v_item, 'kind', 'unknown', 'title', null, 'price', null,
        'published', false, 'fileReady', false, 'owned', false,
        'pending', false, 'productIds', '[]'::jsonb, 'productCount', 0,
        'contents', '[]'::jsonb, 'contentsTotal', null));
      continue;
    end if;

    if v_has_product then
      v_content_ids := array[v_product.id];
      v_contents_total := v_product.price;
      v_contents := jsonb_build_array(jsonb_build_object(
        'id', v_product.id, 'title', v_product.title,
        'price', v_product.price,
        'published', coalesce(v_product.published, false),
        'fileReady',
          nullif(btrim(coalesce(v_product.file_path, '')), '') is not null,
        'owned', v_product.id = any (v_owned_ids),
        'pending', v_product.id = any (v_pending_ids)));
      if not coalesce(v_product.published, false) then
        v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
          'code', 'unpublished_item', 'itemId', v_item,
          'message', '"' || v_product.title || '" is not available for purchase right now.'));
      end if;
      if nullif(btrim(coalesce(v_product.file_path, '')), '') is null then
        v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
          'code', 'file_not_ready', 'itemId', v_item,
          'message', 'The file for "' || v_product.title || '" is not ready yet. Please contact support before paying.'));
      end if;
      if coalesce(v_product.price, 0) <= 0 then
        v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
          'code', 'invalid_price', 'itemId', v_item,
          'message', '"' || v_product.title || '" has no valid price yet. Please contact support before paying.'));
      end if;
      v_item_json := jsonb_build_object(
        'id', v_product.id, 'kind', 'product', 'title', v_product.title,
        'price', v_product.price, 'originalPrice', v_product.original_price,
        'published', coalesce(v_product.published, false),
        'fileReady',
          nullif(btrim(coalesce(v_product.file_path, '')), '') is not null);
    else
      if p_lock then
        perform 1 from public.bundle_products
         where bundle_id = v_bundle.id for share;
        perform 1 from public.products p
         join public.bundle_products bp on bp.product_id = p.id
         where bp.bundle_id = v_bundle.id
         order by p.id for share of p;
      end if;
      select coalesce(array_agg(p.id order by p.title, p.id), '{}'::text[]),
             coalesce(jsonb_agg(jsonb_build_object(
               'id', p.id, 'title', p.title, 'price', p.price,
               'published', coalesce(p.published, false),
               'fileReady',
                 nullif(btrim(coalesce(p.file_path, '')), '') is not null,
               'owned', p.id = any (v_owned_ids),
               'pending', p.id = any (v_pending_ids))
               order by p.title, p.id), '[]'::jsonb),
             coalesce(sum(p.price), 0)::int,
             coalesce(array_agg(p.id order by p.id) filter (
               where nullif(btrim(coalesce(p.file_path, '')), '') is null),
               '{}'::text[]),
             coalesce(array_agg(p.id order by p.id) filter (
               where not coalesce(p.published, false)), '{}'::text[])
        into v_content_ids, v_contents, v_contents_total,
             v_not_ready_ids, v_unpublished_ids
        from public.bundle_products bp
        join public.products p on p.id = bp.product_id
       where bp.bundle_id = v_bundle.id;

      if not coalesce(v_bundle.published, false) then
        v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
          'code', 'unpublished_item', 'itemId', v_item,
          'message', '"' || v_bundle.title || '" is not available for purchase right now.'));
      end if;
      if coalesce(cardinality(v_content_ids), 0) = 0 then
        v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
          'code', 'empty_bundle', 'itemId', v_item,
          'message', '"' || v_bundle.title || '" has no products yet. Please contact support before paying.'));
      end if;
      if coalesce(cardinality(v_not_ready_ids), 0) > 0 then
        v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
          'code', 'bundle_file_not_ready', 'itemId', v_item,
          'productIds', to_jsonb(v_not_ready_ids),
          'message', 'Some files in "' || v_bundle.title || '" are not ready yet. Please contact support before paying.'));
      end if;
      if coalesce(cardinality(v_unpublished_ids), 0) > 0 then
        v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
          'code', 'bundle_contents_unpublished', 'itemId', v_item,
          'productIds', to_jsonb(v_unpublished_ids),
          'message', 'Some products in "' || v_bundle.title || '" are not available yet. Please contact support before paying.'));
      end if;
      if coalesce(v_bundle.price, 0) <= 0
         or (coalesce(cardinality(v_content_ids), 0) > 0
             and v_bundle.price > v_contents_total) then
        v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
          'code', 'invalid_bundle_price', 'itemId', v_item,
          'message', '"' || v_bundle.title || '" has an incorrect price. Please contact support before paying.'));
      end if;
      v_claimed := public.bundle_claimed_count(v_bundle.title);
      if v_claimed is not null
         and v_claimed <> coalesce(cardinality(v_content_ids), 0) then
        v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
          'code', 'bundle_count_mismatch', 'itemId', v_item,
          'claimedCount', v_claimed,
          'productCount', coalesce(cardinality(v_content_ids), 0),
          'message', '"' || v_bundle.title || '" is being updated. Please contact support before paying.'));
      end if;
      if coalesce(cardinality(v_content_ids), 0) = 1 then
        v_warnings := v_warnings || jsonb_build_array(jsonb_build_object(
          'code', 'single_product_bundle', 'itemId', v_item,
          'message', 'This bundle contains only one product.'));
      end if;
      v_bundle_subtotal := v_bundle_subtotal + coalesce(v_bundle.price, 0);
      v_item_json := jsonb_build_object(
        'id', v_bundle.id, 'kind', 'bundle', 'title', v_bundle.title,
        'price', v_bundle.price, 'originalPrice', v_bundle.original_price,
        'published', coalesce(v_bundle.published, false),
        'fileReady', coalesce(cardinality(v_content_ids), 0) > 0
                     and coalesce(cardinality(v_not_ready_ids), 0) = 0,
        'claimedCount', v_claimed,
        'savings', greatest(v_contents_total - coalesce(v_bundle.price, 0), 0));
    end if;

    -- Owned / pending / in-cart overlap, on expanded product IDs.
    v_item_owned := coalesce(cardinality(v_content_ids), 0) > 0
      and not exists (select 1 from unnest(v_content_ids) c
                       where not (c = any (v_owned_ids)));
    v_item_pending := exists (select 1 from unnest(v_content_ids) c
                               where c = any (v_pending_ids));
    if v_item_owned then
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'already_owned', 'itemId', v_item,
        'productIds', to_jsonb(v_content_ids),
        'message', 'You already own this item. It is in My Library.'));
    elsif exists (select 1 from unnest(v_content_ids) c
                   where c = any (v_owned_ids)) then
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'partially_owned', 'itemId', v_item,
        'productIds', to_jsonb(v_content_ids),
        'message', 'You already own part of this item, so buying it again would charge you twice. Please contact support.'));
    end if;
    if v_item_pending then
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'payment_pending', 'itemId', v_item,
        'productIds', to_jsonb(v_content_ids),
        'message', 'A payment for this item is already waiting for approval. Please wait for admin review.'));
    end if;
    select coalesce(array_agg(c order by c), '{}'::text[])
      into v_overlap_ids
      from unnest(v_content_ids) c
     where c = any (v_expanded_ids);
    if coalesce(cardinality(v_overlap_ids), 0) > 0 then
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'overlapping_items', 'itemId', v_item,
        'productIds', to_jsonb(v_overlap_ids),
        'message', 'Your cart contains the same product more than once (directly and/or inside a bundle). Please remove the duplicate.'));
    end if;
    select coalesce(array_agg(distinct c), '{}'::text[])
      into v_expanded_ids
      from unnest(v_expanded_ids || v_content_ids) c;

    v_subtotal := v_subtotal + coalesce((v_item_json->>'price')::int, 0);
    v_items_json := v_items_json || jsonb_build_array(
      v_item_json || jsonb_build_object(
        'owned', v_item_owned,
        'pending', v_item_pending,
        'productIds', to_jsonb(v_content_ids),
        'productCount', coalesce(cardinality(v_content_ids), 0),
        'contents', v_contents,
        'contentsTotal', v_contents_total));
  end loop;

  -- Coupon: validated here, never silently ignored.
  if v_coupon <> '' then
    if p_lock then
      select * into v_coupon_row from public.coupons
       where upper(code) = v_coupon and active for share;
    else
      select * into v_coupon_row from public.coupons
       where upper(code) = v_coupon and active;
    end if;
    v_coupon_found := found;
    if not v_coupon_found
       or v_coupon_row.percent_off not between 1 and 90
       or v_coupon_row.applies_to not in ('bundles', 'all') then
      v_coupon_found := false;
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'invalid_coupon', 'itemId', null,
        'message', 'This coupon code is not valid. Please remove it or check the code.'));
    else
      v_eligible := case when v_coupon_row.applies_to = 'all'
                         then v_subtotal else v_bundle_subtotal end;
      v_discount := round(v_eligible * v_coupon_row.percent_off / 100.0)::int;
      if v_discount <= 0 then
        v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
          'code', 'coupon_not_applicable', 'itemId', null,
          'message', 'This coupon does not apply to the items in your cart.'));
      end if;
    end if;
  end if;

  v_total := v_subtotal - v_discount;
  if coalesce(cardinality(v_items), 0) > 0 and v_total <= 0 then
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
      'code', 'invalid_total', 'itemId', null,
      'message', 'Order total must be more than zero. Please contact support before paying.'));
  end if;

  return jsonb_build_object(
    'ok', true,
    'purchasable', jsonb_array_length(v_blockers) = 0 and v_total > 0,
    'currency', 'INR',
    'items', v_items_json,
    'blockers', v_blockers,
    'warnings', v_warnings,
    'subtotal', v_subtotal,
    'bundleSubtotal', v_bundle_subtotal,
    'eligibleSubtotal', v_eligible,
    'discount', v_discount,
    'total', v_total,
    'amount', v_total,
    'amountPaise', v_total * 100,
    'coupon', case when v_coupon = '' then null
                   else jsonb_build_object(
                     'code', v_coupon,
                     'valid', v_coupon_found and v_discount > 0,
                     'percentOff', case when v_coupon_found
                                        then v_coupon_row.percent_off end,
                     'appliesTo', case when v_coupon_found
                                       then v_coupon_row.applies_to end)
              end,
    'ownedProductIds', to_jsonb(v_owned_ids),
    'pendingProductIds', to_jsonb(v_pending_ids),
    'expandedProductIds', to_jsonb(v_expanded_ids));
end $$;
revoke all on function public.quote_cart_internal(uuid, text[], text, boolean)
  from public, anon, authenticated;

create or replace function public.quote_cart(
  p_item_ids text[],
  p_coupon text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Please log in first';
  end if;
  return public.quote_cart_internal(auth.uid(), p_item_ids, p_coupon, false);
end $$;

-- ---------------------------------------------------------------------------
-- 4) Manual payment submit / review.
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
  if p_screenshot_path is not null
     and p_screenshot_path !~ ('^' || v_uid::text || '/[A-Za-z0-9._-]+$') then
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
        (order_id, user_id, amount, utr, screenshot_path,
         payer_name, payer_phone, submission_count)
      values
        (v_order_id, v_uid, (v_quote->>'total')::int, v_utr,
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

create or replace function public.review_manual_payment_internal(
  p_payment_id uuid,
  p_approve boolean,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pay public.manual_payments%rowtype;
  v_expanded text[];
  v_missing text[];
  v_not_ready text[];
  v_granted int;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if not public.is_admin() then
    raise exception 'Only an admin can review payments';
  end if;
  if v_reason is not null and char_length(v_reason) > 500 then
    raise exception 'Rejection reason must be 500 characters or less.';
  end if;
  select * into v_pay from public.manual_payments
   where id = p_payment_id for update;
  if not found then
    raise exception 'Payment not found';
  end if;
  if v_pay.status <> 'pending' then
    raise exception 'Payment already %', v_pay.status;
  end if;
  perform 1 from public.orders where id = v_pay.order_id for update;

  if not coalesce(p_approve, false) then
    update public.manual_payments
       set status = 'rejected', reviewed_by = auth.uid(),
           reviewed_at = now(), rejection_reason = v_reason
     where id = p_payment_id;
    update public.orders set status = 'rejected' where id = v_pay.order_id;
    return jsonb_build_object(
      'ok', true, 'status', 'rejected', 'paymentId', p_payment_id,
      'orderId', v_pay.order_id, 'rejectionReason', v_reason);
  end if;

  -- Approval grants the submit-time snapshot only, all-or-none: if any
  -- snapshotted product was deleted or its file removed, the whole
  -- approval rolls back and the payment stays pending for the owner.
  if exists (select 1 from public.order_items
              where order_id = v_pay.order_id
                and coalesce(cardinality(product_ids_snapshot), 0) = 0) then
    raise exception 'This order has no product snapshot, so it cannot be approved safely. Please contact the owner.';
  end if;
  select coalesce(array_agg(distinct pid), '{}'::text[])
    into v_expanded
    from public.order_items oi
    cross join lateral unnest(oi.product_ids_snapshot) pid
   where oi.order_id = v_pay.order_id;
  if coalesce(cardinality(v_expanded), 0) = 0 then
    raise exception 'This order contains no products, so it cannot be approved.';
  end if;
  select coalesce(array_agg(pid order by pid), '{}'::text[])
    into v_missing
    from unnest(v_expanded) pid
   where not exists (select 1 from public.products p where p.id = pid);
  if coalesce(cardinality(v_missing), 0) > 0 then
    raise exception 'Cannot approve yet: product(s) % no longer exist. Restore them or reject with a reason; nothing was granted.',
      array_to_string(v_missing, ', ');
  end if;
  select coalesce(array_agg(p.id order by p.id), '{}'::text[])
    into v_not_ready
    from public.products p
   where p.id = any (v_expanded)
     and nullif(btrim(coalesce(p.file_path, '')), '') is null;
  if coalesce(cardinality(v_not_ready), 0) > 0 then
    raise exception 'Cannot approve yet: file(s) for % are not ready. Upload them first; nothing was granted.',
      array_to_string(v_not_ready, ', ');
  end if;

  insert into public.purchases (user_id, product_id, order_id)
  select v_pay.user_id, pid, v_pay.order_id
    from unnest(v_expanded) pid
  on conflict (user_id, product_id) do nothing;

  select count(*) into v_granted
    from public.purchases
   where user_id = v_pay.user_id and product_id = any (v_expanded);
  if v_granted <> cardinality(v_expanded) then
    raise exception 'Approval could not grant every product; nothing was changed.';
  end if;

  update public.manual_payments
     set status = 'approved', reviewed_by = auth.uid(),
         reviewed_at = now(), rejection_reason = null
   where id = p_payment_id;
  update public.orders
     set status = 'paid', paid_at = now()
   where id = v_pay.order_id;

  return jsonb_build_object(
    'ok', true, 'status', 'approved', 'paymentId', p_payment_id,
    'orderId', v_pay.order_id,
    'grantedProductIds', to_jsonb(v_expanded));
end $$;
revoke all on function
  public.review_manual_payment_internal(uuid, boolean, text)
  from public, anon, authenticated;

create or replace function public.review_manual_payment(
  p_payment_id uuid,
  p_approve boolean
)
returns jsonb language sql security definer set search_path = public as $$
  select public.review_manual_payment_internal(p_payment_id, p_approve, null);
$$;

create or replace function public.review_manual_payment(
  p_payment_id uuid,
  p_approve boolean,
  p_reason text
)
returns jsonb language sql security definer set search_path = public as $$
  select public.review_manual_payment_internal(
    p_payment_id, p_approve, p_reason);
$$;

-- Payment review list. Owner: full details. Co-admin: masked PII and no
-- screenshot path (proofs are owner-only in storage too), but the same
-- paymentId works with review_manual_payment() for approve/reject.
create or replace function public.admin_list_manual_payments(
  p_status text default null,
  p_limit int default 100,
  p_offset int default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_owner boolean := public.is_owner();
  v_total bigint;
  v_rows jsonb;
begin
  if not public.is_admin() then
    raise exception 'Admin only' using errcode = '42501';
  end if;
  if p_status is not null
     and p_status not in ('pending', 'approved', 'rejected') then
    raise exception 'Status must be pending, approved or rejected.';
  end if;
  select count(*) into v_total
    from public.manual_payments
   where p_status is null or status = p_status;
  select coalesce(jsonb_agg(row_json order by created_at desc), '[]'::jsonb)
    into v_rows
    from (
      select mp.created_at,
             jsonb_build_object(
               'id', mp.id,
               'paymentId', mp.id,
               'orderId', mp.order_id,
               'userId', mp.user_id,
               'studentName',
                 coalesce(nullif(btrim(pr.full_name), ''), 'StudyHub Student'),
               'studentEmail',
                 case when v_owner then coalesce(pr.email, o.email)
                      else public.mask_email(coalesce(pr.email, o.email)) end,
               'amount', mp.amount,
               'utr', case when v_owner then mp.utr
                           else public.mask_utr(mp.utr) end,
               'utrLast4', right(mp.utr, 4),
               'screenshotPath',
                 case when v_owner then mp.screenshot_path else null end,
               'screenshotAvailable', mp.screenshot_path is not null,
               'payerName',
                 case when v_owner then mp.payer_name
                      else public.mask_person_name(mp.payer_name) end,
               'payerPhone',
                 case when v_owner then mp.payer_phone
                      else public.mask_phone(mp.payer_phone) end,
               'status', mp.status,
               'coupon', o.coupon,
               'orderStatus', o.status,
               'rejectionReason', mp.rejection_reason,
               'submissionCount', coalesce(mp.submission_count, 1),
               'reviewedAt', mp.reviewed_at,
               'createdAt', mp.created_at,
               'items', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'id', oi.item_id, 'kind', oi.item_kind,
                          'title', oi.title_snapshot,
                          'price', oi.price,
                          'productIds', to_jsonb(oi.product_ids_snapshot),
                          'contents', oi.contents_snapshot)
                        order by oi.item_id)
                   from public.order_items oi
                  where oi.order_id = mp.order_id), '[]'::jsonb)
             ) as row_json
        from public.manual_payments mp
        join public.orders o on o.id = mp.order_id
        left join public.profiles pr on pr.id = mp.user_id
       where p_status is null or mp.status = p_status
       order by mp.created_at desc
       limit least(greatest(coalesce(p_limit, 100), 1), 200)
       offset greatest(coalesce(p_offset, 0), 0)
    ) page;
  return jsonb_build_object(
    'ok', true,
    'viewerRole', case when v_owner then 'owner' else 'co_admin' end,
    'total', v_total,
    'payments', v_rows);
end $$;

create or replace function public.my_manual_payments()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_rows jsonb;
begin
  if auth.uid() is null then
    raise exception 'Please log in first';
  end if;
  select coalesce(jsonb_agg(row_json order by created_at desc), '[]'::jsonb)
    into v_rows
    from (
      select mp.created_at,
             jsonb_build_object(
               'id', mp.id, 'paymentId', mp.id, 'orderId', mp.order_id,
               'amount', mp.amount, 'utr', mp.utr,
               'screenshotPath', mp.screenshot_path,
               'payerName', mp.payer_name, 'payerPhone', mp.payer_phone,
               'status', mp.status, 'orderStatus', o.status,
               'coupon', o.coupon,
               'rejectionReason', mp.rejection_reason,
               'submissionCount', coalesce(mp.submission_count, 1),
               'lastResubmittedAt', mp.last_resubmitted_at,
               'reviewedAt', mp.reviewed_at, 'createdAt', mp.created_at,
               'items', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'id', oi.item_id, 'kind', oi.item_kind,
                          'title', oi.title_snapshot, 'price', oi.price,
                          'productIds', to_jsonb(oi.product_ids_snapshot),
                          'contents', oi.contents_snapshot)
                        order by oi.item_id)
                   from public.order_items oi
                  where oi.order_id = mp.order_id), '[]'::jsonb)
             ) as row_json
        from public.manual_payments mp
        join public.orders o on o.id = mp.order_id
       where mp.user_id = auth.uid()
       order by mp.created_at desc
       limit 100
    ) page;
  return jsonb_build_object('ok', true, 'payments', v_rows);
end $$;

-- ---------------------------------------------------------------------------
-- 5) Bundle price/count validation: RPC report, atomic save, and guards
--    for direct table writes.
-- ---------------------------------------------------------------------------
create or replace function public.admin_validate_bundles()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_rows jsonb;
begin
  if not public.is_admin() then
    raise exception 'Admin only' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(row_json order by title, id), '[]'::jsonb)
    into v_rows
    from (
      select b.title, b.id,
             jsonb_build_object(
               'id', b.id, 'title', b.title,
               'published', coalesce(b.published, false),
               'price', b.price, 'originalPrice', b.original_price,
               'semester', b.semester,
               'productCount', coalesce(c.product_count, 0),
               'claimedCount', public.bundle_claimed_count(b.title),
               'contentsTotal', coalesce(c.contents_total, 0),
               'productIds', coalesce(c.product_ids, '[]'::jsonb),
               'readyCount', coalesce(c.ready_count, 0),
               'issues', to_jsonb(array_remove(array[
                 case when coalesce(c.product_count, 0) = 0
                      then 'empty_bundle' end,
                 case when public.bundle_claimed_count(b.title) is not null
                       and public.bundle_claimed_count(b.title)
                           <> coalesce(c.product_count, 0)
                      then 'bundle_count_mismatch' end,
                 case when coalesce(b.price, 0) <= 0
                      then 'invalid_bundle_price' end,
                 case when coalesce(c.product_count, 0) > 0
                       and b.price > coalesce(c.contents_total, 0)
                      then 'price_above_contents_total' end,
                 case when b.original_price is not null
                       and b.original_price < b.price
                      then 'original_price_below_price' end,
                 case when coalesce(c.not_ready_count, 0) > 0
                      then 'contents_file_not_ready' end,
                 case when coalesce(c.unpublished_count, 0) > 0
                      then 'contents_unpublished' end,
                 case when coalesce(c.product_count, 0) = 1
                      then 'single_product_bundle' end
               ], null)),
               'valid', coalesce(c.product_count, 0) > 0
                 and coalesce(b.price, 0) > 0
                 and b.price <= coalesce(c.contents_total, 0)
                 and (b.original_price is null
                      or b.original_price >= b.price)
                 and coalesce(c.not_ready_count, 0) = 0
                 and coalesce(c.unpublished_count, 0) = 0
                 and (public.bundle_claimed_count(b.title) is null
                      or public.bundle_claimed_count(b.title)
                         = coalesce(c.product_count, 0))
             ) as row_json
        from public.bundles b
        left join lateral (
          select count(*)::int as product_count,
                 coalesce(sum(p.price), 0)::int as contents_total,
                 jsonb_agg(p.id order by p.title, p.id) as product_ids,
                 count(*) filter (
                   where nullif(btrim(coalesce(p.file_path, '')), '')
                         is not null)::int as ready_count,
                 count(*) filter (
                   where nullif(btrim(coalesce(p.file_path, '')), '')
                         is null)::int as not_ready_count,
                 count(*) filter (
                   where not coalesce(p.published, false))::int
                   as unpublished_count
            from public.bundle_products bp
            join public.products p on p.id = bp.product_id
           where bp.bundle_id = b.id
        ) c on true
    ) page;
  return jsonb_build_object('ok', true, 'bundles', v_rows);
end $$;

-- Atomic bundle save with full validation. The bundle is written
-- unpublished, membership replaced, then published last so the guard
-- trigger below validates the final contents in the same transaction.
create or replace function public.admin_save_bundle(
  p_bundle jsonb,
  p_product_ids text[] default '{}'::text[],
  p_is_new boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id text := btrim(coalesce(p_bundle->>'id', ''));
  v_title text :=
    btrim(regexp_replace(coalesce(p_bundle->>'title', ''), '\s+', ' ', 'g'));
  v_price int := nullif(p_bundle->>'price', '')::int;
  v_original int := nullif(p_bundle->>'original_price', '')::int;
  v_semester int := nullif(p_bundle->>'semester', '')::int;
  v_published boolean := coalesce((p_bundle->>'published')::boolean, false);
  v_product_ids text[];
  v_missing int;
  v_contents_total int;
  v_not_ready int;
  v_unpublished int;
  v_claimed int := public.bundle_claimed_count(v_title);
  v_was_published boolean := false;
begin
  if not public.is_admin() then
    raise exception 'Only an admin can save bundles';
  end if;
  if v_id !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$' then
    raise exception 'Bundle ID must use only letters, numbers, hyphen or underscore.';
  end if;
  if char_length(v_title) not between 2 and 160
     or v_price is null or v_price < 0 then
    raise exception 'Bundle title (2-160 characters) and a valid price are required.';
  end if;
  if v_semester is not null and v_semester not between 1 and 8 then
    raise exception 'Semester must be between 1 and 8.';
  end if;
  if v_original is not null and v_original < v_price then
    raise exception 'Original price cannot be less than the bundle price.';
  end if;
  select coalesce(array_agg(distinct btrim(x)), '{}'::text[])
    into v_product_ids
    from unnest(coalesce(p_product_ids, '{}'::text[])) x
   where btrim(coalesce(x, '')) <> '';
  if v_claimed is not null
     and v_claimed <> coalesce(cardinality(v_product_ids), 0) then
    raise exception 'Bundle title says % subject(s) but % product(s) are selected. Fix the title or the selected products.',
      v_claimed, coalesce(cardinality(v_product_ids), 0);
  end if;
  select count(*) into v_missing
    from unnest(v_product_ids) x
   where not exists (select 1 from public.products p where p.id = x);
  if v_missing > 0 then
    raise exception 'One or more selected products no longer exist. Refresh and try again.';
  end if;
  select coalesce(sum(price), 0)::int,
         count(*) filter (
           where nullif(btrim(coalesce(file_path, '')), '') is null)::int,
         count(*) filter (where not coalesce(published, false))::int
    into v_contents_total, v_not_ready, v_unpublished
    from public.products where id = any (v_product_ids);
  if v_published then
    if coalesce(cardinality(v_product_ids), 0) = 0 then
      raise exception 'A published bundle must include at least one product.';
    end if;
    if v_price <= 0 then
      raise exception 'A published bundle must have a price above zero.';
    end if;
    if v_price > v_contents_total then
      raise exception 'Bundle price (Rs %) cannot be more than the total price of its products (Rs %).',
        v_price, v_contents_total;
    end if;
    if v_not_ready > 0 then
      raise exception 'Every product in a published bundle must have its file uploaded first.';
    end if;
    if v_unpublished > 0 then
      raise exception 'Every product in a published bundle must itself be published.';
    end if;
  end if;

  select coalesce(published, false) into v_was_published
    from public.bundles where id = v_id;
  v_was_published := coalesce(v_was_published, false);
  perform set_config('studyhub.bundle_save', '1', true);
  if p_is_new then
    insert into public.bundles
      (id, title, semester, price, original_price, emoji, gradient, published)
    values
      (v_id, v_title, v_semester, v_price, v_original,
       coalesce(nullif(p_bundle->>'emoji', ''), '🎒'),
       coalesce(nullif(p_bundle->>'gradient', ''),
                'from-pink-400 via-violet-500 to-blue-500'),
       false);
  else
    update public.bundles
       set title = v_title, semester = v_semester, price = v_price,
           original_price = v_original,
           emoji = coalesce(nullif(p_bundle->>'emoji', ''), '🎒'),
           gradient = coalesce(nullif(p_bundle->>'gradient', ''),
                               'from-pink-400 via-violet-500 to-blue-500'),
           published = false
     where id = v_id;
    if not found then
      raise exception 'Bundle not found. Refresh and try again.';
    end if;
  end if;

  delete from public.bundle_products where bundle_id = v_id;
  insert into public.bundle_products (bundle_id, product_id)
  select v_id, x from unnest(v_product_ids) x
  on conflict do nothing;

  if v_published then
    update public.bundles set published = true where id = v_id;
  end if;
  perform set_config('studyhub.bundle_save', '', true);
  -- One explicit audit entry for the whole save (generic trigger is
  -- suppressed above). write_admin_audit_log is (re)created in section 9;
  -- PL/pgSQL resolves it at call time, after this migration has run.
  if to_regprocedure(
       'public.write_admin_audit_log(text,text,text,text,jsonb)') is not null then
    perform public.write_admin_audit_log(
      case when p_is_new and v_published then 'bundle_published'
           when p_is_new then 'bundle_created'
           when v_published and not v_was_published then 'bundle_published'
           when v_was_published and not v_published
             then 'bundle_unpublished'
           else 'bundle_updated' end,
      'bundles', v_id,
      'Bundle saved: ' || left(v_title, 140),
      jsonb_build_object(
        'title', left(v_title, 160), 'price', v_price,
        'published', v_published,
        'product_count', coalesce(cardinality(v_product_ids), 0),
        'contents_total', v_contents_total));
  end if;

  return jsonb_build_object(
    'ok', true, 'id', v_id,
    'productCount', coalesce(cardinality(v_product_ids), 0),
    'claimedCount', v_claimed,
    'contentsTotal', v_contents_total,
    'published', v_published);
end $$;

-- Direct-write guard: a bundle may only be (or stay) published with valid
-- price/count/contents. New bundles must be created unpublished, have
-- products added, then be published (admin_save_bundle does this for you).
create or replace function public.guard_bundle_publish()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_count int;
  v_total int;
  v_not_ready int;
  v_unpublished int;
  v_claimed int := public.bundle_claimed_count(new.title);
begin
  if not coalesce(new.published, false) then
    return new;
  end if;
  if tg_op = 'INSERT' then
    raise exception 'Create the bundle unpublished, add its products, then publish it (or use admin_save_bundle).';
  end if;
  select count(*)::int, coalesce(sum(p.price), 0)::int,
         count(*) filter (
           where nullif(btrim(coalesce(p.file_path, '')), '') is null)::int,
         count(*) filter (where not coalesce(p.published, false))::int
    into v_count, v_total, v_not_ready, v_unpublished
    from public.bundle_products bp
    join public.products p on p.id = bp.product_id
   where bp.bundle_id = new.id;
  if v_count = 0 then
    raise exception 'A published bundle must include at least one product.';
  end if;
  if v_claimed is not null and v_claimed <> v_count then
    raise exception 'Bundle title says % subject(s) but it contains % product(s). Fix the title or contents before publishing.',
      v_claimed, v_count;
  end if;
  if coalesce(new.price, 0) <= 0 or new.price > v_total then
    raise exception 'Published bundle price must be above zero and no more than the total price of its products (Rs %).', v_total;
  end if;
  if new.original_price is not null and new.original_price < new.price then
    raise exception 'Original price cannot be less than the bundle price.';
  end if;
  if v_not_ready > 0 or v_unpublished > 0 then
    raise exception 'Every product in a published bundle must be published with its file uploaded.';
  end if;
  return new;
end $$;
drop trigger if exists guard_bundle_publish on public.bundles;
create trigger guard_bundle_publish
  before insert or update on public.bundles
  for each row execute function public.guard_bundle_publish();
revoke all on function public.guard_bundle_publish()
  from public, anon, authenticated;

-- Membership edits cannot break a published bundle. (admin_save_bundle
-- unpublishes first inside its transaction, so full replacement works.)
create or replace function public.guard_bundle_membership()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_bundle public.bundles%rowtype;
  v_count int;
  v_total int;
begin
  -- FK cascades (deleting the bundle/product itself) are not membership
  -- edits; only direct membership changes are guarded.
  if tg_op = 'DELETE' and pg_trigger_depth() > 1 then
    return old;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    select * into v_bundle from public.bundles where id = new.bundle_id;
    if found and coalesce(v_bundle.published, false) then
      if not exists (select 1 from public.products p
                      where p.id = new.product_id
                        and coalesce(p.published, false)
                        and nullif(btrim(coalesce(p.file_path, '')), '')
                            is not null) then
        raise exception 'Only published products with an uploaded file can be added to a published bundle.';
      end if;
    end if;
  end if;
  if tg_op in ('DELETE', 'UPDATE') then
    select * into v_bundle from public.bundles where id = old.bundle_id;
    if found and coalesce(v_bundle.published, false)
       and (tg_op = 'DELETE' or new.bundle_id <> old.bundle_id
            or new.product_id <> old.product_id) then
      select count(*)::int, coalesce(sum(p.price), 0)::int
        into v_count, v_total
        from public.bundle_products bp
        join public.products p on p.id = bp.product_id
       where bp.bundle_id = old.bundle_id
         and bp.product_id <> old.product_id;
      if v_count = 0 or v_bundle.price > v_total then
        raise exception 'Unpublish this bundle before removing products that would make its price/count invalid.';
      end if;
      if public.bundle_claimed_count(v_bundle.title) is not null
         and public.bundle_claimed_count(v_bundle.title) <> v_count then
        raise exception 'Unpublish this bundle before changing its product count; its title claims a subject count.';
      end if;
    end if;
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists guard_bundle_membership on public.bundle_products;
create trigger guard_bundle_membership
  before insert or update or delete on public.bundle_products
  for each row execute function public.guard_bundle_membership();
revoke all on function public.guard_bundle_membership()
  from public, anon, authenticated;

-- If a product inside a published bundle is unpublished, loses its file,
-- drops in price below the bundle price, or is deleted, the bundle is
-- automatically unpublished (and audit-logged) instead of staying on sale
-- in an invalid state. Emergency product takedown is never blocked.
create or replace function public.bundle_safety_after_product_update()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.bundles b
     set published = false
   where coalesce(b.published, false)
     and exists (select 1 from public.bundle_products bp
                  where bp.bundle_id = b.id and bp.product_id = new.id)
     and (not coalesce(new.published, false)
          or nullif(btrim(coalesce(new.file_path, '')), '') is null
          or b.price > (select coalesce(sum(p.price), 0)
                          from public.bundle_products bp2
                          join public.products p on p.id = bp2.product_id
                         where bp2.bundle_id = b.id));
  return new;
end $$;
drop trigger if exists bundle_safety_after_product_update on public.products;
create trigger bundle_safety_after_product_update
  after update of published, file_path, price on public.products
  for each row execute function public.bundle_safety_after_product_update();
revoke all on function public.bundle_safety_after_product_update()
  from public, anon, authenticated;

create or replace function public.bundle_safety_before_product_delete()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- Deleting a purchased product would cascade-delete buyers' access
  -- records; deleting one in a pending snapshot would strand that payment.
  -- Unpublish instead (paid access records stay intact and Locked).
  if exists (select 1 from public.purchases where product_id = old.id) then
    raise exception 'Students have purchased this product, so it cannot be deleted. Unpublish it instead.';
  end if;
  if exists (select 1
               from public.order_item_products oip
               join public.orders o on o.id = oip.order_id
              where oip.product_id = old.id
                and o.status = 'pending_approval') then
    raise exception 'A payment waiting for approval includes this product, so it cannot be deleted yet. Review that payment first.';
  end if;
  update public.bundles b
     set published = false
   where coalesce(b.published, false)
     and exists (select 1 from public.bundle_products bp
                  where bp.bundle_id = b.id and bp.product_id = old.id);
  return old;
end $$;
drop trigger if exists bundle_safety_before_product_delete on public.products;
create trigger bundle_safety_before_product_delete
  before delete on public.products
  for each row execute function public.bundle_safety_before_product_delete();
revoke all on function public.bundle_safety_before_product_delete()
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6) Active-student enforcement + co-admin PII boundaries.
--    Restrictive policies AND with whatever permissive policies already
--    exist, so unknown legacy permissive policies cannot reopen access.
-- ---------------------------------------------------------------------------
do $$
declare
  r record;
begin
  for r in
    select * from (values
      ('products', 'select'), ('bundles', 'select'),
      ('bundle_products', 'select'), ('resources', 'select'),
      ('quiz_programmes', 'select'), ('quiz_subject_banks', 'select'),
      ('quiz_subject_mappings', 'select'), ('quiz_questions', 'select'),
      ('quiz_subjects', 'select'), ('quiz_sessions', 'select'),
      ('quiz_attempts', 'select'),
      ('doubts', 'select'), ('doubts', 'insert'),
      ('doubt_answers', 'select'), ('doubt_answers', 'insert'),
      ('doubt_reports', 'insert')
    ) as v(table_name, command)
  loop
    if to_regclass('public.' || r.table_name) is not null then
      execute format(
        'drop policy if exists %I on public.%I',
        'studyhub active student gate ' || r.command, r.table_name);
      if r.command = 'select' then
        execute format(
          'create policy %I on public.%I as restrictive for select '
          || 'to authenticated using '
          || '(public.is_admin() or public.is_active_student())',
          'studyhub active student gate ' || r.command, r.table_name);
      else
        execute format(
          'create policy %I on public.%I as restrictive for insert '
          || 'to authenticated with check '
          || '(public.is_admin() or public.is_active_student())',
          'studyhub active student gate ' || r.command, r.table_name);
      end if;
    end if;
  end loop;
end $$;

-- RPC/service paths bypass RLS, so gate the write itself too. Service-role
-- maintenance (auth.uid() null) is unaffected; admins are unaffected.
create or replace function public.guard_active_student_write()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null
     and not public.is_admin()
     and not public.is_active_student() then
    if public.current_user_is_suspended() then
      raise exception 'Your account is suspended. Please contact support on Telegram @StudyHubOwner.';
    end if;
    raise exception 'Please complete your profile with your mobile number first.';
  end if;
  return new;
end $$;
revoke all on function public.guard_active_student_write()
  from public, anon, authenticated;

do $$
declare
  t text;
begin
  foreach t in array array[
    'quiz_sessions', 'quiz_attempts', 'doubts', 'doubt_answers',
    'doubt_reports'
  ] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists aaa_active_student_gate on public.%I', t);
      execute format(
        'create trigger aaa_active_student_gate before insert on public.%I '
        || 'for each row execute function public.guard_active_student_write()',
        t);
    end if;
  end loop;
end $$;

-- Messages: owner-only read/manage. Any authenticated student (including
-- suspended/incomplete, who may need support) can still send one.
-- Direct orders/payments/purchases: own row or owner only -- a co-admin
-- gets no payment PII from the tables and must use the masked RPC.
do $$
declare
  r record;
begin
  for r in
    select schemaname, tablename, policyname
      from pg_policies
     where schemaname = 'public'
       and tablename = any (array[
         'messages', 'manual_payments', 'orders', 'order_items', 'purchases'])
  loop
    execute format('drop policy if exists %I on %I.%I',
                   r.policyname, r.schemaname, r.tablename);
  end loop;
end $$;

do $$
begin
  if to_regclass('public.messages') is not null then
    alter table public.messages enable row level security;
    revoke all on table public.messages from public, anon;
    grant insert, select, update, delete on table public.messages
      to authenticated;
    create policy "authenticated can message" on public.messages
      for insert to authenticated with check (auth.uid() is not null);
    create policy "owner messages read" on public.messages
      for select to authenticated using (public.is_owner());
    create policy "owner messages update" on public.messages
      for update to authenticated
      using (public.is_owner()) with check (public.is_owner());
    create policy "owner messages delete" on public.messages
      for delete to authenticated using (public.is_owner());
  end if;
  if to_regclass('public.manual_payments') is not null then
    alter table public.manual_payments enable row level security;
    revoke all on table public.manual_payments from public, anon;
    grant select, insert, update, delete on table public.manual_payments
      to authenticated;
    create policy "own or owner manual payments read"
      on public.manual_payments
      for select to authenticated
      using (user_id = auth.uid() or public.is_owner());
    create policy "owner manual payments insert" on public.manual_payments
      for insert to authenticated with check (public.is_owner());
    create policy "owner manual payments update" on public.manual_payments
      for update to authenticated
      using (public.is_owner()) with check (public.is_owner());
    create policy "owner manual payments delete" on public.manual_payments
      for delete to authenticated using (public.is_owner());
  end if;
  if to_regclass('public.orders') is not null then
    alter table public.orders enable row level security;
    revoke all on table public.orders from public, anon;
    grant select on table public.orders to authenticated;
    create policy "own or owner orders read" on public.orders
      for select to authenticated
      using (user_id = auth.uid() or public.is_owner());
  end if;
  if to_regclass('public.order_items') is not null then
    alter table public.order_items enable row level security;
    revoke all on table public.order_items from public, anon;
    grant select on table public.order_items to authenticated;
    create policy "own or owner order items read" on public.order_items
      for select to authenticated
      using (exists (select 1 from public.orders o
                      where o.id = order_id
                        and (o.user_id = auth.uid() or public.is_owner())));
  end if;
  if to_regclass('public.purchases') is not null then
    alter table public.purchases enable row level security;
    revoke all on table public.purchases from public, anon;
    grant select on table public.purchases to authenticated;
    create policy "own or owner purchases read" on public.purchases
      for select to authenticated
      using (user_id = auth.uid() or public.is_owner());
  end if;
end $$;

-- Payment screenshots: own folder for the student, owner for review.
-- Co-admins get no storage access to proofs. (Policies for other buckets
-- are left untouched.)
do $$
declare
  r record;
begin
  if to_regclass('storage.objects') is not null then
    for r in
      select policyname
        from pg_policies
       where schemaname = 'storage' and tablename = 'objects'
         and (coalesce(qual, '') || ' ' || coalesce(with_check, ''))
             ~* 'payment-proofs'
    loop
      execute format('drop policy if exists %I on storage.objects',
                     r.policyname);
    end loop;
    create policy "student upload own payment proof" on storage.objects
      for insert to authenticated
      with check (
        bucket_id = 'payment-proofs'
        and (storage.foldername(name))[1] = auth.uid()::text);
    create policy "student or owner read payment proof" on storage.objects
      for select to authenticated
      using (
        bucket_id = 'payment-proofs'
        and ((storage.foldername(name))[1] = auth.uid()::text
             or public.is_owner()));
    create policy "owner payment proofs" on storage.objects
      for all to authenticated
      using (bucket_id = 'payment-proofs' and public.is_owner())
      with check (bucket_id = 'payment-proofs' and public.is_owner());
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 7) Admin doubts: single source of truth RPC (hidden/reported included,
--    author contact owner-only / masked for co-admin) + moderation RPC.
--    Direct-table RLS above already restricts students to visible doubts
--    and admins pass the active-student gate.
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.doubts') is not null then
    alter table public.doubts
      add column if not exists author_name text default '',
      add column if not exists subject text default '',
      add column if not exists board text,
      add column if not exists semester int,
      add column if not exists status text not null default 'open',
      add column if not exists pinned boolean not null default false,
      add column if not exists hidden boolean not null default false,
      add column if not exists reports_count int not null default 0,
      add column if not exists updated_at timestamptz not null default now();
  end if;
  if to_regclass('public.doubt_answers') is not null then
    alter table public.doubt_answers
      add column if not exists author_name text default '',
      add column if not exists is_admin_answer boolean not null default false,
      add column if not exists hidden boolean not null default false;
  end if;
end $$;

create or replace function public.admin_list_doubts(
  p_limit int default 50,
  p_offset int default 0,
  p_status text default null,
  p_include_hidden boolean default true
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_owner boolean := public.is_owner();
  v_total bigint;
  v_rows jsonb;
begin
  if not public.is_admin() then
    raise exception 'Admin only' using errcode = '42501';
  end if;
  if p_status is not null and p_status not in ('open', 'resolved') then
    raise exception 'Status must be open or resolved.';
  end if;
  select count(*) into v_total
    from public.doubts d
   where (p_status is null or d.status = p_status)
     and (coalesce(p_include_hidden, true) or not coalesce(d.hidden, false));
  select coalesce(jsonb_agg(row_json order by pinned desc, created_at desc),
                  '[]'::jsonb)
    into v_rows
    from (
      select d.pinned, d.created_at,
             jsonb_build_object(
               'id', d.id, 'userId', d.user_id,
               'authorName',
                 coalesce(nullif(btrim(d.author_name), ''),
                          nullif(btrim(pr.full_name), ''),
                          'StudyHub Student'),
               'authorEmail',
                 case when v_owner then pr.email
                      else public.mask_email(pr.email) end,
               'authorPhone',
                 case when v_owner then pr.phone else null end,
               'title', d.title, 'body', d.body, 'subject', d.subject,
               'board', d.board, 'semester', d.semester,
               'status', d.status,
               'pinned', coalesce(d.pinned, false),
               'hidden', coalesce(d.hidden, false),
               'reportsCount', coalesce(d.reports_count, 0),
               'createdAt', d.created_at, 'updatedAt', d.updated_at,
               'answers', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'id', a.id, 'userId', a.user_id,
                          'authorName',
                            coalesce(nullif(btrim(a.author_name), ''),
                                     'StudyHub Student'),
                          'body', a.body,
                          'isAdminAnswer',
                            coalesce(a.is_admin_answer, false),
                          'hidden', coalesce(a.hidden, false),
                          'createdAt', a.created_at)
                        order by a.created_at)
                   from public.doubt_answers a
                  where a.doubt_id = d.id), '[]'::jsonb)
             ) as row_json
        from public.doubts d
        left join public.profiles pr on pr.id = d.user_id
       where (p_status is null or d.status = p_status)
         and (coalesce(p_include_hidden, true)
              or not coalesce(d.hidden, false))
       order by d.pinned desc, d.created_at desc
       limit least(greatest(coalesce(p_limit, 50), 1), 200)
       offset greatest(coalesce(p_offset, 0), 0)
    ) page;
  return jsonb_build_object(
    'ok', true,
    'viewerRole', case when v_owner then 'owner' else 'co_admin' end,
    'total', v_total, 'doubts', v_rows);
end $$;

create or replace function public.admin_moderate_doubt(
  p_doubt_id uuid,
  p_hidden boolean default null,
  p_pinned boolean default null,
  p_status text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row jsonb;
begin
  if not public.is_admin() then
    raise exception 'Admin only' using errcode = '42501';
  end if;
  if p_status is not null and p_status not in ('open', 'resolved') then
    raise exception 'Status must be open or resolved.';
  end if;
  update public.doubts
     set hidden = coalesce(p_hidden, hidden),
         pinned = coalesce(p_pinned, pinned),
         status = coalesce(p_status, status),
         updated_at = now()
   where id = p_doubt_id
  returning to_jsonb(doubts) into v_row;
  if not found then
    raise exception 'Doubt not found.';
  end if;
  return jsonb_build_object('ok', true, 'doubt', v_row);
end $$;

-- ---------------------------------------------------------------------------
-- 8) Resources: exact counts (no client row cap), section normalisation,
--    dedupe key/helper/indexes.
-- ---------------------------------------------------------------------------
create or replace function public.normalize_resource_section(p_section text)
returns text language sql immutable set search_path = public as $$
  select case
           when lower(btrim(coalesce(p_section, ''))) in
                ('pyq', 'pyqs', 'previous year', 'previous years',
                 'previous year questions', 'question papers')
             then 'pyq'
           when lower(btrim(coalesce(p_section, ''))) in
                ('notes', 'note', 'study notes')
             then 'notes'
           when lower(btrim(coalesce(p_section, ''))) in
                ('micro', 'microproject', 'microprojects',
                 'micro project', 'micro projects', 'micro-project',
                 'micro-projects')
             then 'micro'
           else lower(btrim(coalesce(p_section, '')))
         end;
$$;

create or replace function public.normalize_resource_text(p_value text)
returns text language sql immutable set search_path = public as $$
  select btrim(regexp_replace(
           lower(coalesce(p_value, '')), '[^a-z0-9]+', ' ', 'g'));
$$;

create or replace function public.resource_dedupe_key(
  p_section text,
  p_title text,
  p_subject text,
  p_semester int,
  p_board text,
  p_academic_year text,
  p_session text
)
returns text language sql immutable set search_path = public as $$
  select public.normalize_resource_section(p_section) || '|' ||
         public.normalize_resource_text(p_title) || '|' ||
         public.normalize_resource_text(p_subject) || '|' ||
         coalesce(p_semester::text, '') || '|' ||
         upper(btrim(coalesce(p_board, ''))) || '|' ||
         btrim(coalesce(p_academic_year, '')) || '|' ||
         lower(btrim(coalesce(p_session, '')));
$$;

do $$
begin
  if to_regclass('public.resources') is not null then
    -- Normalise existing section spellings (only where the result is a
    -- valid section; anything else is left for manual cleanup).
    update public.resources
       set section = public.normalize_resource_section(section)
     where section is distinct from public.normalize_resource_section(section)
       and public.normalize_resource_section(section)
           in ('pyq', 'notes', 'micro');
  end if;
end $$;

create or replace function public.guard_resource_fields()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.section := public.normalize_resource_section(new.section);
  if new.section not in ('pyq', 'notes', 'micro')
     and (tg_op = 'INSERT'
          or new.section is distinct from
             public.normalize_resource_section(old.section)) then
    raise exception 'Resource section must be pyq, notes or micro.';
  end if;
  new.title := btrim(regexp_replace(coalesce(new.title, ''), '\s+', ' ', 'g'));
  new.subject :=
    btrim(regexp_replace(coalesce(new.subject, ''), '\s+', ' ', 'g'));
  new.department :=
    btrim(regexp_replace(coalesce(new.department, ''), '\s+', ' ', 'g'));
  new.board := upper(btrim(coalesce(new.board, '')));
  new.session := btrim(coalesce(new.session, ''));
  new.academic_year := btrim(coalesce(new.academic_year, ''));
  return new;
end $$;
revoke all on function public.guard_resource_fields()
  from public, anon, authenticated;

do $$
begin
  if to_regclass('public.resources') is not null then
    drop trigger if exists guard_resource_fields on public.resources;
    create trigger guard_resource_fields
      before insert or update on public.resources
      for each row execute function public.guard_resource_fields();
    create index if not exists resources_published_section_idx
      on public.resources (published, section, semester, subject);
    create index if not exists resources_section_subject_norm_idx
      on public.resources
        (section, published, lower(btrim(coalesce(subject, ''))), semester);
    create index if not exists resources_dedupe_key_idx
      on public.resources (
        (public.resource_dedupe_key(
          section, title, subject, semester, board, academic_year, session)))
      where published;
  end if;
end $$;

-- Exact aggregate counts computed in the database: the client never needs
-- to fetch rows (and hit the PostgREST 1000-row cap) just to count them.
-- Students get published counts; admins also get unpublished/all totals.
create or replace function public.resource_counts()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_admin boolean := public.is_admin();
  v_by_section jsonb;
  v_by_semester jsonb;
  v_published bigint;
  v_total bigint;
begin
  if auth.uid() is null then
    raise exception 'Please log in first';
  end if;
  if not v_admin and not public.is_active_student() then
    raise exception 'Please complete your profile with your mobile number first.';
  end if;
  select coalesce(jsonb_object_agg(section, total), '{}'::jsonb)
    into v_by_section
    from (
      select s.section, count(r.id)::bigint as total
        from (values ('pyq'), ('notes'), ('micro')) as s(section)
        left join public.resources r
          on r.section = s.section and coalesce(r.published, false)
       group by s.section
    ) counts;
  select coalesce(jsonb_agg(jsonb_build_object(
           'section', section, 'semester', semester, 'total', total)
           order by section, semester nulls last), '[]'::jsonb)
    into v_by_semester
    from (
      select section, semester, count(*)::bigint as total
        from public.resources
       where coalesce(published, false)
       group by section, semester
    ) counts;
  select count(*) filter (where coalesce(published, false)),
         count(*)
    into v_published, v_total
    from public.resources;
  return jsonb_build_object(
    'ok', true,
    'total', v_published,
    'publishedTotal', v_published,
    'bySection', v_by_section,
    'bySectionSemester', v_by_semester,
    'allTotal', case when v_admin then v_total end,
    'unpublishedTotal',
      case when v_admin then v_total - v_published end);
end $$;

-- Duplicate-content report for admins (same normalised section/title/
-- subject/semester/board/year/session). Report-only: nothing is merged or
-- deleted automatically, and no unique index is forced onto legacy data.
create or replace function public.admin_resource_duplicates(
  p_limit int default 100
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_rows jsonb;
begin
  if not public.is_admin() then
    raise exception 'Admin only' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(row_json order by duplicate_count desc, dedupe_key),
                  '[]'::jsonb)
    into v_rows
    from (
      select count(*)::int as duplicate_count,
             public.resource_dedupe_key(
               section, title, subject, semester, board,
               academic_year, session) as dedupe_key,
             jsonb_build_object(
               'dedupeKey', public.resource_dedupe_key(
                 section, title, subject, semester, board,
                 academic_year, session),
               'section', min(section),
               'title', min(title),
               'subject', min(subject),
               'semester', min(semester),
               'count', count(*)::int,
               'resourceIds',
                 jsonb_agg(id order by synced_at desc nulls last, id),
               'driveFileIds',
                 jsonb_agg(drive_file_id
                           order by synced_at desc nulls last, id),
               'publishedCount',
                 count(*) filter (where coalesce(published, false))::int
             ) as row_json
        from public.resources
       group by public.resource_dedupe_key(
                  section, title, subject, semester, board,
                  academic_year, session)
      having count(*) > 1
       order by count(*) desc, dedupe_key
       limit least(greatest(coalesce(p_limit, 100), 1), 500)
    ) page;
  return jsonb_build_object('ok', true, 'duplicateGroups', v_rows);
end $$;

-- ---------------------------------------------------------------------------
-- 9) Expanded admin audit log: products, bundles + contents, coupons,
--    notifications, student suspension, Drive resources/sync runs, and
--    any settings table that exists live. Owner-only read (0023).
--    Metadata is whitelisted/redacted: no UTRs, payer phones, emails,
--    screenshots, file paths or Drive file IDs are stored.
-- ---------------------------------------------------------------------------
create table if not exists public.admin_audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references auth.users(id) on delete set null,
  actor_email text,
  actor_role text,
  action text not null,
  entity_type text not null,
  entity_id text not null,
  summary text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
alter table public.admin_audit_log
  add column if not exists actor_id uuid references auth.users(id)
    on delete set null,
  add column if not exists actor_email text,
  add column if not exists actor_role text,
  add column if not exists metadata jsonb not null default '{}'::jsonb,
  add column if not exists created_at timestamptz not null default now();
create index if not exists admin_audit_log_created_idx
  on public.admin_audit_log (created_at desc);
create index if not exists admin_audit_log_actor_idx
  on public.admin_audit_log (actor_id, created_at desc);
create index if not exists admin_audit_log_entity_idx
  on public.admin_audit_log (entity_type, entity_id, created_at desc);
alter table public.admin_audit_log enable row level security;
revoke all on table public.admin_audit_log from public, anon, authenticated;
grant select on table public.admin_audit_log to authenticated;
drop policy if exists "owner reads admin audit log" on public.admin_audit_log;
create policy "owner reads admin audit log" on public.admin_audit_log
  for select to authenticated using (public.is_owner());

-- Widen 0023's action/entity checks (superset, NOT VALID so any legacy
-- row can never fail this migration; new rows are still checked).
do $$
declare
  r record;
begin
  for r in
    select conname
      from pg_constraint
     where conrelid = 'public.admin_audit_log'::regclass
       and contype = 'c'
  loop
    execute format('alter table public.admin_audit_log drop constraint %I',
                   r.conname);
  end loop;
  alter table public.admin_audit_log
    add constraint admin_audit_log_actor_role_check
    check (actor_role is null or actor_role in ('admin', 'co_admin'))
    not valid;
  alter table public.admin_audit_log
    add constraint admin_audit_log_action_check
    check (action in (
      'payment_approved', 'payment_rejected',
      'co_admin_assigned', 'co_admin_reactivated', 'co_admin_removed',
      'co_admin_suspended', 'co_admin_unsuspended',
      'student_suspended', 'student_unsuspended',
      'product_created', 'product_updated', 'product_published',
      'product_unpublished', 'product_deleted',
      'bundle_created', 'bundle_updated', 'bundle_published',
      'bundle_unpublished', 'bundle_deleted', 'bundle_contents_changed',
      'coupon_created', 'coupon_updated', 'coupon_activated',
      'coupon_deactivated', 'coupon_deleted',
      'notification_sent', 'notification_updated', 'notification_deleted',
      'resource_created', 'resource_updated', 'resource_deleted',
      'drive_sync_created', 'drive_sync_updated', 'drive_sync_deleted',
      'settings_created', 'settings_updated', 'settings_deleted',
      'record_created', 'record_updated', 'record_deleted'
    )) not valid;
  alter table public.admin_audit_log
    add constraint admin_audit_log_entity_type_check
    check (entity_type in (
      'manual_payment', 'profile', 'product', 'products',
      'bundle', 'bundles', 'bundle_products',
      'coupon', 'coupons', 'notification', 'notifications',
      'resource', 'resources', 'sync_runs', 'drive_sync_runs',
      'site_settings', 'app_settings', 'settings', 'studyhub_settings'
    )) not valid;
end $$;

create or replace function public.write_admin_audit_log(
  p_action text,
  p_entity_type text,
  p_entity_id text,
  p_summary text,
  p_metadata jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor public.profiles%rowtype;
begin
  if auth.uid() is null then
    return;
  end if;
  select * into v_actor from public.profiles where id = auth.uid();
  if not found
     or coalesce(v_actor.suspended, false)
     or not ((v_actor.role = 'admin'
              and lower(v_actor.email) = 'studyhubowner@gmail.com')
             or v_actor.role = 'co_admin') then
    return;
  end if;
  insert into public.admin_audit_log (
    actor_id, actor_email, actor_role, action,
    entity_type, entity_id, summary, metadata)
  values (
    v_actor.id, lower(v_actor.email), v_actor.role,
    p_action, p_entity_type, coalesce(p_entity_id, 'unknown'),
    left(coalesce(p_summary, p_action), 300),
    coalesce(p_metadata, '{}'::jsonb));
end $$;
revoke all on function
  public.write_admin_audit_log(text, text, text, text, jsonb)
  from public, anon, authenticated;

-- Generic redacted audit trigger for catalogue/admin tables.
create or replace function public.audit_generic_admin_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE')
                      then to_jsonb(old) else '{}'::jsonb end;
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE')
                      then to_jsonb(new) else '{}'::jsonb end;
  v_row jsonb := case when tg_op = 'DELETE' then v_old else v_new end;
  v_entity_id text;
  v_action text;
  v_changed text[];
  v_safe jsonb := '{}'::jsonb;
  v_key text;
begin
  -- admin_save_bundle writes the bundle unpublished, replaces membership,
  -- then publishes, and writes one explicit audit entry for the whole
  -- save; do not flood the log with the intermediate rows.
  if tg_table_name in ('bundles', 'bundle_products')
     and coalesce(current_setting('studyhub.bundle_save', true), '') = '1' then
    return coalesce(new, old);
  end if;
  -- Membership rows removed by FK cascade when a bundle/product is deleted
  -- are covered by that deletion's own audit entry.
  if tg_table_name = 'bundle_products' and tg_op = 'DELETE'
     and pg_trigger_depth() > 1 then
    return old;
  end if;

  v_entity_id := coalesce(
    nullif(v_row->>'id', ''),
    nullif(v_row->>'code', ''),
    nullif(v_row->>'key', ''),
    nullif(v_row->>'slug', ''),
    case when v_row ? 'bundle_id' and v_row ? 'product_id'
         then (v_row->>'bundle_id') || ':' || (v_row->>'product_id') end,
    'unknown');

  select coalesce(array_agg(k order by k), '{}'::text[])
    into v_changed
    from (select jsonb_object_keys(v_old || v_new) as k) keys
   where (v_old->k) is distinct from (v_new->k);

  -- Whitelisted, non-sensitive fields only.
  foreach v_key in array array[
    'title', 'price', 'original_price', 'published', 'featured',
    'percent_off', 'applies_to', 'active', 'section', 'semester',
    'subject', 'status', 'source', 'found', 'added', 'updated',
    'skipped', 'recipient_id', 'bundle_id', 'product_id', 'key'
  ] loop
    if v_row ? v_key then
      v_safe := v_safe || jsonb_build_object(v_key, v_row->v_key);
    end if;
  end loop;
  if v_safe ? 'title' then
    v_safe := jsonb_set(v_safe, '{title}',
                        to_jsonb(left(v_safe->>'title', 160)));
  end if;

  v_action := case
    when tg_table_name = 'bundles' and tg_op = 'INSERT'
      then 'bundle_created'
    when tg_table_name = 'bundles' and tg_op = 'DELETE'
      then 'bundle_deleted'
    when tg_table_name = 'bundles'
         and coalesce((v_old->>'published')::boolean, false)
             is distinct from coalesce((v_new->>'published')::boolean, false)
      then case when coalesce((v_new->>'published')::boolean, false)
                then 'bundle_published' else 'bundle_unpublished' end
    when tg_table_name = 'bundles' then 'bundle_updated'
    when tg_table_name = 'bundle_products' then 'bundle_contents_changed'
    when tg_table_name = 'coupons' and tg_op = 'INSERT'
      then 'coupon_created'
    when tg_table_name = 'coupons' and tg_op = 'DELETE'
      then 'coupon_deleted'
    when tg_table_name = 'coupons'
         and coalesce((v_old->>'active')::boolean, false)
             is distinct from coalesce((v_new->>'active')::boolean, false)
      then case when coalesce((v_new->>'active')::boolean, false)
                then 'coupon_activated' else 'coupon_deactivated' end
    when tg_table_name = 'coupons' then 'coupon_updated'
    when tg_table_name = 'notifications' and tg_op = 'INSERT'
      then 'notification_sent'
    when tg_table_name = 'notifications' and tg_op = 'DELETE'
      then 'notification_deleted'
    when tg_table_name = 'notifications' then 'notification_updated'
    when tg_table_name = 'resources' and tg_op = 'INSERT'
      then 'resource_created'
    when tg_table_name = 'resources' and tg_op = 'DELETE'
      then 'resource_deleted'
    when tg_table_name = 'resources' then 'resource_updated'
    when tg_table_name in ('sync_runs', 'drive_sync_runs')
         and tg_op = 'INSERT' then 'drive_sync_created'
    when tg_table_name in ('sync_runs', 'drive_sync_runs')
         and tg_op = 'DELETE' then 'drive_sync_deleted'
    when tg_table_name in ('sync_runs', 'drive_sync_runs')
      then 'drive_sync_updated'
    when tg_table_name in ('site_settings', 'app_settings', 'settings',
                           'studyhub_settings')
         and tg_op = 'INSERT' then 'settings_created'
    when tg_table_name in ('site_settings', 'app_settings', 'settings',
                           'studyhub_settings')
         and tg_op = 'DELETE' then 'settings_deleted'
    when tg_table_name in ('site_settings', 'app_settings', 'settings',
                           'studyhub_settings')
      then 'settings_updated'
    when tg_op = 'INSERT' then 'record_created'
    when tg_op = 'DELETE' then 'record_deleted'
    else 'record_updated'
  end;

  perform public.write_admin_audit_log(
    v_action,
    tg_table_name,
    v_entity_id,
    replace(v_action, '_', ' ')
      || coalesce(': ' || left(nullif(v_row->>'title', ''), 120), ''),
    v_safe || jsonb_build_object(
      'operation', lower(tg_op),
      'changed_keys', to_jsonb(v_changed)));
  return coalesce(new, old);
end $$;
revoke all on function public.audit_generic_admin_change()
  from public, anon, authenticated;

do $$
declare
  t text;
begin
  foreach t in array array[
    'bundles', 'bundle_products', 'coupons', 'notifications',
    'resources', 'sync_runs', 'drive_sync_runs',
    'site_settings', 'app_settings', 'settings', 'studyhub_settings'
  ] loop
    if to_regclass('public.' || t) is not null then
      execute format(
        'drop trigger if exists audit_generic_admin_change on public.%I', t);
      execute format(
        'create trigger audit_generic_admin_change '
        || 'after insert or update or delete on public.%I '
        || 'for each row execute function '
        || 'public.audit_generic_admin_change()', t);
    end if;
  end loop;
end $$;

-- Products: create/update/publish/unpublish/delete (expands 0023, which
-- only logged publish/unpublish/delete).
create or replace function public.audit_product_publish_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_action text;
  v_row public.products%rowtype;
  v_changed text[];
begin
  if tg_op = 'DELETE' then
    v_action := 'product_deleted';
    v_row := old;
  elsif tg_op = 'INSERT' then
    v_action := case when coalesce(new.published, false)
                     then 'product_published' else 'product_created' end;
    v_row := new;
  elsif coalesce(old.published, false)
        is distinct from coalesce(new.published, false) then
    v_action := case when coalesce(new.published, false)
                     then 'product_published' else 'product_unpublished' end;
    v_row := new;
  else
    v_action := 'product_updated';
    v_row := new;
    select coalesce(array_agg(k order by k), '{}'::text[])
      into v_changed
      from (select jsonb_object_keys(to_jsonb(old) || to_jsonb(new)) as k) keys
     where (to_jsonb(old)->k) is distinct from (to_jsonb(new)->k);
  end if;
  perform public.write_admin_audit_log(
    v_action, 'product', v_row.id,
    replace(v_action, '_', ' ') || ': '
      || left(coalesce(v_row.title, v_row.id), 160),
    jsonb_build_object(
      'title', left(coalesce(v_row.title, ''), 160),
      'price_rupees', v_row.price,
      'published', coalesce(v_row.published, false),
      'changed_keys', to_jsonb(coalesce(v_changed, '{}'::text[]))));
  return coalesce(new, old);
end $$;
drop trigger if exists audit_product_publish_delete on public.products;
create trigger audit_product_publish_delete
  after insert or update or delete on public.products
  for each row execute function public.audit_product_publish_delete();
revoke all on function public.audit_product_publish_delete()
  from public, anon, authenticated;

-- Co-admin role changes (0023) + student/co-admin suspension.
create or replace function public.audit_co_admin_role_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_action text;
  v_summary text;
begin
  if old.role = 'student' and new.role = 'co_admin'
     and not (coalesce(old.suspended, false)
              and not coalesce(new.suspended, false)) then
    v_action := 'co_admin_assigned';
    v_summary := 'Co-admin assigned';
  elsif old.role = 'co_admin' and new.role = 'co_admin'
        and coalesce(old.suspended, false)
        and not coalesce(new.suspended, false) then
    v_action := 'co_admin_reactivated';
    v_summary := 'Suspended co-admin reactivated';
  elsif old.role = 'co_admin' and new.role = 'student' then
    v_action := 'co_admin_removed';
    v_summary := 'Co-admin removed';
  elsif coalesce(old.suspended, false)
        is distinct from coalesce(new.suspended, false)
        and new.role in ('student', 'co_admin') then
    v_action := new.role || case when coalesce(new.suspended, false)
                                 then '_suspended' else '_unsuspended' end;
    v_summary := case when new.role = 'co_admin'
                      then 'Co-admin ' else 'Student ' end
                 || case when coalesce(new.suspended, false)
                         then 'suspended' else 'unsuspended' end;
  else
    return new;
  end if;
  perform public.write_admin_audit_log(
    v_action, 'profile', new.id::text, v_summary,
    jsonb_build_object(
      'previous_role', old.role, 'new_role', new.role,
      'previous_suspended', coalesce(old.suspended, false),
      'new_suspended', coalesce(new.suspended, false)));
  return new;
end $$;
drop trigger if exists audit_co_admin_role_change on public.profiles;
create trigger audit_co_admin_role_change
  after update of role, suspended on public.profiles
  for each row execute function public.audit_co_admin_role_change();
revoke all on function public.audit_co_admin_role_change()
  from public, anon, authenticated;

-- Manual payment review audit (re-asserted from 0023 in case it is missing;
-- metadata deliberately excludes UTR/phone/screenshot).
create or replace function public.audit_manual_payment_review()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.status = 'pending' and new.status in ('approved', 'rejected') then
    perform public.write_admin_audit_log(
      case when new.status = 'approved'
           then 'payment_approved' else 'payment_rejected' end,
      'manual_payment', new.id::text,
      case when new.status = 'approved'
           then 'Manual payment approved' else 'Manual payment rejected' end,
      jsonb_build_object(
        'order_id', new.order_id,
        'student_id', new.user_id,
        'amount_rupees', new.amount,
        'previous_status', old.status,
        'new_status', new.status));
  end if;
  return new;
end $$;
drop trigger if exists audit_manual_payment_review on public.manual_payments;
create trigger audit_manual_payment_review
  after update of status on public.manual_payments
  for each row execute function public.audit_manual_payment_review();
revoke all on function public.audit_manual_payment_review()
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 10) EXECUTE grants: authenticated only; every RPC checks its caller.
-- ---------------------------------------------------------------------------
do $$
declare
  sig text;
begin
  foreach sig in array array[
    'public.is_owner()',
    'public.is_co_admin()',
    'public.is_admin()',
    'public.current_user_is_suspended()',
    'public.is_active_student()',
    'public.is_active_student(uuid)',
    'public.has_purchased_product(text)',
    'public.can_view_paid_product(text)',
    'public.my_purchased_product_ids()',
    'public.quote_cart(text[],text)',
    'public.submit_manual_payment(text[],text,text,text,text,text)',
    'public.review_manual_payment(uuid,boolean)',
    'public.review_manual_payment(uuid,boolean,text)',
    'public.admin_list_manual_payments(text,integer,integer)',
    'public.my_manual_payments()',
    'public.admin_validate_bundles()',
    'public.admin_save_bundle(jsonb,text[],boolean)',
    'public.admin_list_doubts(integer,integer,text,boolean)',
    'public.admin_moderate_doubt(uuid,boolean,boolean,text)',
    'public.resource_counts()',
    'public.admin_resource_duplicates(integer)',
    'public.normalize_resource_section(text)',
    'public.normalize_resource_text(text)',
    'public.resource_dedupe_key(text,text,text,integer,text,text,text)'
  ] loop
    if to_regprocedure(sig) is not null then
      execute format('revoke all on function %s from public, anon', sig);
      execute format('grant execute on function %s to authenticated', sig);
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';

-- Verification after running (read-only examples):
--   select to_regprocedure('public.quote_cart(text[],text)'),
--          to_regprocedure('public.admin_list_manual_payments(text,integer,integer)'),
--          to_regprocedure('public.resource_counts()'),
--          to_regprocedure('public.can_view_paid_product(text)');
--   -- Expected: four signatures, none null.
--
--   select public.quote_cart(array[]::text[], null);
--   -- As a logged-in student: purchasable=false, blocker cart_empty.
--
--   select * from public.admin_validate_bundles();
--   -- Admin only. Fix every bundle with valid=false before selling it
--   -- (especially bundle_count_mismatch / contents_file_not_ready).
--
--   select policyname, cmd, qual, with_check from pg_policies
--    where schemaname = 'public'
--      and tablename in ('messages', 'manual_payments', 'orders')
--    order by tablename, policyname;
--   -- Expected: no is_admin() read policy; owner/own-row only.
--
--   select has_column_privilege(
--            'authenticated', 'public.products', 'file_path', 'SELECT');
--   -- Expected: false (paid files stay Locked; unchanged by this file).
