-- 图册讨论区 / 个人主页留言板（community_public_comments 的访客版）
-- 原 community_public_comments 只按 profiles 关联作者；这里新增 v2，额外返回访客作者信息，
-- 让这两个评论区也能显示访客评论（邮箱卡片 / GitHub 卡片 / V0 访客）。
-- 访客写入仍走 community_guest_comment（post_slug = 'community-<内容 uuid>'），
-- 访客点赞走 community_guest_like / community_guest_liked。
begin;
set local lock_timeout='5s';

create function public.community_public_comments_v2(p_item_id uuid, p_limit integer default 20, p_offset integer default 0)
returns table(
  id uuid, author_id uuid, parent_id uuid, content text, created_at timestamptz,
  username text, display_name text, avatar_url text,
  guest_id uuid, guest_provider text, guest_name text, guest_login text, guest_avatar text, guest_hint text
)
language plpgsql stable security definer set search_path='' as $$
begin
  perform public.community_check_page(p_limit, p_offset);
  if public.community_public_target('content', p_item_id::text) is null then return; end if;
  return query
    select c.id, c.user_id, c.parent_id, c.content, c.created_at,
      p.username, p.display_name, p.avatar_url,
      c.guest_author_id, g.provider, g.display_name, g.github_login, g.avatar_url, g.email_hint
    from public.comments c
    left join public.profiles p on p.id = c.user_id
    left join public.guest_authors g on g.id = c.guest_author_id
    where c.post_slug = 'community-' || p_item_id::text and c.status = 'approved'
    order by c.created_at desc, c.id desc
    limit p_limit offset p_offset;
end;
$$;

revoke all on function public.community_public_comments_v2(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.community_public_comments_v2(uuid, integer, integer) to anon, authenticated;

notify pgrst, 'reload schema';
commit;
