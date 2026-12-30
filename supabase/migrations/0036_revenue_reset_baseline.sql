-- 0036_revenue_reset_baseline.sql
-- Owner-requested revenue reset (2026-12-30 ~16:02 IST): show Approved
-- revenue as ₹0 in admin AND co-admin panels, keep every order/payment/
-- purchase record untouched, and count only revenue approved/paid AFTER
-- the reset moment. Orders count, pending payments and all other stats
-- are unchanged.
--
-- The baseline lives server-side in public.admin_settings so both panels
-- (which share admin_dashboard_stats(); is_admin() covers owner and
-- co-admin) always agree. To reset again later, update the
-- 'revenue_reset_at' value to the new reset time.

create table if not exists public.admin_settings (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);

alter table public.admin_settings enable row level security;
-- No client policies: only security-definer RPCs / service role read this.
revoke all on public.admin_settings from public, anon, authenticated;

insert into public.admin_settings (key, value)
values ('revenue_reset_at', '2026-12-30T10:32:00Z')  -- 2026-12-30 16:02 IST
on conflict (key) do update
  set value = excluded.value, updated_at = now();

-- Same as the 0017 definition, except revenue only counts manual payments
-- approved (reviewed_at, falling back to created_at) and other paid orders
-- paid (paid_at, falling back to created_at) after the reset baseline.
create or replace function public.admin_dashboard_stats()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_reset_at timestamptz := '2026-12-30T10:32:00Z'::timestamptz;
  v_manual_revenue numeric := 0;
  v_other_paid_revenue numeric := 0;
  v_resources jsonb := '{}'::jsonb;
begin
  if not public.is_admin() then raise exception 'Only an admin can view dashboard statistics'; end if;
  select coalesce(nullif(value, '')::timestamptz, v_reset_at) into v_reset_at
    from public.admin_settings where key = 'revenue_reset_at';
  select coalesce(sum(amount), 0) into v_manual_revenue
    from public.manual_payments
   where status = 'approved'
     and coalesce(reviewed_at, created_at) > v_reset_at;
  select coalesce(sum(o.amount_paise), 0) / 100.0 into v_other_paid_revenue
    from public.orders o
   where o.status = 'paid'
     and coalesce(o.paid_at, o.created_at) > v_reset_at
     and not exists (select 1 from public.manual_payments mp where mp.order_id = o.id and mp.status = 'approved');
  select coalesce(jsonb_object_agg(section, total), '{}'::jsonb) into v_resources
    from (select section, count(*)::bigint as total from public.resources group by section) counts;
  return jsonb_build_object(
    'revenueApproved', v_manual_revenue + v_other_paid_revenue,
    'manualRevenueApproved', v_manual_revenue,
    'otherPaidRevenue', v_other_paid_revenue,
    'revenueResetAt', v_reset_at,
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

revoke all on function public.admin_dashboard_stats() from public, anon;
grant execute on function public.admin_dashboard_stats() to authenticated;

notify pgrst, 'reload schema';
