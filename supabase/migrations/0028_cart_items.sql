-- 0028: per-account cart persistence (public.cart_items).
-- The frontend syncs the cart here so it survives sign-out/sign-in and
-- follows the student across devices. item_id is a product OR bundle id
-- (both text), so there is deliberately no foreign key to one table;
-- the server quote_cart check remains the authority on purchasability.
-- Safe to re-run: creates the table only if missing (live already has
-- it), then re-asserts columns, index, RLS and grants.

create table if not exists public.cart_items (
  user_id uuid not null references auth.users(id) on delete cascade,
  item_id text not null check (char_length(item_id) between 1 and 200),
  created_at timestamptz not null default now(),
  primary key (user_id, item_id)
);

-- If the live table predates this migration, add any missing columns.
alter table public.cart_items add column if not exists created_at timestamptz not null default now();

create index if not exists cart_items_user_idx on public.cart_items (user_id);
-- Existing live table may have a surrogate id primary key; frontend upsert
-- needs a unique (user_id, item_id) target either way.
create unique index if not exists cart_items_user_item_uidx on public.cart_items (user_id, item_id);

alter table public.cart_items enable row level security;

-- Own rows only: a student can read/write exactly their own cart.
-- No admin/co-admin access: carts are private student data.
drop policy if exists cart_items_own_select on public.cart_items;
create policy cart_items_own_select on public.cart_items
  for select to authenticated
  using (user_id = auth.uid());

drop policy if exists cart_items_own_insert on public.cart_items;
create policy cart_items_own_insert on public.cart_items
  for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists cart_items_own_update on public.cart_items;
create policy cart_items_own_update on public.cart_items
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists cart_items_own_delete on public.cart_items;
create policy cart_items_own_delete on public.cart_items
  for delete to authenticated
  using (user_id = auth.uid());

-- Grants: authenticated only, nothing for anon/public.
revoke all on public.cart_items from public;
revoke all on public.cart_items from anon;
revoke all on public.cart_items from authenticated;
grant select, insert, update, delete on public.cart_items to authenticated;

notify pgrst, 'reload schema';
