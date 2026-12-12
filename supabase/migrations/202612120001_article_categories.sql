begin;
-- Add six forward archive categories: 火箭发动机; 理科(物理/化学/数学/地理); 社区公务.
-- The whitelist must match the frontend window.BLOG_CATEGORY_GROUPS (flattened) in both
-- content and order; tests/release-compatibility.test.mjs cross-checks them with deepEqual.
-- The validating trigger community_guard_new_category reads this function dynamically, so
-- replacing the function body is enough — the trigger and its "nine categories" message stay.
create or replace function public.community_article_categories() returns text[] language sql immutable set search_path='' as $$
 select array['火箭部件','飞控制作','火箭发动机','物理','化学','数学','地理','软件设计','嵌入式','AI','3D打印','人文历史','艺术创作','杂谈','社区公务']::text[];
$$;
commit;
