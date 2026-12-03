begin;
set local lock_timeout='5s';

create table public.community_point_grants (
 id uuid primary key default gen_random_uuid(),
 sender_id uuid references auth.users(id) on delete set null,
 recipient_id uuid references auth.users(id) on delete set null,
 request_id uuid not null,
 target_kind text not null check(target_kind in ('username','article','album','comment')),
 requested_target_id text not null check(char_length(requested_target_id) between 1 and 160),
 target_id text not null check(char_length(target_id) between 1 and 160),
 content_title text,
 amount integer not null check(amount between 1 and 100),
 reason text not null check(char_length(reason) between 1 and 200 and reason ~ '[^[:space:]]'),
 created_at timestamptz not null default now(),
 unique(sender_id,request_id)
);
create index community_point_grants_recipient on public.community_point_grants(recipient_id);
create index community_point_grants_sender_page on public.community_point_grants(sender_id,created_at desc,id desc);
create index community_point_grants_target_page on public.community_point_grants(target_kind,target_id,recipient_id,created_at desc,id desc)
 where target_kind<>'username';
alter table public.community_point_grants enable row level security;
revoke all on public.community_point_grants from public,anon,authenticated;

alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check check(type in
 ('comment_approved','comment_rejected','comment_reply','comment_like','follow','content_approved','content_rejected',
  'content_returned','content_trashed','content_featured','comment_edit_approved','comment_edit_rejected','content_like',
  'content_comment','direct_message','content_deleted','deletion_request_returned','coin_featured','coin_level','coin_encouragement',
  'points_granted'));

create function public.community_point_total(p_user_id uuid) returns bigint
language sql stable set search_path='' as $$
 select coalesce(sum(amount),0) from public.community_point_grants where recipient_id=p_user_id;
$$;

create function public.community_point_account_level(p_user_id uuid) returns integer
language sql stable set search_path='' as $$
 select greatest(community.qualification,case
  when points.total>=5 then 7 when points.total>=3 then 6 when points.total>=2 then 5
  when points.total>=1 then 4 else 0 end)
 from (select public.community_point_total(p_user_id) total) points cross join lateral (
  select public.community_coin_level(count(*) filter(where content_type='article'),
   count(*) filter(where content_type='article' and featured),count(*) filter(where content_type='album'),
   (select count(*) from public.comments where user_id=p_user_id and status='approved')) qualification
  from public.content_items where author_id=p_user_id and published_revision_id is not null and deleted_at is null
 ) community;
$$;

-- All existing earning paths use the same qualification for the one-time coin awards.
create or replace function public.community_coin_award_levels(p_user_id uuid) returns void
language plpgsql set search_path='' as $$
declare qualified_level integer; earned integer;
begin
 perform public.community_coin_lock_wallets(array[p_user_id]);
 qualified_level:=public.community_point_account_level(p_user_id);
 with credit as (
  insert into public.community_coin_events(source_key,kind,recipient_id,amount)
  select 'level:'||p_user_id||':'||level,'level',p_user_id,10*level from generate_series(1,qualified_level) level
  on conflict(source_key) do nothing returning amount
 ) select coalesce(sum(amount),0) into earned from credit;
 if earned=0 then return;end if;
 update public.community_coin_wallets set balance=balance+earned where user_id=p_user_id;
 insert into public.notifications(user_id,type,title,body)
 values(p_user_id,'coin_level','收到等级奖励','达到 V'||qualified_level||'，获得 '||earned||' 枚拾光币。');
end $$;

create function public.community_point_avatar(p_url text) returns text
language sql immutable set search_path='' as $$
 select case when p_url ~* '^https://[^/@?#]+/'
  and p_url !~* '/storage/v1/object/(sign|authenticated)/|[?&][^=]*(token|signature|credential)[^=]*=' then p_url end;
$$;

create function public.community_grant_points(p_target_kind text,p_target_id text,p_amount integer,p_reason text,p_request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare issuer uuid:=auth.uid(); recipient uuid; target record; locked_target record;
 reason_text text:=btrim(p_reason); new_grant public.community_point_grants; target_key text; item_title text;
 notice_type text; notice_id text; notice_comment uuid;
begin
 perform 1 from public.user_roles where user_id=issuer and role='admin' for share;
 if not found then raise exception '仅管理员可以发放拾光分。' using errcode='42501';end if;
 if p_target_kind is null or p_target_kind not in ('username','article','album','comment')
  or p_target_id is null or p_request_id is null
  or (p_target_kind='username' and p_target_id !~ '^[A-Za-z0-9_]{3,30}$')
  or (p_target_kind<>'username' and p_target_id !~ '^([A-Za-z0-9_-]{1,160}|item:[a-f0-9-]{36})$')
  or coalesce(p_amount,0) not between 1 and 100 or coalesce(char_length(reason_text),0) not between 1 and 200
  or reason_text !~ '[^[:space:]]' then
  raise exception '每笔可发放 1–100 个拾光分，理由须为 1–200 字。' using errcode='22023';
 end if;

 perform pg_advisory_xact_lock(hashtextextended('community_point:'||issuer||':'||p_request_id,0));
 select * into new_grant from public.community_point_grants where sender_id=issuer and request_id=p_request_id;
 if found then
  if new_grant.target_kind<>p_target_kind or new_grant.requested_target_id<>p_target_id
   or new_grant.amount<>p_amount or new_grant.reason<>reason_text then
   raise exception '这笔加分的内容已变化，请重新提交。' using errcode='22023';
  end if;
  return jsonb_build_object('id',new_grant.id,'points',public.community_point_total(new_grant.recipient_id),
   'level',public.community_point_account_level(new_grant.recipient_id));
 end if;

 if p_target_kind='username' then
  select id into recipient from public.profiles where username=p_target_id for share;
  if not found then raise exception '找不到此用户名。' using errcode='22023';end if;
  target_key:=p_target_id;
  notice_type:='profile';
  notice_id:=recipient::text;
 else
  select * into target from public.community_coin_target(p_target_kind,p_target_id);
  if not found or target.owner_id is null then
   raise exception '此内容未公开，或暂无可接收拾光分的账号。' using errcode='22023';
  end if;
  if target.item_id is null then
   perform 1 from public.legacy_public_targets where target_type=target.legacy_type and target_id=target.legacy_id for share;
  else
   perform 1 from public.content_items where id=target.item_id for share;
  end if;
  if target.comment_id is not null then
   perform 1 from public.comments where id=target.comment_id for share;
  end if;
  select * into locked_target from public.community_coin_target(p_target_kind,p_target_id);
  if not found or locked_target.owner_id is distinct from target.owner_id or locked_target.item_id is distinct from target.item_id
   or locked_target.target_key is distinct from target.target_key or locked_target.notice_type is distinct from target.notice_type
   or locked_target.notice_id is distinct from target.notice_id then
   raise exception '内容状态已变化，请刷新后重试。' using errcode='22023';
  end if;
  recipient:=locked_target.owner_id;
  target_key:=locked_target.target_key;
  item_title:=locked_target.title;
  notice_type:=locked_target.notice_type;
  notice_id:=locked_target.notice_id;
  notice_comment:=locked_target.comment_id;
 end if;

 -- Serialize scores with the existing level-credit update for this recipient.
 perform public.community_coin_lock_wallets(array[recipient]);
 insert into public.community_point_grants(sender_id,recipient_id,request_id,target_kind,requested_target_id,target_id,content_title,amount,reason)
 values(issuer,recipient,p_request_id,p_target_kind,p_target_id,target_key,item_title,p_amount,reason_text)
 returning * into new_grant;
 perform public.community_coin_award_levels(recipient);
 insert into public.notifications(user_id,actor_id,type,title,body,target_type,target_id,comment_id)
 values(recipient,issuer,'points_granted','收到拾光分',
  '管理员发放了 '||p_amount||' 个拾光分。理由：'||reason_text,notice_type,notice_id,notice_comment);
 return jsonb_build_object('id',new_grant.id,'points',public.community_point_total(recipient),
  'level',public.community_point_account_level(recipient));
end $$;

create function public.community_target_points(p_target_kind text,p_target_id text,
 p_before timestamptz default null,p_before_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare target record; entries jsonb;
begin
 if p_target_kind is null or p_target_kind not in ('article','album','comment') or p_target_id is null
  or p_target_id !~ '^([A-Za-z0-9_-]{1,160}|item:[a-f0-9-]{36})$' or (p_before is null)<>(p_before_id is null) then
  raise exception '无效的拾光分目标或分页参数。' using errcode='22023';
 end if;
 select * into target from public.community_coin_target(p_target_kind,p_target_id);
 if not found or target.owner_id is null then return jsonb_build_object('available',false,'entries','[]'::jsonb);end if;
 select coalesce(jsonb_agg(jsonb_build_object(
  'id',e.id,'amount',e.amount,'reason',e.reason,'created_at',e.created_at,
  'sender',jsonb_build_object('username',p.username,'display_name',coalesce(nullif(p.display_name,''),p.username,'已注销用户'),
   'avatar_url',public.community_point_avatar(p.avatar_url))
 ) order by e.created_at desc,e.id desc),'[]'::jsonb) into entries
 from (select id,amount,reason,created_at,sender_id from public.community_point_grants
  where target_kind=p_target_kind and target_id=target.target_key and recipient_id=target.owner_id
   and (p_before is null or (created_at,id)<(p_before,p_before_id))
  order by created_at desc,id desc limit 6) e
 left join public.profiles p on p.id=e.sender_id;
 return jsonb_build_object('available',true,'entries',entries);
end $$;

create function public.community_comment_points(p_comment_ids uuid[])
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare rows jsonb;
begin
 if cardinality(p_comment_ids)>50 then
  raise exception '每次最多查询 50 条评论。' using errcode='22023';
 end if;
 select coalesce(jsonb_object_agg(c.id::text,public.community_target_points('comment',c.id::text)),'{}'::jsonb)
 into rows from (select distinct id from unnest(p_comment_ids) id where id is not null) c;
 return rows;
end $$;

create function public.community_points_sent(p_before timestamptz default null,p_before_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare issuer uuid:=auth.uid(); entries jsonb; more boolean;
begin
 if issuer is null or not public.is_admin() then
  raise exception '仅管理员可以查看本人发放记录。' using errcode='42501';
 end if;
 if (p_before is null)<>(p_before_id is null) then raise exception '无效的分页参数。' using errcode='22023';end if;
 with page as (
  select * from public.community_point_grants where sender_id=issuer and
   (p_before is null or (created_at,id)<(p_before,p_before_id))
  order by created_at desc,id desc limit 21
 )
 select coalesce(jsonb_agg(jsonb_build_object(
  'id',e.id,'amount',e.amount,'reason',e.reason,'created_at',e.created_at,'target_kind',e.target_kind,
  'target_id',e.target_id,'content_title',e.content_title,
  'recipient',jsonb_build_object('username',p.username,'display_name',coalesce(nullif(p.display_name,''),p.username,'已注销用户'),
   'avatar_url',public.community_point_avatar(p.avatar_url))
 ) order by e.created_at desc,e.id desc),'[]'::jsonb),(select count(*)>20 from page)
 into entries,more
 from (select * from page order by created_at desc,id desc limit 20) e left join public.profiles p on p.id=e.recipient_id;
 return jsonb_build_object('entries',entries,'has_more',more);
end $$;

create function public.community_point_totals(p_user_ids uuid[])
returns table(user_id uuid,points bigint)
language plpgsql stable security definer set search_path='' as $$
begin
 if (select count(distinct id) from unnest(p_user_ids) id)>100 then
  raise exception '每次最多查询 100 个账号。' using errcode='22023';
 end if;
 return query select p.id,public.community_point_total(p.id) from public.profiles p where p.id=any(p_user_ids);
end $$;

create function public.community_profile_facts(p_username text default null,p_item_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare profile public.profiles; works bigint; last_work timestamptz; last_comment timestamptz; subject record;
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

 select count(*),max(work.published_at) into works,last_work from (
  select coalesce(r.resolved_at,r.created_at) published_at
  from public.content_items i join public.content_revisions r on r.id=i.published_revision_id and r.status='approved'
  where i.author_id=profile.id and i.deleted_at is null
  union all
  select l.published_at from public.legacy_public_targets l
  where l.author_id=profile.id and not (l.target_type='post' and l.target_id='about')
   and not exists(select 1 from public.community_legacy_mappings m where m.target_type=l.target_type and m.target_id=l.target_id)
   and exists(select 1 from public.community_coin_context(l.target_type,l.target_id))
 ) work;
 select max(c.created_at) into last_comment from public.comments c
 cross join lateral (select public.notification_comment_target(c.post_slug) target) route
 where c.user_id=profile.id and c.status='approved'
  and exists(select 1 from public.community_coin_context(route.target->>'type',route.target->>'id'));
 return jsonb_build_object('username',profile.username,'display_name',coalesce(nullif(profile.display_name,''),profile.username),
  'avatar_url',public.community_point_avatar(profile.avatar_url),'bio',profile.bio,
  'points',public.community_point_total(profile.id),'level',public.community_point_account_level(profile.id),
  'published_count',works,'last_activity_at',greatest(last_work,last_comment));
end $$;

revoke all on function public.community_point_total(uuid),public.community_point_account_level(uuid),public.community_point_avatar(text),
 public.community_grant_points(text,text,integer,text,uuid),public.community_points_sent(timestamptz,uuid),
 public.community_target_points(text,text,timestamptz,uuid),public.community_comment_points(uuid[]),
 public.community_point_totals(uuid[]),public.community_profile_facts(text,uuid) from public,anon,authenticated;
grant execute on function public.community_grant_points(text,text,integer,text,uuid),public.community_points_sent(timestamptz,uuid) to authenticated;
grant execute on function public.community_target_points(text,text,timestamptz,uuid),public.community_comment_points(uuid[]),
 public.community_point_totals(uuid[]),public.community_profile_facts(text,uuid) to anon,authenticated;
notify pgrst,'reload schema';
commit;
