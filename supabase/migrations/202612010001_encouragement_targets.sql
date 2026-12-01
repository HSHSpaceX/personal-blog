begin;
set local lock_timeout='5s';

alter table public.community_coin_events
 add column target_kind text check(target_kind in ('article','album','moment','comment')),
 add column target_id text check(target_id ~ '^([a-zA-Z0-9_-]{1,160}|item:[a-f0-9-]{36})$');
update public.community_coin_events set target_kind='article',target_id=article_slug where kind='encouragement';
alter table public.community_coin_events drop constraint community_coin_events_check2;
alter table public.community_coin_events add constraint community_coin_events_target_check check (
 (kind='featured' and article_slug is not null and target_kind is null and target_id is null) or
 (kind='level' and article_slug is null and target_kind is null and target_id is null) or
 (kind='encouragement' and target_kind is not null and target_id is not null and (
  (target_kind='article' and article_slug is not null and target_id=article_slug) or
  (target_kind<>'article' and article_slug is null)))
);
create index community_coin_public_target_encouragements
 on public.community_coin_events(target_kind,target_id,recipient_id,created_at desc,id desc) where kind='encouragement';
drop index public.community_coin_public_encouragements;

-- Resolve published threads. A mapped legacy entry never falls back to a stale catalogue row.
create function public.community_coin_context(p_route text,p_id text)
returns table(owner_id uuid,item_id uuid,legacy_type text,legacy_id text,content_kind text,title text)
language plpgsql stable set search_path='' as $$
declare resolved_id uuid;
begin
 if p_route='content' then
  if p_id !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' then return;end if;
  resolved_id:=p_id::uuid;
 elsif p_route in ('post','album','moment') then
  select m.item_id into resolved_id from public.community_legacy_mappings m where m.target_type=p_route and m.target_id=p_id;
  if not found then
   return query select t.author_id,null::uuid,t.target_type,t.target_id,
    case when t.target_type='post' then 'article' else t.target_type end,t.title
   from public.legacy_public_targets t where t.target_type=p_route and t.target_id=p_id and
    case t.target_type
     when 'post' then t.target_path in ('posts/'||p_id||'.html','posts/'||p_id||'.html#commentsSection')
      or (p_id='about' and t.target_path='about.html#commentsSection')
     when 'album' then t.target_path='gallery.html?album='||p_id
     else t.target_path='moments.html#moment-'||p_id
    end;
   return;
  end if;
 else return;
 end if;

 return query select i.author_id,i.id,m.target_type,m.target_id,i.content_type,r.title
 from public.content_items i join public.content_revisions r on r.id=i.published_revision_id and r.status='approved'
 left join public.community_legacy_mappings m on m.item_id=i.id
 where i.id=resolved_id and i.deleted_at is null and
  (p_route='content' or i.content_type=case when p_route='post' then 'article' else p_route end);
end $$;

create function public.community_coin_target(p_kind text,p_id text)
returns table(owner_id uuid,target_key text,item_id uuid,legacy_type text,legacy_id text,
 title text,notice_type text,notice_id text,comment_id uuid)
language plpgsql stable set search_path='' as $$
declare c public.comments; route jsonb; subject record;
begin
 if p_kind='article' then
  return query select a.author_id,p_id,a.item_id,case when a.item_id is null then 'post' end,
   case when a.item_id is null then p_id end,a.title,
   case when a.item_id is null then 'post' else 'content' end,coalesce(a.item_id::text,p_id),null::uuid
  from public.community_coin_article(p_id) a;
 elsif p_kind='comment' then
  if p_id !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' then return;end if;
  select * into c from public.comments where id=p_id::uuid and status='approved' and user_id is not null;
  if not found then return;end if;
  route:=public.notification_comment_target(c.post_slug);
  select * into subject from public.community_coin_context(route->>'type',route->>'id');
  if not found then return;end if;
  return query select c.user_id,p_id,subject.item_id,subject.legacy_type,subject.legacy_id,
   subject.title,coalesce(subject.legacy_type,'content'),coalesce(subject.legacy_id,subject.item_id::text),c.id;
 elsif p_kind in ('album','moment') then
  select * into subject from public.community_coin_context(
   case when p_id like 'item:%' then 'content' else p_kind end,
   case when p_id like 'item:%' then substr(p_id,6) else p_id end);
  if not found or subject.content_kind<>p_kind or subject.owner_id is null then return;end if;
  return query select subject.owner_id,coalesce(subject.legacy_id,'item:'||subject.item_id::text),
   subject.item_id,subject.legacy_type,subject.legacy_id,subject.title,
   coalesce(subject.legacy_type,'content'),coalesce(subject.legacy_id,subject.item_id::text),null::uuid;
 end if;
end $$;

create function public.community_target_encouragements(p_target_kind text,p_target_id text,
 p_before timestamptz default null,p_before_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare target record; entries jsonb;
begin
 if p_target_kind is null or p_target_kind not in ('article','album','moment','comment') or p_target_id is null
  or p_target_id !~ '^([a-zA-Z0-9_-]{1,160}|item:[a-f0-9-]{36})$' or (p_before is null)<>(p_before_id is null) then
  raise exception '无效的鼓励对象或分页参数。' using errcode='22023';
 end if;
 select * into target from public.community_coin_target(p_target_kind,p_target_id);
 if not found then return jsonb_build_object('available',false,'entries','[]'::jsonb);end if;
 select coalesce(jsonb_agg(jsonb_build_object(
  'id',e.id,'amount',e.amount,'reason',e.reason,'created_at',e.created_at,
  'sender',jsonb_build_object('username',p.username,'display_name',coalesce(nullif(p.display_name,''),p.username,'已注销用户'),
   'avatar_url',case when p.avatar_url ~* '^https://[^/@?#]+/'
    and p.avatar_url !~* '/storage/v1/object/(sign|authenticated)/|[?&][^=]*(token|signature|credential)[^=]*=' then p.avatar_url end)
 ) order by e.created_at desc,e.id desc),'[]'::jsonb) into entries
 from (select id,amount,reason,created_at,sender_id from public.community_coin_events
  where kind='encouragement' and target_kind=p_target_kind and target_id=target.target_key and recipient_id=target.owner_id
   and (p_before is null or (created_at,id)<(p_before,p_before_id))
  order by created_at desc,id desc limit 6) e
 left join public.profiles p on p.id=e.sender_id;
 return jsonb_build_object('available',true,'own_target',coalesce(target.owner_id=auth.uid(),false),'entries',entries);
end $$;

create function public.community_send_target_encouragement(p_target_kind text,p_target_id text,p_amount integer,p_reason text,p_request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare sender uuid:=auth.uid(); target record; locked_target record; request_key text;
 reason_text text:=btrim(p_reason); transfer public.community_coin_events; new_balance bigint;
 label text:=case p_target_kind when 'article' then '文章' when 'album' then '图册' when 'moment' then '动态' else '评论' end;
begin
 if sender is null then raise exception '请先登录。' using errcode='42501';end if;
 if p_target_kind is null or p_target_kind not in ('article','album','moment','comment') or p_target_id is null
  or p_target_id !~ '^([a-zA-Z0-9_-]{1,160}|item:[a-f0-9-]{36})$' or p_request_id is null
  or coalesce(p_amount,0) not between 1 and 200 or coalesce(char_length(reason_text),0) not between 1 and 200
  or reason_text !~ '[^[:space:]]' then
  raise exception '每笔鼓励可送 1–200 枚拾光币，理由须为 1–200 字。' using errcode='22023';
 end if;
 request_key:='encouragement:'||sender||':'||p_request_id;
 perform pg_advisory_xact_lock(hashtextextended('community_coin:'||request_key,0));
 select * into target from public.community_coin_target(p_target_kind,p_target_id);
 select * into transfer from public.community_coin_events where source_key=request_key;
 if found then
  if transfer.target_kind is distinct from p_target_kind
   or transfer.target_id is distinct from coalesce(target.target_key,p_target_id)
   or transfer.amount<>p_amount or transfer.reason<>reason_text then
   raise exception '这笔鼓励的内容已变化，请重新提交。' using errcode='22023';
  end if;
  return jsonb_build_object('id',transfer.id,'balance',public.community_coin_balance());
 end if;
 if target.owner_id is null then raise exception using message=label||'暂时无法接收鼓励。',errcode='22023';end if;
 if target.owner_id=sender then raise exception using message='不能鼓励自己的'||label||'。',errcode='22023';end if;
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
  raise exception using message=label||'状态已变化，请刷新后重试。',errcode='22023';
 end if;

 perform public.community_coin_lock_wallets(array[sender,target.owner_id]);
 update public.community_coin_wallets set balance=balance-p_amount where user_id=sender and balance>=p_amount
 returning balance into new_balance;
 if not found then raise exception '拾光币余额不足。' using errcode='22023';end if;
 update public.community_coin_wallets set balance=balance+p_amount where user_id=target.owner_id;
 insert into public.community_coin_events(source_key,kind,recipient_id,sender_id,amount,article_slug,target_kind,target_id,reason)
 values(request_key,'encouragement',target.owner_id,sender,p_amount,case when p_target_kind='article' then target.target_key end,
  p_target_kind,target.target_key,reason_text) returning * into transfer;
 insert into public.notifications(user_id,actor_id,type,title,body,target_type,target_id,comment_id)
 values(target.owner_id,sender,'coin_encouragement','收到'||label||'鼓励',
  case when p_target_kind='comment' then '你的评论' else '《'||left(locked_target.title,160)||'》' end
  ||'收到 '||p_amount||' 枚拾光币。'||reason_text,target.notice_type,target.notice_id,target.comment_id);
 return jsonb_build_object('id',transfer.id,'balance',new_balance);
end $$;

-- Keep the published article API and its retry keys compatible with existing clients.
create or replace function public.community_article_encouragements(p_slug text,p_before timestamptz default null,p_before_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if p_slug is null or p_slug !~ '^[a-z0-9][a-z0-9-]{0,159}$' then
  raise exception '无效的文章或分页参数。' using errcode='22023';
 end if;
 result:=public.community_target_encouragements('article',p_slug,p_before,p_before_id);
 if result?'own_target' then result:=(result-'own_target')||jsonb_build_object('own_article',result->'own_target');end if;
 return result;
end $$;

create or replace function public.community_send_encouragement(p_slug text,p_amount integer,p_reason text,p_request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if p_slug is null or p_slug !~ '^[a-z0-9][a-z0-9-]{0,159}$' then
  raise exception '无效的文章。' using errcode='22023';
 end if;
 return public.community_send_target_encouragement('article',p_slug,p_amount,p_reason,p_request_id);
end $$;

revoke all on function public.community_coin_context(text,text),public.community_coin_target(text,text),
 public.community_target_encouragements(text,text,timestamptz,uuid),
 public.community_send_target_encouragement(text,text,integer,text,uuid) from public,anon,authenticated;
grant execute on function public.community_target_encouragements(text,text,timestamptz,uuid) to anon,authenticated;
grant execute on function public.community_send_target_encouragement(text,text,integer,text,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
