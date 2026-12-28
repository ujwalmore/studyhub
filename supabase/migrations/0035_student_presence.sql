-- 0035_student_presence.sql
-- Owner request (2026-12-28): in Admin -> Students, show Online when a
-- student is using StudyHub and Offline + last seen when they are not.
-- Owner and co-admin both see it (same Students list access as today).
--
-- How it works:
--   * profiles.last_seen_at persists the last heartbeat per account
--     (presence_heartbeats rows are cleaned after 10 minutes, so they
--     cannot answer "last seen yesterday").
--   * The existing presence_heartbeat RPC (called every 30s while a
--     signed-in student has the site open) also stamps
--     profiles.last_seen_at for auth.uid(). No new client call needed.
--   * Online in the UI = last_seen_at within the last 2 minutes.
--   * Students cannot set last_seen_at themselves: no UPDATE grant on
--     the column; only the security-definer heartbeat writes it, and
--     only for the caller's own account.
begin;

alter table public.profiles
  add column if not exists last_seen_at timestamptz;

create index if not exists profiles_last_seen_idx
  on public.profiles (last_seen_at desc nulls last);

-- Backfill from any heartbeat rows still around.
update public.profiles p
   set last_seen_at = h.last_seen
  from (
    select user_id, max(last_seen) as last_seen
      from public.presence_heartbeats
     where user_id is not null
     group by user_id
  ) h
 where p.id = h.user_id
   and (p.last_seen_at is null or p.last_seen_at < h.last_seen);

-- Guard: a heartbeat-only update (only last_seen_at changes) must not
-- run the name/phone normalisation, so a legacy profile row can never
-- break presence. All other rules identical to 0033.
create or replace function public.guard_profile_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner_role_rpc boolean :=
    coalesce(current_setting('studyhub.owner_role_rpc', true), '') = '1'
    and public.is_owner();
  v_is_owner_row boolean :=
    lower(coalesce(old.email, '')) = 'studyhubowner@gmail.com'
    or lower(coalesce(new.email, '')) = 'studyhubowner@gmail.com';
begin
  if auth.uid() is not null then
    -- Presence heartbeat: only last_seen_at changed, nothing else.
    if new.id is not distinct from old.id
       and new.email is not distinct from old.email
       and new.role is not distinct from old.role
       and new.suspended is not distinct from old.suspended
       and new.full_name is not distinct from old.full_name
       and new.phone is not distinct from old.phone then
      return new;
    end if;

    if new.id is distinct from old.id
       or new.email is distinct from old.email
       or new.created_at is distinct from old.created_at then
      raise exception 'Protected profile fields cannot be changed from the website.';
    end if;

    if new.role is distinct from old.role then
      if not v_owner_role_rpc
         or v_is_owner_row
         or new.role not in ('co_admin', 'student') then
        raise exception 'Only the owner can assign or remove a co-admin.';
      end if;
    end if;

    if new.suspended is distinct from old.suspended then
      if not (
           v_owner_role_rpc
           and not v_is_owner_row
           and new.role = 'co_admin'
           and new.suspended = false
         ) then
        if not public.is_admin() then
          raise exception 'Only an admin can suspend or unsuspend a student.';
        end if;
        if v_is_owner_row
           or old.role in ('admin', 'co_admin') then
          raise exception 'Owner and co-admin accounts cannot be suspended.';
        end if;
      end if;
    end if;

    if new.full_name is not null then
      new.full_name := regexp_replace(btrim(new.full_name), '\s+', ' ', 'g');
      if char_length(new.full_name) < 2 then
        raise exception 'Please enter your full name (at least 2 characters).';
      end if;
    end if;
    if new.phone is not null then
      new.phone := regexp_replace(new.phone, '[\s-]', '', 'g');
      if new.phone ~ '^91[6-9][0-9]{9}$' then
        new.phone := '+' || new.phone;
      elsif new.phone ~ '^[6-9][0-9]{9}$' then
        new.phone := '+91' || new.phone;
      end if;
      if new.phone !~ '^\+91[6-9][0-9]{9}$' then
        raise exception 'Please enter a valid 10-digit Indian mobile / WhatsApp number.';
      end if;
    end if;
    new.course :=
      nullif(regexp_replace(btrim(coalesce(new.course, '')), '\s+', ' ', 'g'), '');
    new.university :=
      nullif(regexp_replace(btrim(coalesce(new.university, '')), '\s+', ' ', 'g'), '');
    new.avatar_url := nullif(btrim(coalesce(new.avatar_url, '')), '');
  end if;
  return new;
end $$;

-- Heartbeat: same behaviour as 0008, plus stamp the caller's profile.
create or replace function public.presence_heartbeat(p_visitor_id text)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  if p_visitor_id is null or char_length(p_visitor_id) not between 8 and 100 then
    raise exception 'Invalid visitor id';
  end if;
  insert into public.presence_heartbeats (visitor_id, user_id, last_seen)
  values (p_visitor_id, auth.uid(), now())
  on conflict (visitor_id) do update
    set user_id = excluded.user_id, last_seen = now();
  if auth.uid() is not null then
    update public.profiles
       set last_seen_at = now()
     where id = auth.uid();
  end if;
  delete from public.presence_heartbeats
   where last_seen < now() - interval '10 minutes';
  select count(*)::integer into v_count
    from public.presence_heartbeats
   where last_seen > now() - interval '90 seconds';
  return greatest(v_count, 1);
end $$;

revoke all on function public.presence_heartbeat(text) from public;
grant execute on function public.presence_heartbeat(text) to anon, authenticated;

commit;

notify pgrst, 'reload schema';
