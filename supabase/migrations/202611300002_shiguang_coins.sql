begin;
set local lock_timeout='5s';

create table public.community_coin_wallets (
 user_id uuid primary key references auth.users(id) on delete cascade,
 balance bigint not null default 0 check(balance>=0)
);

create table public.community_coin_events (
 id uuid primary key default gen_random_uuid(),
 source_key text not null unique,
 kind text not null check(kind in ('featured','level','encouragement')),
 recipient_id uuid references auth.users(id) on delete set null,
 sender_id uuid references auth.users(id) on delete set null,
 amount integer not null check(amount between 1 and 200),
 article_slug text check(article_slug ~ '^[a-z0-9][a-z0-9-]{0,159}$'),
 reason text check(char_length(btrim(reason)) between 1 and 200),
 created_at timestamptz not null default now(),
 check(sender_id<>recipient_id),
 check((kind='encouragement')=(reason is not null)),
 check((kind='level')=(article_slug is null))
);
create index community_coin_public_encouragements
 on public.community_coin_events(article_slug,recipient_id,created_at desc,id desc) where kind='encouragement';
create index community_coin_event_recipient on public.community_coin_events(recipient_id);
create index community_coin_event_sender on public.community_coin_events(sender_id);
alter table public.community_coin_wallets enable row level security;
alter table public.community_coin_events enable row level security;
revoke all on public.community_coin_wallets,public.community_coin_events from public,anon,authenticated;

alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check check(type in
 ('comment_approved','comment_rejected','comment_reply','comment_like','follow','content_approved','content_rejected',
  'content_returned','content_trashed','content_featured','comment_edit_approved','comment_edit_rejected','content_like',
  'content_comment','direct_message','content_deleted','deletion_request_returned','coin_featured','coin_level','coin_encouragement'));

-- Match the four approved-content counters and thresholds used by SiteLevels.
create function public.community_coin_level(p_articles bigint,p_featured bigint,p_albums bigint,p_comments bigint) returns integer
language sql immutable set search_path='' as $$
 select coalesce(max(level),0) from (values
  (1,1,1,null,null,null),
  (2,1,3,null,2,null),
  (3,2,8,1,3,10),
  (4,1,15,3,5,25),
  (5,2,30,6,8,60),
  (6,2,50,10,12,120),
  (7,3,80,15,18,200)
 ) limits(level,required,articles,featured,albums,comments)
 where coalesce((p_articles>=articles)::integer,0)+coalesce((p_featured>=featured)::integer,0)
     +coalesce((p_albums>=albums)::integer,0)+coalesce((p_comments>=comments)::integer,0)>=required;
$$;

create function public.community_coin_lock_wallets(p_users uuid[]) returns void
language plpgsql set search_path='' as $$
begin
 insert into public.community_coin_wallets(user_id)
 select distinct value from unnest(p_users) value order by value on conflict do nothing;
 perform 1 from public.community_coin_wallets where user_id=any(p_users) order by user_id for update;
end $$;

-- Called with the recipient wallet locked. The unique source key guards every award.
create function public.community_coin_award_featured(p_item_id uuid,p_author_id uuid,p_slug text) returns void
language plpgsql set search_path='' as $$
begin
 insert into public.community_coin_events(source_key,kind,recipient_id,amount,article_slug)
 values('featured:'||p_item_id,'featured',p_author_id,20,p_slug) on conflict(source_key) do nothing;
 if not found then return;end if;
 update public.community_coin_wallets set balance=balance+20 where user_id=p_author_id;
 insert into public.notifications(user_id,type,title,body,target_type,target_id)
 values(p_author_id,'coin_featured','收到精选奖励','文章首次入选精选，获得 20 枚拾光币。','content',p_item_id::text);
end $$;

create function public.community_coin_award_levels(p_user_id uuid) returns void
language plpgsql set search_path='' as $$
declare qualified_level integer; earned integer;
begin
 perform public.community_coin_lock_wallets(array[p_user_id]);
 select public.community_coin_level(
  count(*) filter(where content_type='article'),
  count(*) filter(where content_type='article' and featured),
  count(*) filter(where content_type='album'),
  (select count(*) from public.comments where user_id=p_user_id and status='approved'))
 into qualified_level
 from public.content_items where author_id=p_user_id and published_revision_id is not null and deleted_at is null;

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

create function public.community_coin_content_changed() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' and old.published_revision_id is not null and new.featured is not distinct from old.featured then return new;end if;
 if new.featured and new.content_type='article' then
  perform public.community_coin_lock_wallets(array[new.author_id]);
  perform public.community_coin_award_featured(new.id,new.author_id,new.slug);
 end if;
 perform public.community_coin_award_levels(new.author_id);
 return new;
end $$;
create trigger community_coin_content_changed after insert or update of published_revision_id,featured on public.content_items
 for each row when (new.author_id is not null and new.published_revision_id is not null and new.deleted_at is null
  and new.content_type in ('article','album')) execute function public.community_coin_content_changed();

create function public.community_coin_comment_changed() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='INSERT' or new.status is distinct from old.status or new.user_id is distinct from old.user_id then
  perform public.community_coin_award_levels(new.user_id);
 end if;
 return new;
end $$;
create trigger community_coin_comment_changed after insert or update of status,user_id on public.comments
 for each row when (new.status='approved' and new.user_id is not null) execute function public.community_coin_comment_changed();

-- A Git-only article has an owner only when the trusted Publisher registered it.
-- Mapped articles resolve exclusively to their current Supabase public revision.
create function public.community_coin_article(p_slug text) returns table(author_id uuid,item_id uuid,title text)
language sql stable set search_path='' as $$
 with legacy as (
  select t.author_id,t.title from public.legacy_public_targets t
  where t.target_type='post' and t.target_id=p_slug and t.target_path='posts/'||p_slug||'.html'
 ), mapping as (
  select m.item_id from public.community_legacy_mappings m where m.target_type='post' and m.target_id=p_slug
 )
 select i.author_id,i.id,r.title
 from public.content_items i join public.content_revisions r on r.id=i.published_revision_id and r.status='approved'
 where i.content_type='article' and i.slug=p_slug and i.deleted_at is null and i.author_id is not null
  and (i.id in (select m.item_id from mapping m) or (not exists(select 1 from mapping) and not exists(select 1 from legacy)))
 union all
 select l.author_id,null::uuid,l.title from legacy l
 where l.author_id is not null and not exists(select 1 from mapping);
$$;

create function public.community_coin_balance() returns bigint
language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null then raise exception '请先登录。' using errcode='42501';end if;
 return coalesce((select balance from public.community_coin_wallets where user_id=auth.uid()),0);
end $$;

create function public.community_article_encouragements(p_slug text,p_before timestamptz default null,p_before_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare target record; entries jsonb;
begin
 if p_slug is null or p_slug !~ '^[a-z0-9][a-z0-9-]{0,159}$' or (p_before is null)<>(p_before_id is null) then
  raise exception '无效的文章或分页参数。' using errcode='22023';
 end if;
 select * into target from public.community_coin_article(p_slug);
 if not found then return jsonb_build_object('available',false,'entries','[]'::jsonb);end if;
 select coalesce(jsonb_agg(jsonb_build_object(
  'id',e.id,'amount',e.amount,'reason',e.reason,'created_at',e.created_at,
  'sender',jsonb_build_object('username',p.username,'display_name',coalesce(nullif(p.display_name,''),p.username,'已注销用户'))
 ) order by e.created_at desc,e.id desc),'[]'::jsonb) into entries
 from (select id,amount,reason,created_at,sender_id from public.community_coin_events
  where kind='encouragement' and article_slug=p_slug and recipient_id=target.author_id
   and (p_before is null or (created_at,id)<(p_before,p_before_id))
  order by created_at desc,id desc limit 6) e
 left join public.profiles p on p.id=e.sender_id;
 return jsonb_build_object('available',true,'own_article',coalesce(target.author_id=auth.uid(),false),'entries',entries);
end $$;

create function public.community_send_encouragement(p_slug text,p_amount integer,p_reason text,p_request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare sender uuid:=auth.uid(); target record; locked_target record; request_key text;
 reason_text text:=btrim(p_reason); transfer public.community_coin_events; new_balance bigint;
begin
 if sender is null then raise exception '请先登录。' using errcode='42501';end if;
 if p_slug is null or p_slug !~ '^[a-z0-9][a-z0-9-]{0,159}$' or p_request_id is null
  or coalesce(p_amount,0) not between 1 and 200 or coalesce(char_length(reason_text),0) not between 1 and 200
  or reason_text !~ '[^[:space:]]' then
  raise exception '每笔鼓励可送 1–200 枚拾光币，理由须为 1–200 字。' using errcode='22023';
 end if;
 request_key:='encouragement:'||sender||':'||p_request_id;
 perform pg_advisory_xact_lock(hashtextextended('community_coin:'||request_key,0));
 select * into transfer from public.community_coin_events where source_key=request_key;
 if found then
  if transfer.article_slug<>p_slug or transfer.amount<>p_amount or transfer.reason<>reason_text then
   raise exception '这笔鼓励的内容已变化，请重新提交。' using errcode='22023';
  end if;
  return jsonb_build_object('id',transfer.id,'balance',public.community_coin_balance());
 end if;

 select * into target from public.community_coin_article(p_slug);
 if not found then raise exception '这篇文章暂时无法接收鼓励。' using errcode='22023';end if;
 if target.author_id=sender then raise exception '不能鼓励自己的文章。' using errcode='22023';end if;
 if target.item_id is null then
  perform 1 from public.legacy_public_targets where target_type='post' and target_id=p_slug for share;
 else
  perform 1 from public.content_items where id=target.item_id for share;
 end if;
 select * into locked_target from public.community_coin_article(p_slug);
 if not found or locked_target.author_id is distinct from target.author_id or locked_target.item_id is distinct from target.item_id then
  raise exception '文章状态已变化，请刷新后重试。' using errcode='22023';
 end if;

 perform public.community_coin_lock_wallets(array[sender,target.author_id]);
 update public.community_coin_wallets set balance=balance-p_amount where user_id=sender and balance>=p_amount
 returning balance into new_balance;
 if not found then raise exception '拾光币余额不足。' using errcode='22023';end if;
 update public.community_coin_wallets set balance=balance+p_amount where user_id=target.author_id;
 insert into public.community_coin_events(source_key,kind,recipient_id,sender_id,amount,article_slug,reason)
 values(request_key,'encouragement',target.author_id,sender,p_amount,p_slug,reason_text) returning * into transfer;
 insert into public.notifications(user_id,actor_id,type,title,body,target_type,target_id)
 values(target.author_id,sender,'coin_encouragement','收到文章鼓励',
  '《'||left(locked_target.title,160)||'》收到 '||p_amount||' 枚拾光币。'||reason_text,
  case when target.item_id is null then 'post' else 'content' end,coalesce(target.item_id::text,p_slug));
 return jsonb_build_object('id',transfer.id,'balance',new_balance);
end $$;

revoke all on function
 public.community_coin_level(bigint,bigint,bigint,bigint),public.community_coin_lock_wallets(uuid[]),
 public.community_coin_award_featured(uuid,uuid,text),public.community_coin_award_levels(uuid),
 public.community_coin_content_changed(),public.community_coin_comment_changed(),public.community_coin_article(text),
 public.community_coin_balance(),public.community_article_encouragements(text,timestamptz,uuid),
 public.community_send_encouragement(text,integer,text,uuid) from public,anon,authenticated;
grant execute on function public.community_coin_balance(),public.community_send_encouragement(text,integer,text,uuid) to authenticated;
grant execute on function public.community_article_encouragements(text,timestamptz,uuid) to anon,authenticated;

-- Credit existing eligible accounts from the same approved data used for future rewards.
do $$
declare owner_id uuid; article record;
begin
 for owner_id in select id from public.profiles order by id loop
  perform public.community_coin_award_levels(owner_id);
  for article in select id,slug from public.content_items where author_id=owner_id and content_type='article'
   and featured and published_revision_id is not null and deleted_at is null order by id loop
   perform public.community_coin_award_featured(article.id,owner_id,article.slug);
  end loop;
 end loop;
end $$;
notify pgrst,'reload schema';
commit;
