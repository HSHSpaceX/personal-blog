-- 游客评论（无需登录）：友链页等公开页面的评论区任何人可评论，但游客不能上传图片。
-- 只允许白名单页面（当前只有 friends），强制 status='pending'、user_id=null、
-- legacy_author_name=昵称（最多 24 字），content 最多 1000 字，且拒绝任何图片标记
-- （Markdown 图片、img/svg/video 等 HTML 标签、data:image、Storage 签名地址、图片外链）。
-- 评论仍需管理员在后台审核通过后才会公开（comments_read_visible 只放行 approved）。
-- 前端通过 /api/guest-comment Pages Function 走 service_role 写入；该 Function 的
-- SUPABASE_SERVICE_ROLE_KEY 绑定可能是 publishable key，因此这里同时提供一条
-- 面向 anon 的受限写入路径：社区可以通过 Pages Function 调用此 RPC（grant execute to anon）。
begin;
set local lock_timeout='5s';

create or replace function public.community_guest_comment(
  p_slug text,
  p_nick text,
  p_content text,
  p_parent_id uuid default null
) returns uuid
language plpgsql leakproof security definer set search_path='' as $$
declare
  new_id uuid;
  clean_nick text;
  clean_content text;
begin
  -- 仅允许友链页（白名单）；其它页面（文章、关于等）保持登录用户评论。
  if p_slug is distinct from 'friends' then
    raise exception 'Guest comments are not allowed on this page' using errcode='42501';
  end if;

  clean_nick := btrim(regexp_replace(coalesce(p_nick, ''), E'[\x00-\x1f\x7f]', '', 'g'));
  clean_nick := regexp_replace(clean_nick, '\s+', ' ', 'g');
  if char_length(clean_nick) = 0 then
    raise exception 'Nickname is required' using errcode='22023';
  end if;
  if char_length(clean_nick) > 24 then
    raise exception 'Nickname is too long' using errcode='22023';
  end if;

  clean_content := btrim(regexp_replace(coalesce(p_content, ''), E'[\x00-\x08\x0b\x0c\x0e-\x1f]', '', 'g'));
  if char_length(clean_content) = 0 then
    raise exception 'Comment content is required' using errcode='22023';
  end if;
  if char_length(clean_content) > 1000 then
    raise exception 'Guest comment is too long' using errcode='22023';
  end if;

  -- 游客不能上传图片：拒绝所有图片形式的标记和本站资源地址。
  if clean_content ~* '!\[[^\]]*\]\('
     or clean_content ~* '<\s*(img|picture|source|svg|video|audio|iframe|object|embed)\b'
     or clean_content ~* 'data:image/'
     or clean_content ~* '/storage/v1/object/'
     or clean_content ~* '/api/public-image/'
     or clean_content ~* 'api/community-storage'
     or clean_content ~* 'https?://[^[:space:])]+\.(png|jpe?g|gif|webp|svg|bmp|avif)([?)#[:space:]]|$)'
  then
    raise exception 'Images are not allowed in guest comments' using errcode='22023';
  end if;

  -- 回复目标必须是友链页上已公开的评论。
  if p_parent_id is not null then
    if not exists (
      select 1 from public.comments p
      where p.id = p_parent_id and p.post_slug = 'friends' and p.status = 'approved'
    ) then
      raise exception 'Invalid reply target' using errcode='22023';
    end if;
  end if;

  insert into public.comments (post_slug, user_id, parent_id, legacy_author_name, content, status)
  values ('friends', null, p_parent_id, left(clean_nick, 24), clean_content, 'pending')
  returning id into new_id;

  return new_id;
end
$$;

revoke all on function public.community_guest_comment(text, text, text, uuid) from public, anon, authenticated;
grant execute on function public.community_guest_comment(text, text, text, uuid) to anon, authenticated;

commit;
