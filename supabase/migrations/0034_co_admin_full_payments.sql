-- 0034_co_admin_full_payments.sql
-- Owner decision (2026-12-27): co-admins see full Payments data like the
-- owner -- buyer name/email, payer name/phone, full UTR and the payment
-- screenshot. Previously admin_list_manual_payments masked those fields
-- for co-admins and storage blocked co-admin reads of payment-proofs.
-- Unchanged owner-only: Team (assign/remove co-admins), support
-- Messages, payment CSV export (frontend), audit log / security settings.
-- Students still cannot call this RPC (is_admin gate) and direct
-- orders/manual_payments table reads stay owner/own-row only.
begin;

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
               'studentEmail', coalesce(pr.email, o.email),
               'amount', mp.amount,
               'utr', mp.utr,
               'utrLast4', right(mp.utr, 4),
               'screenshotPath', mp.screenshot_path,
               'screenshotAvailable', mp.screenshot_path is not null,
               'payerName', mp.payer_name,
               'payerPhone', mp.payer_phone,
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

revoke all on function public.admin_list_manual_payments(text, integer, integer)
  from public, anon;
grant execute on function public.admin_list_manual_payments(text, integer, integer)
  to authenticated;

-- Payment screenshots: student reads own folder; owner AND co-admin read
-- for review. Only the owner keeps full (insert/update/delete) control.
do $$
begin
  if to_regclass('storage.objects') is not null then
    drop policy if exists "student or owner read payment proof" on storage.objects;
    create policy "student or admin read payment proof" on storage.objects
      for select to authenticated
      using (
        bucket_id = 'payment-proofs'
        and ((storage.foldername(name))[1] = auth.uid()::text
             or public.is_admin()));
  end if;
end $$;

commit;

notify pgrst, 'reload schema';
