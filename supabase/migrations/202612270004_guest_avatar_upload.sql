-- 邮箱访客上传自己的头像（2026-12-27）
-- 新建公开可读的 guest-avatars 存储桶：允许匿名上传 ≤1MB 的 JPG/PNG/WebP，文件名必须是随机 UUID
-- （由前端生成，无法覆盖已有对象、不支持更新/删除）。头像 URL 由 security definer 校验：
-- 只接受本项目的 /storage/v1/object/public/guest-avatars/<uuid>.<png|jpg|jpeg|webp> 地址。
-- 旧的 8 个内置头像路径继续兼容（已选过的人不受影响）。
begin;
set local lock_timeout='5s';

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('guest-avatars', 'guest-avatars', true, 1048576, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = true, file_size_limit = 1048576,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

drop policy if exists guest_avatars_public_read on storage.objects;
create policy guest_avatars_public_read on storage.objects for select to anon, authenticated
  using (bucket_id = 'guest-avatars');

drop policy if exists guest_avatars_anon_upload on storage.objects;
create policy guest_avatars_anon_upload on storage.objects for insert to anon, authenticated
  with check (
    bucket_id = 'guest-avatars'
    and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpe?g|webp)$'
  );

create or replace function public.guest_clean_avatar(p_avatar text) returns text
language sql immutable set search_path='' as $$
  select case
    when coalesce(p_avatar, '') ~ '^assets/guest-avatars/avatar-[1-8]\.png$' then p_avatar
    when coalesce(p_avatar, '') ~ '^https://[a-z0-9-]+\.supabase\.co/storage/v1/object/public/guest-avatars/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpe?g|webp)$' then p_avatar
    else null
  end;
$$;

notify pgrst, 'reload schema';
commit;
