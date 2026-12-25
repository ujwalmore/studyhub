-- StudyHub: expose only whether a paid product file exists (never its path),
-- clear legacy fake rating/sales values, and re-assert the owner audit RPC.
-- Run after 0025. Idempotent; paid files remain Locked.

do $$
begin
  if to_regclass('public.products') is not null
     and exists (
       select 1 from information_schema.columns
        where table_schema = 'public' and table_name = 'products'
          and column_name = 'file_path'
     )
     and not exists (
       select 1 from information_schema.columns
        where table_schema = 'public' and table_name = 'products'
          and column_name = 'file_ready'
     ) then
    alter table public.products
      add column file_ready boolean
      generated always as (
        nullif(btrim(coalesce(file_path, '')), '') is not null
      ) stored;
  end if;
end $$;

do $$
begin
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'products'
       and column_name = 'file_ready'
  ) then
    grant select (file_ready) on public.products to authenticated;
    revoke select (file_path) on public.products from public, anon, authenticated;
  end if;
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'products'
       and column_name = 'rating'
  ) then
    update public.products set rating = 0 where coalesce(rating, 0) <> 0;
  end if;
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'products'
       and column_name = 'sales'
  ) then
    update public.products set sales = 0 where coalesce(sales, 0) <> 0;
  end if;
end $$;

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

revoke all on function public.admin_audit_log_recent(integer) from public, anon;
grant execute on function public.admin_audit_log_recent(integer) to authenticated;

notify pgrst, 'reload schema';
