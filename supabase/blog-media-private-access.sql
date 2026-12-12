-- Run once in the SQL Editor of Blog media (tbxutzkjiaqairsixtkg).
-- The assertion is callable by the private migration workflow before copying.
begin;
set local lock_timeout='5s';
do $$
begin
 if to_regclass('public.user_assets') is not null then
  raise exception 'This script belongs in the Blog media project, not the blog application database.';
 end if;
end $$;

create or replace function public.blog_media_private_access_ready() returns boolean
language sql stable security definer set search_path='' as $$
 select rel.relrowsecurity
  and (select count(*)=2 and bool_and(not rolbypassrls and not rolsuper)
       from pg_roles where rolname in ('anon','authenticated'))
  and not pg_has_role('anon',rel.relowner,'MEMBER')
  and not pg_has_role('authenticated',rel.relowner,'MEMBER')
  and (
   exists(select 1 from pg_policy p where p.polrelid=rel.oid and p.polname='blog_media_community_assets_service_only'
    and not p.polpermissive and p.polcmd='*'
    and p.polroles @> array['anon'::regrole::oid,'authenticated'::regrole::oid]
    and pg_get_expr(p.polqual,p.polrelid) in ('(bucket_id <> ''community-assets''::text)','((bucket_id)::text <> ''community-assets''::text)')
    and pg_get_expr(p.polwithcheck,p.polrelid)=pg_get_expr(p.polqual,p.polrelid))
   or not exists(select 1 from pg_policy p cross join lateral unnest(p.polroles) as policy_role(id)
    where p.polrelid=rel.oid and p.polpermissive and
    case when policy_role.id=0 then true else pg_has_role('anon',policy_role.id,'MEMBER')
          or pg_has_role('authenticated',policy_role.id,'MEMBER') end)
  )
 from pg_class rel where rel.oid='storage.objects'::regclass;
$$;
revoke all on function public.blog_media_private_access_ready() from public,anon,authenticated,service_role;
grant execute on function public.blog_media_private_access_ready() to service_role;

do $$
begin
 if not exists(select 1 from pg_policy where polrelid='storage.objects'::regclass
   and polname='blog_media_community_assets_service_only') then
  begin
   create policy blog_media_community_assets_service_only on storage.objects
    as restrictive for all to anon,authenticated
    using(bucket_id<>'community-assets') with check(bucket_id<>'community-assets');
  exception when insufficient_privilege then
   -- Some managed installations keep policy ownership with the Storage role.
   -- An installation with no permissive browser policies is already default-deny.
   if not public.blog_media_private_access_ready() then raise; end if;
  end;
 end if;
 if not coalesce(public.blog_media_private_access_ready(),false) then
  raise exception 'Private community-assets access could not be verified on this secondary.';
 end if;
end $$;
notify pgrst,'reload schema';
commit;
select public.blog_media_private_access_ready() as service_only_access;
