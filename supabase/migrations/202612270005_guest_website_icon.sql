-- 访客选填自己的网站，头像自动用网站图标（2026-12-27）
-- 头像地址可为本站 favicon 代理：https://hsh-personal-blog.pages.dev/api/guest-favicon?host=<域名>
-- （同一函数同时替换旧的替换函数，保持内置头像 / 上传头像地址继续有效。）
begin;
set local lock_timeout='5s';

create or replace function public.guest_clean_avatar(p_avatar text) returns text
language sql immutable set search_path='' as $$
  select case
    when coalesce(p_avatar, '') ~ '^assets/guest-avatars/avatar-[1-8]\.png$' then p_avatar
    when coalesce(p_avatar, '') ~ '^https://[a-z0-9-]+\.supabase\.co/storage/v1/object/public/guest-avatars/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpe?g|webp)$' then p_avatar
    when coalesce(p_avatar, '') ~ '^https://hsh-personal-blog\.pages\.dev/api/guest-favicon\?host=[a-z0-9.-]{4,120}$' then p_avatar
    else null
  end;
$$;

notify pgrst, 'reload schema';
commit;
