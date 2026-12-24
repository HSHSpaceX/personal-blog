begin;

-- 202612240001：V2 门槛与前端 js/levels.js 对齐——精选 1 篇即可升 V2。
-- 文章页作者卡片经 community_profile_facts → community_point_account_level
-- 调用本函数；不同步则文章页与个人主页等级不一致（例：1 文章 + 1 精选）。
create or replace function public.community_coin_level(p_articles bigint,p_featured bigint,p_albums bigint,p_comments bigint) returns integer
language sql immutable set search_path='' as $$
 select coalesce(max(level),0) from (values
  (1,1,1,null,null,null),
  (2,1,3,1,2,null),
  (3,2,8,1,3,10),
  (4,1,15,3,5,25),
  (5,2,30,6,8,60),
  (6,2,50,10,12,120),
  (7,3,80,15,18,200)
 ) limits(level,required,articles,featured,albums,comments)
 where coalesce((p_articles>=articles)::integer,0)+coalesce((p_featured>=featured)::integer,0)
     +coalesce((p_albums>=albums)::integer,0)+coalesce((p_comments>=comments)::integer,0)>=required;
$$;

notify pgrst,'reload schema';

commit;