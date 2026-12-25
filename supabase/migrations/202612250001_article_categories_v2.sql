begin;
-- 202612250001：新增三个归档分类——理科下加天文；琐碎下加军事、体育赛事。
-- The whitelist must match the frontend window.BLOG_CATEGORY_GROUPS (flattened) in both
-- content and order; tests/release-compatibility.test.mjs cross-checks them with deepEqual.
-- The validating trigger community_guard_new_category reads this function dynamically, so
-- replacing the function body is enough — the trigger and its error message stay.
create or replace function public.community_article_categories() returns text[] language sql immutable set search_path='' as $$
 select array['火箭部件','飞控制作','火箭发动机','物理','化学','数学','地理','天文','软件设计','嵌入式','AI','3D打印','人文历史','艺术创作','杂谈','军事','体育赛事','社区公务']::text[];
$$;
commit;