-- StudyHub: user profile photo upload.
-- Run after 0020. Safe to re-run. No rows are deleted.
--
-- Photos are center-cropped/resized to 512x512 WebP in the browser and
-- stored at avatars/<auth-user-id>/avatar-<timestamp>.webp. The bucket is
-- public-read (profile photos appear on Home/Profile/Doubts), but only the
-- owner of a folder can insert/update/delete objects inside it. Admins can
-- manage all avatar objects for moderation/support.

alter table public.profiles
  add column if not exists avatar_url text;

alter table public.profiles
  drop constraint if exists profiles_avatar_url_check;
alter table public.profiles
  add constraint profiles_avatar_url_check
  check (avatar_url is null or (avatar_url ~* '^https://' and char_length(avatar_url) <= 500));

-- Students may update only their own safe profile columns (RLS below also
-- restricts the row). avatar_url is included for photo upload/removal.
alter table public.profiles enable row level security;
revoke all on public.profiles from anon;
revoke insert, update, delete on public.profiles from authenticated;
grant select on public.profiles to authenticated;
grant update (full_name, phone, course, university, avatar_url, referred_by_code)
  on public.profiles to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'avatars', 'avatars', true, 2097152,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "avatars public read" on storage.objects;
create policy "avatars public read"
  on storage.objects for select
  using (bucket_id = 'avatars');

drop policy if exists "users upload own avatar" on storage.objects;
create policy "users upload own avatar"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "users update own avatar" on storage.objects;
create policy "users update own avatar"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "users delete own avatar" on storage.objects;
create policy "users delete own avatar"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "admin avatars" on storage.objects;
create policy "admin avatars"
  on storage.objects for all to authenticated
  using (bucket_id = 'avatars' and public.is_admin())
  with check (bucket_id = 'avatars' and public.is_admin());

-- Profiles RLS intentionally lets students read only their own row (admins
-- read all). Doubts still need other authors' photos, so expose only the
-- public display fields for explicitly requested user ids to signed-in
-- users. No email/phone/role/suspension data is returned.
create or replace function public.get_public_avatars(p_user_ids uuid[])
returns table (id uuid, full_name text, avatar_url text)
language sql
stable
security definer
set search_path = public
as $$
  select p.id, p.full_name, p.avatar_url
    from public.profiles p
   where auth.uid() is not null
     and p.id = any(coalesce(p_user_ids, array[]::uuid[]))
     and coalesce(p.suspended, false) = false;
$$;

revoke all on function public.get_public_avatars(uuid[]) from public, anon;
grant execute on function public.get_public_avatars(uuid[]) to authenticated;

-- Include avatar_url in the owner-only co-admin list for Admin -> Team.
drop function if exists public.list_co_admins();
create function public.list_co_admins()
returns table (
  id uuid,
  email text,
  full_name text,
  phone text,
  role text,
  suspended boolean,
  created_at timestamptz,
  avatar_url text
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_owner() then
    raise exception 'Only the owner can view co-admins';
  end if;

  return query
    select p.id, p.email, p.full_name, p.phone, p.role,
           coalesce(p.suspended, false), p.created_at, p.avatar_url
      from public.profiles p
     where p.role = 'co_admin'
     order by p.created_at asc;
end $$;

revoke all on function public.list_co_admins() from public, anon;
grant execute on function public.list_co_admins() to authenticated;

notify pgrst, 'reload schema';
