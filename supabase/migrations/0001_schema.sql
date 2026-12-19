-- StudyHub production schema — run in Supabase SQL Editor (or supabase db push)
create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  role text not null default 'student' check (role in ('student','admin')),
  suspended boolean not null default false,
  created_at timestamptz not null default now()
);

-- Only the owner email can ever be admin. Enforced again by trigger below.
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin'
      and lower(email) = 'studyhubowner@gmail.com'
  );
$$;

create or replace function public.guard_admin_role()
returns trigger language plpgsql as $$
begin
  if new.role = 'admin' and lower(new.email) <> 'studyhubowner@gmail.com' then
    raise exception 'Only studyhubowner@gmail.com can be admin';
  end if;
  return new;
end $$;
drop trigger if exists guard_admin_role on public.profiles;
create trigger guard_admin_role before insert or update on public.profiles
  for each row execute function public.guard_admin_role();

-- Auto-create a student profile on sign-up; owner email becomes admin.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, role)
  values (new.id, new.email,
          case when lower(new.email) = 'studyhubowner@gmail.com' then 'admin' else 'student' end)
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

create table if not exists public.products (
  id text primary key,
  slug text unique not null,
  title text not null,
  description text default '',
  board text check (board in ('MSBTE','DBATU')),
  department text default '',
  semester int,
  type text default 'Notes',
  price int not null check (price >= 0),            -- rupees
  original_price int,
  rating numeric(2,1) default 4.9,
  sales int default 0,
  emoji text default '📚',
  gradient text default 'from-pink-400 via-violet-500 to-blue-500',
  cover_path text,                                   -- public 'covers' bucket
  file_path text,                                    -- private 'product-files' bucket
  published boolean not null default true,
  featured boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.bundles (
  id text primary key,
  title text not null,
  semester int,
  price int not null check (price >= 0),
  original_price int,
  emoji text default '🎒',
  gradient text default 'from-pink-400 via-violet-500 to-blue-500',
  published boolean not null default true
);

create table if not exists public.bundle_products (
  bundle_id text references public.bundles(id) on delete cascade,
  product_id text references public.products(id) on delete cascade,
  primary key (bundle_id, product_id)
);

create table if not exists public.coupons (
  code text primary key,
  percent_off int not null check (percent_off between 1 and 90),
  applies_to text not null default 'bundles' check (applies_to in ('bundles','all')),
  active boolean not null default true
);

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id),
  email text not null,
  amount_paise int not null check (amount_paise >= 0),
  coupon text,
  status text not null default 'created'
    check (status in ('created','paid','failed','cancelled','refunded')),
  razorpay_order_id text unique,
  razorpay_payment_id text unique,
  created_at timestamptz not null default now(),
  paid_at timestamptz
);

create table if not exists public.order_items (
  order_id uuid references public.orders(id) on delete cascade,
  item_id text not null,                 -- product or bundle id
  item_kind text not null check (item_kind in ('product','bundle')),
  price int not null,                    -- rupees, snapshot at order time
  primary key (order_id, item_id)
);

-- Access grant: one row per product the buyer may view (bundles expand).
create table if not exists public.purchases (
  user_id uuid references auth.users(id) on delete cascade,
  product_id text references public.products(id) on delete cascade,
  order_id uuid references public.orders(id),
  created_at timestamptz not null default now(),
  primary key (user_id, product_id)
);

create table if not exists public.resources (
  id uuid primary key default gen_random_uuid(),
  drive_file_id text unique not null,    -- de-duplication key for Drive sync
  section text not null check (section in ('pyq','notes','micro')),
  title text not null,
  department text default '',
  board text default '',
  academic_year text default '',
  session text default '',               -- Summer / Winter
  semester int,
  subject text default '',
  unit text default '',
  mime_type text default '',
  size_bytes bigint,
  published boolean not null default true,
  synced_at timestamptz not null default now()
);
create index if not exists resources_section_idx on public.resources(section, semester, subject);
create index if not exists resources_search_idx on public.resources using gin (to_tsvector('simple', title || ' ' || subject || ' ' || coalesce(session,'') || ' ' || coalesce(academic_year,'')));

create table if not exists public.sync_runs (
  id uuid primary key default gen_random_uuid(),
  source text not null,
  found int default 0, added int default 0, updated int default 0, skipped int default 0,
  error text,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  name text, email text, body text not null,
  created_at timestamptz not null default now()
);

-- ---------- Row Level Security ----------
alter table public.profiles enable row level security;
alter table public.products enable row level security;
alter table public.bundles enable row level security;
alter table public.bundle_products enable row level security;
alter table public.coupons enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.purchases enable row level security;
alter table public.resources enable row level security;
alter table public.sync_runs enable row level security;
alter table public.messages enable row level security;

create policy "own profile read" on public.profiles for select using (id = auth.uid() or public.is_admin());
create policy "admin profiles" on public.profiles for all using (public.is_admin()) with check (public.is_admin());

create policy "published products read" on public.products for select using (published or public.is_admin());
create policy "admin products" on public.products for all using (public.is_admin()) with check (public.is_admin());
create policy "published bundles read" on public.bundles for select using (published or public.is_admin());
create policy "admin bundles" on public.bundles for all using (public.is_admin()) with check (public.is_admin());
create policy "bundle products read" on public.bundle_products for select using (true);
create policy "admin bundle products" on public.bundle_products for all using (public.is_admin()) with check (public.is_admin());
create policy "active coupons read" on public.coupons for select using (active or public.is_admin());
create policy "admin coupons" on public.coupons for all using (public.is_admin()) with check (public.is_admin());

-- Orders/purchases are written ONLY by Edge Functions (service role bypasses
-- RLS). Students can read their own; nobody can forge a purchase from client.
create policy "own orders read" on public.orders for select using (user_id = auth.uid() or public.is_admin());
create policy "own order items read" on public.order_items for select
  using (exists (select 1 from public.orders o where o.id = order_id and (o.user_id = auth.uid() or public.is_admin())));
create policy "own purchases read" on public.purchases for select using (user_id = auth.uid() or public.is_admin());

create policy "published resources read" on public.resources for select using (published or public.is_admin());
create policy "admin resources" on public.resources for all using (public.is_admin()) with check (public.is_admin());
create policy "admin sync runs" on public.sync_runs for all using (public.is_admin()) with check (public.is_admin());
create policy "anyone can message" on public.messages for insert with check (true);
create policy "admin messages" on public.messages for select using (public.is_admin());

-- ---------- Storage buckets ----------
-- covers: public read (product cover images)
-- product-files: PRIVATE — no public policy; access only via short-lived
-- signed URLs minted by the get-view-url Edge Function after a purchase
-- check. Students never receive a permanent file URL.
insert into storage.buckets (id, name, public) values
  ('covers','covers',true),
  ('product-files','product-files',false)
on conflict (id) do nothing;

create policy "covers public read" on storage.objects for select
  using (bucket_id = 'covers');
create policy "admin covers write" on storage.objects for all
  using (bucket_id = 'covers' and public.is_admin())
  with check (bucket_id = 'covers' and public.is_admin());
create policy "admin product files" on storage.objects for all
  using (bucket_id = 'product-files' and public.is_admin())
  with check (bucket_id = 'product-files' and public.is_admin());
-- NOTE: deliberately no student SELECT policy on product-files. The viewer
-- Edge Function (service role) verifies the purchase, then returns a
-- 60-second signed URL; the app overlays the buyer-email watermark and
-- blocks save/print. For stronger protection, render PDF pages to images
-- server-side (see docs/VIEWER.md).
