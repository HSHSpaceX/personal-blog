begin;
set local lock_timeout='5s';

-- One minute-precision timestamp per signed-in account.
create table public.community_site_visits (
 user_id uuid primary key references auth.users(id) on delete cascade,
 visited_at timestamptz not null
);
alter table public.community_site_visits enable row level security;
revoke all on public.community_site_visits from public,anon,authenticated;

create function public.community_record_site_visit() returns void
language plpgsql security definer set search_path='' as $$
declare visitor uuid:=auth.uid();
begin
 if visitor is null then raise exception '请先登录。' using errcode='42501';end if;
 insert into public.community_site_visits(user_id,visited_at)
 values(visitor,date_trunc('minute',clock_timestamp(),'UTC'))
 on conflict(user_id) do update set visited_at=excluded.visited_at
 where public.community_site_visits.visited_at<excluded.visited_at;
end $$;
revoke all on function public.community_record_site_visit() from public,anon,authenticated;
grant execute on function public.community_record_site_visit() to authenticated;

create or replace function public.community_profile_facts(p_username text default null,p_item_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare profile public.profiles; works bigint; last_visit timestamptz; subject record;
begin
 if (p_username is null)=(p_item_id is null) or (p_username is not null and p_username !~ '^[A-Za-z0-9_]{3,30}$') then
  raise exception '请提供一个有效的用户名或作品。' using errcode='22023';
 end if;
 if p_item_id is null then select * into profile from public.profiles where username=p_username;
 else
  select * into subject from public.community_coin_context('content',p_item_id::text);
  if not found then return null;end if;
  select * into profile from public.profiles where id=subject.owner_id;
 end if;
 if not found then return null;end if;

 select
  (select count(*) from public.content_items i join public.content_revisions r on r.id=i.published_revision_id and r.status='approved'
   where i.author_id=profile.id and i.deleted_at is null)
  +(select count(*) from public.legacy_public_targets l
   where l.author_id=profile.id and not (l.target_type='post' and l.target_id='about')
    and not exists(select 1 from public.community_legacy_mappings m where m.target_type=l.target_type and m.target_id=l.target_id)
    and exists(select 1 from public.community_coin_context(l.target_type,l.target_id)))
 into works;
 select visited_at into last_visit from public.community_site_visits where user_id=profile.id;
 return jsonb_build_object('username',profile.username,'display_name',coalesce(nullif(profile.display_name,''),profile.username),
  'avatar_url',public.community_point_avatar(profile.avatar_url),'bio',profile.bio,
  'points',public.community_point_total(profile.id),'level',public.community_point_account_level(profile.id),
  'published_count',works,'last_visit_at',last_visit,'last_activity_at',last_visit);
end $$;

notify pgrst,'reload schema';
commit;
