begin;
-- 「社区公务」仅管理员可发文：在分类守卫触发器中追加管理员校验。
-- 替换 community_guard_new_category，完整保留原有白名单校验逻辑与其报错文案
-- （tests/release-compatibility.test.mjs 以 /nine/ 匹配该文案，不可改动）。
-- 编号 007 接在既有 202612120001（分类白名单）与 002–006（存储项目）之后，避免前缀冲突。
-- is_admin() 读取请求 JWT 的 auth.uid()，security definer 嵌套调用下仍返回"请求者"的管理员身份。
create or replace function public.community_guard_new_category() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if (select content_type from public.content_items where id=new.item_id)='article' and not (new.body ? 'category') then new.body:=new.body||jsonb_build_object('category','杂谈');end if;
 if (select content_type from public.content_items where id=new.item_id)='article' and
  (new.body->>'category' is null or not (new.body->>'category'=any(public.community_article_categories()))) then
  raise exception 'Choose one of the nine archive categories for a new revision; old revisions remain readable' using errcode='22023';
 end if;
 if (select content_type from public.content_items where id=new.item_id)='article' and new.body->>'category'='社区公务' and not public.is_admin() then
  raise exception '社区公务 仅管理员可发文' using errcode='42501';
 end if;
 return new;
end $$;
commit;
