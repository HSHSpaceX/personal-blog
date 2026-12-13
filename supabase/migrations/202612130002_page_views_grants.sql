begin;

-- 202612130002：page_views 只读查询补表级权限（RLS 策略已允许匿名读，但缺 GRANT）。
grant select on public.page_views to anon, authenticated;

commit;