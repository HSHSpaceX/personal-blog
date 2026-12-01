begin;
set local lock_timeout='5s';

create index community_coin_recipient_statement
 on public.community_coin_events(recipient_id,created_at desc,id desc);
create index community_coin_sender_statement
 on public.community_coin_events(sender_id,created_at desc,id desc) where kind='encouragement';

create function public.community_coin_statement(p_direction text default 'all',
 p_before timestamptz default null,p_before_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare viewer uuid:=auth.uid(); rows jsonb; more boolean;
begin
 if viewer is null then raise exception '请先登录。' using errcode='42501';end if;
 if p_direction is null or p_direction not in ('all','income','expense') or (p_before is null)<>(p_before_id is null) then
  raise exception '无效的流水筛选或分页参数。' using errcode='22023';
 end if;

 with credits as (
  select e.*,'income'::text direction,e.sender_id counterparty_id from public.community_coin_events e
  where p_direction in ('all','income') and e.recipient_id=viewer
   and (p_before is null or (e.created_at,e.id)<(p_before,p_before_id))
  order by e.created_at desc,e.id desc limit 21
 ), debits as (
  select e.*,'expense'::text direction,e.recipient_id counterparty_id from public.community_coin_events e
  where p_direction in ('all','expense') and e.sender_id=viewer and e.kind='encouragement'
   and (p_before is null or (e.created_at,e.id)<(p_before,p_before_id))
  order by e.created_at desc,e.id desc limit 21
 ), page as (
  select * from (select * from credits union all select * from debits) combined
  order by created_at desc,id desc limit 21
 )
 select coalesce(jsonb_agg(jsonb_build_object(
  'id',e.id,'direction',e.direction,'kind',e.kind,'amount',e.amount,'created_at',e.created_at,
  'level',case when e.kind='level' then e.amount/10 end,
  'content_kind',case when e.kind='featured' then 'article' else e.target_kind end,
  'content_title',t.title,'reason',e.reason,
  'counterparty',case when e.kind='encouragement' then coalesce(nullif(p.display_name,''),p.username,'已注销用户') end
 ) order by e.created_at desc,e.id desc),'[]'::jsonb),
 (select count(*)>20 from page) into rows,more
 from (select * from page order by created_at desc,id desc limit 20) e
 left join public.profiles p on p.id=e.counterparty_id
 left join lateral public.community_coin_target(coalesce(e.target_kind,'article'),coalesce(e.target_id,e.article_slug)) t
  on e.kind<>'level';

 return jsonb_build_object(
  'balance',public.community_coin_balance(),
  'income',coalesce((select sum(amount) from public.community_coin_events where recipient_id=viewer),0),
  'expense',coalesce((select sum(amount) from public.community_coin_events where sender_id=viewer and kind='encouragement'),0),
  'entries',rows,'has_more',more
 );
end $$;

revoke all on function public.community_coin_statement(text,timestamptz,uuid) from public,anon,authenticated;
grant execute on function public.community_coin_statement(text,timestamptz,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
