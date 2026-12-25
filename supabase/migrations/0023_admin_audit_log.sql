-- StudyHub Admin Panel security policy support: owner-only audit log.
-- Run AFTER 0022_privacy_hardening.sql. Safe to re-run.
--
-- Logged actions (only when an authenticated website user performs them):
--   * manual payment approved / rejected
--   * co-admin assigned / reactivated / removed
--   * product published / unpublished / deleted
-- The log deliberately excludes UTRs, payer phone numbers, payment
-- screenshots, file paths and student email addresses.

create table if not exists public.admin_audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references auth.users(id) on delete set null,
  actor_email text,
  actor_role text check (actor_role in ('admin', 'co_admin')),
  action text not null check (action in (
    'payment_approved',
    'payment_rejected',
    'co_admin_assigned',
    'co_admin_reactivated',
    'co_admin_removed',
    'product_published',
    'product_unpublished',
    'product_deleted'
  )),
  entity_type text not null check (entity_type in ('manual_payment', 'profile', 'product')),
  entity_id text not null,
  summary text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists admin_audit_log_created_idx
  on public.admin_audit_log (created_at desc);
create index if not exists admin_audit_log_actor_idx
  on public.admin_audit_log (actor_id, created_at desc);
create index if not exists admin_audit_log_entity_idx
  on public.admin_audit_log (entity_type, entity_id, created_at desc);

alter table public.admin_audit_log enable row level security;

-- No direct client writes, updates or deletes. Triggers below write rows;
-- only the owner can read them, including through the RPC at the end.
revoke all on table public.admin_audit_log from public, anon, authenticated;
grant select on table public.admin_audit_log to authenticated;

drop policy if exists "owner reads admin audit log" on public.admin_audit_log;
create policy "owner reads admin audit log"
  on public.admin_audit_log
  for select
  to authenticated
  using (public.is_owner());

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
  -- Database maintenance / service-role work has no website actor and is
  -- not represented as an admin-panel action.
  if auth.uid() is null then
    return;
  end if;

  select * into v_actor
    from public.profiles
   where id = auth.uid();

  -- Only owner/co-admin website actions belong in this log. This also stops
  -- a student-triggered catalogue/payment state change (if one ever became
  -- possible through another bug) from being mislabelled as an admin action.
  if not found
     or coalesce(v_actor.suspended, false)
     or not (
       (v_actor.role = 'admin'
        and lower(v_actor.email) = 'studyhubowner@gmail.com')
       or v_actor.role = 'co_admin'
     ) then
    return;
  end if;

  insert into public.admin_audit_log (
    actor_id, actor_email, actor_role, action,
    entity_type, entity_id, summary, metadata
  ) values (
    v_actor.id,
    lower(v_actor.email),
    v_actor.role,
    p_action,
    p_entity_type,
    p_entity_id,
    left(p_summary, 300),
    coalesce(p_metadata, '{}'::jsonb)
  );
end;
$$;

revoke all on function public.write_admin_audit_log(text, text, text, text, jsonb)
  from public, anon, authenticated;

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
      'manual_payment',
      new.id::text,
      case when new.status = 'approved'
        then 'Manual payment approved' else 'Manual payment rejected' end,
      jsonb_build_object(
        'order_id', new.order_id,
        'student_id', new.user_id,
        'amount_rupees', new.amount,
        'previous_status', old.status,
        'new_status', new.status
      )
    );
  end if;
  return new;
end;
$$;

drop trigger if exists audit_manual_payment_review on public.manual_payments;
create trigger audit_manual_payment_review
  after update of status on public.manual_payments
  for each row execute function public.audit_manual_payment_review();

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
  if old.role = 'student' and new.role = 'co_admin' then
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
  else
    return new;
  end if;

  perform public.write_admin_audit_log(
    v_action,
    'profile',
    new.id::text,
    v_summary,
    jsonb_build_object(
      'previous_role', old.role,
      'new_role', new.role,
      'previous_suspended', coalesce(old.suspended, false),
      'new_suspended', coalesce(new.suspended, false)
    )
  );
  return new;
end;
$$;

drop trigger if exists audit_co_admin_role_change on public.profiles;
create trigger audit_co_admin_role_change
  after update of role, suspended on public.profiles
  for each row execute function public.audit_co_admin_role_change();

create or replace function public.audit_product_publish_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if coalesce(new.published, false) then
      perform public.write_admin_audit_log(
        'product_published',
        'product',
        new.id,
        'Product published: ' || left(coalesce(new.title, new.id), 160),
        jsonb_build_object(
          'title', left(coalesce(new.title, ''), 160),
          'price_rupees', new.price,
          'published', true
        )
      );
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if coalesce(old.published, false) is distinct from coalesce(new.published, false) then
      perform public.write_admin_audit_log(
        case when coalesce(new.published, false)
          then 'product_published' else 'product_unpublished' end,
        'product',
        new.id,
        case when coalesce(new.published, false)
          then 'Product published: ' else 'Product unpublished: ' end
          || left(coalesce(new.title, new.id), 160),
        jsonb_build_object(
          'title', left(coalesce(new.title, ''), 160),
          'price_rupees', new.price,
          'previous_published', coalesce(old.published, false),
          'published', coalesce(new.published, false)
        )
      );
    end if;
    return new;
  end if;

  perform public.write_admin_audit_log(
    'product_deleted',
    'product',
    old.id,
    'Product deleted: ' || left(coalesce(old.title, old.id), 160),
    jsonb_build_object(
      'title', left(coalesce(old.title, ''), 160),
      'price_rupees', old.price,
      'published', coalesce(old.published, false)
    )
  );
  return old;
end;
$$;

drop trigger if exists audit_product_publish_delete on public.products;
create trigger audit_product_publish_delete
  after insert or update of published or delete on public.products
  for each row execute function public.audit_product_publish_delete();

revoke all on function public.audit_manual_payment_review()
  from public, anon, authenticated;
revoke all on function public.audit_co_admin_role_change()
  from public, anon, authenticated;
revoke all on function public.audit_product_publish_delete()
  from public, anon, authenticated;

-- Owner-only read path used by Admin -> Security. Co-admins can read the
-- policy in the UI but cannot read the audit log or change security rules.
create or replace function public.admin_audit_log_recent(p_limit integer default 100)
returns table (
  id uuid,
  actor_id uuid,
  actor_email text,
  actor_role text,
  action text,
  entity_type text,
  entity_id text,
  summary text,
  metadata jsonb,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_owner() then
    raise exception 'Only the owner can view the admin audit log.';
  end if;

  return query
    select l.id, l.actor_id, l.actor_email, l.actor_role, l.action,
           l.entity_type, l.entity_id, l.summary, l.metadata, l.created_at
      from public.admin_audit_log l
     order by l.created_at desc
     limit least(greatest(coalesce(p_limit, 100), 1), 200);
end;
$$;

revoke all on function public.admin_audit_log_recent(integer)
  from public, anon;
grant execute on function public.admin_audit_log_recent(integer)
  to authenticated;
