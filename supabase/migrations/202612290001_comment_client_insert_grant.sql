-- 修复：登录用户发评论时报 permission denied for table comments
-- 202612270007 给 comments 新增了 client_os / client_browser，但 202610010003 里对 authenticated
-- 只按列授予了 insert (post_slug, user_id, parent_id, content, status)，新列没被授权。
-- 这里补上这两列的 insert 权限（访客评论走 security definer RPC，不受影响）。
begin;
set local lock_timeout='5s';
grant insert (client_os, client_browser) on public.comments to authenticated;
notify pgrst, 'reload schema';
commit;
