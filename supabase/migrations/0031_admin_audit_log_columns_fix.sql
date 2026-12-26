-- 0031: live admin_audit_log lacked summary (and possibly other
-- columns the audit triggers/RPC expect), aborting payment review.
begin;

alter table public.admin_audit_log
  add column if not exists actor_id uuid,
  add column if not exists actor_email text,
  add column if not exists actor_role text,
  add column if not exists entity_type text,
  add column if not exists entity_id text,
  add column if not exists summary text,
  add column if not exists metadata jsonb not null default '{}'::jsonb,
  add column if not exists created_at timestamptz not null default now();

update public.admin_audit_log
set entity_type = coalesce(entity_type, 'record'),
    entity_id = coalesce(entity_id, id::text),
    summary = coalesce(summary, action),
    metadata = coalesce(metadata, '{}'::jsonb),
    created_at = coalesce(created_at, now())
where entity_type is null or entity_id is null or summary is null
   or metadata is null or created_at is null;

alter table public.admin_audit_log
  alter column entity_type set default 'record',
  alter column entity_type set not null,
  alter column entity_id set default '',
  alter column entity_id set not null,
  alter column summary set default '',
  alter column summary set not null;

commit;
