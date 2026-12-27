-- 修复登录用户发表评论报 permission denied for table comments：
-- 202612270007 给 public.comments 新增了 client_os / client_browser，前端 addComment 在 INSERT 时会带上这两列；
-- 但 authenticated 的 INSERT 权限沿用 202610010003 的列级白名单（post_slug, user_id, parent_id, content, status），
-- 新列没有授权，PostgreSQL 会拒绝整条插入并报 permission denied for table comments。
-- 访客评论走 security definer RPC community_guest_comment，不受影响。
begin;

grant insert (client_os, client_browser) on public.comments to authenticated;

notify pgrst, 'reload schema';
commit;
