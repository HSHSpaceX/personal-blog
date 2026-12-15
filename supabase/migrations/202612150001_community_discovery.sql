begin;
set local lock_timeout='5s';

-- Only a basename can be stored. The public URL always uses the profile owner's directory.
alter table public.profiles add column if not exists background_path text
 check (background_path ~ '^cover-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(webp|jpg|png)$');
grant update (background_path) on public.profiles to authenticated;

-- Preserve the existing ACL, size limit and the document/asset validator.
create or replace function public.community_validate_body(p_type text,p_body jsonb) returns uuid[]
language plpgsql immutable set search_path='' as $$
declare src text:=p_body->>'source_url';
begin
 if jsonb_typeof(p_body)='object' and p_body ?| array['origin_type','source_url','contains_ai_generated_content'] then
  if p_type is distinct from 'article' or octet_length(p_body::text)>1048576
    or (p_body ? 'contains_ai_generated_content' and jsonb_typeof(p_body->'contains_ai_generated_content')<>'boolean') then
   raise exception 'Invalid article AI disclosure' using errcode='22023';
  end if;
  if (p_body ? 'origin_type' and coalesce(p_body->>'origin_type','') not in ('original','repost'))
    or (p_body ? 'source_url') is distinct from coalesce(p_body->>'origin_type'='repost',false)
    or (p_body ? 'source_url' and (jsonb_typeof(p_body->'source_url')<>'string' or char_length(src)>2048
        or src !~ '^https?://[A-Za-z0-9.-]+(:[0-9]{1,5})?([/?#].*)?$'
        or src ~* '(/object/sign/|[?&](token|signature)=)' or src ~ '[[:space:][:cntrl:]<>"''\\]' or coalesce(substring(src from '^https?://[A-Za-z0-9.-]+:([0-9]+)')::int,0)>65535)) then
   raise exception '转载文章需要有效的 HTTP 或 HTTPS 原文链接。' using errcode='22023';
  end if;
  p_body:=p_body-array['origin_type','source_url','contains_ai_generated_content'];
 end if;
 return public.community_validate_body_before_ai_disclosure(p_type,p_body);
end $$;

-- Return only a public award flag and the existing page count, in bounded batches.
create or replace function public.community_article_stats(p_slugs text[])
returns table(slug text,has_points boolean,views bigint)
language sql stable security definer set search_path='' as $$
 select s.slug,exists(
  select 1 from public.community_point_grants g
  join public.community_coin_article(s.slug) a on a.author_id=g.recipient_id
  where g.target_kind='article' and g.target_id=s.slug
 ),coalesce(v.views,0)
 from (select distinct x as slug from unnest(p_slugs[1:100]) x where x ~ '^[A-Za-z0-9_-]{1,160}$') s
 left join public.page_views v on v.page_key='post:'||s.slug
$$;
revoke all on function public.community_article_stats(text[]) from public;
grant execute on function public.community_article_stats(text[]) to anon,authenticated;
notify pgrst,'reload schema';
commit;
