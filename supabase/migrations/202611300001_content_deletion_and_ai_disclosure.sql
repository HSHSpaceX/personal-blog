begin;
set local lock_timeout='5s';

-- An earlier release may already have the deletion request table.
create table if not exists public.content_deletion_requests (
 id uuid primary key default gen_random_uuid(),
 item_id uuid not null references public.content_items(id) on delete cascade,
 requester_id uuid not null references auth.users(id) on delete cascade,
 reason text not null default '' check(octet_length(reason)<=1000),
 status text not null default 'pending' check(status in ('pending','approved','rejected')),
 reviewer_id uuid references auth.users(id) on delete set null,
 decision_reason text check(decision_reason is null or char_length(btrim(decision_reason)) between 1 and 2000),
 created_at timestamptz not null default now(),
 resolved_at timestamptz,
 check((status='pending')=(resolved_at is null)),
 check((status='rejected')=(decision_reason is not null))
);
alter table public.content_deletion_requests add column if not exists published_revision_id uuid;
update public.content_deletion_requests d set published_revision_id=i.published_revision_id
from public.content_items i where d.item_id=i.id and d.status='pending' and d.published_revision_id is null;
create unique index if not exists content_deletion_one_pending on public.content_deletion_requests(item_id) where status='pending';
create index if not exists content_deletion_requests_item on public.content_deletion_requests(item_id,created_at desc,id desc);
create index if not exists content_deletion_requests_queue on public.content_deletion_requests(status,created_at);
alter table public.content_deletion_requests enable row level security;
revoke all on public.content_deletion_requests from public,anon,authenticated;
grant select on public.content_deletion_requests to authenticated;
drop policy if exists content_deletion_requests_visible on public.content_deletion_requests;
create policy content_deletion_requests_visible on public.content_deletion_requests for select to authenticated
 using(requester_id=(select auth.uid()) or public.is_admin());

-- Keep the existing document, media and size validation for every other field.
alter function public.community_validate_body(text,jsonb) rename to community_validate_body_before_ai_disclosure;
create function public.community_validate_body(p_type text,p_body jsonb) returns uuid[]
language plpgsql immutable set search_path='' as $$
begin
 if jsonb_typeof(p_body)='object' and p_body ? 'contains_ai_generated_content' then
  if p_type is distinct from 'article' or jsonb_typeof(p_body->'contains_ai_generated_content')<>'boolean'
    or octet_length(p_body::text)>1048576 then
   raise exception 'Invalid article AI disclosure' using errcode='22023';
  end if;
  return public.community_validate_body_before_ai_disclosure(p_type,p_body-'contains_ai_generated_content');
 end if;
 return public.community_validate_body_before_ai_disclosure(p_type,p_body);
end $$;
revoke all on function public.community_validate_body(text,jsonb) from public,anon,authenticated;

create function public.community_delete_draft(p_item_id uuid,p_revision_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare item public.content_items; latest public.content_revisions; last_submission integer;
begin
 select * into item from public.content_items where id=p_item_id;
 if auth.uid() is null or item.author_id is distinct from auth.uid() then
  raise exception '只能删除自己的草稿。' using errcode='42501';
 end if;
 perform public.community_cycle_lock(item.author_id,item.content_type);
 select * into item from public.content_items where id=p_item_id for update;
 if item.author_id is distinct from auth.uid() then raise exception '只能删除自己的草稿。' using errcode='42501';end if;
 if item.deleted_at is not null then return;end if;
 select * into latest from public.content_revisions where item_id=item.id order by revision_no desc limit 1;
 if latest.id is distinct from p_revision_id then
  if exists(select 1 from public.community_management_audit
    where actor_id=auth.uid() and action='delete_draft' and item_id=item.id and revision_id=p_revision_id) then return;end if;
  raise exception '草稿状态已变化，请刷新后重试。' using errcode='22023';
 end if;
 if exists(select 1 from public.content_revisions where item_id=item.id and status='pending') then
  raise exception '请等待当前版本审核完成。' using errcode='22023';
 end if;
 if item.published_revision_id is null then
  if latest.id is not null and latest.status not in ('draft','rejected') then
   raise exception '只有未发布的草稿可以直接删除。' using errcode='22023';
  end if;
  update public.content_items set deleted_at=now() where id=item.id;
  update public.content_review_cycles set gate_item_id=null
  where user_id=item.author_id and content_type=item.content_type and gate_item_id=item.id;
 else
  select max(revision_no) into last_submission from public.content_revisions where item_id=item.id and status<>'draft';
  if latest.status is distinct from 'draft' or latest.revision_no<=last_submission then
   raise exception '已发布内容需要提交删除申请。' using errcode='22023';
  end if;
  delete from public.community_article_preferences p using public.content_revisions r
  where p.revision_id=r.id and r.item_id=item.id and r.status='draft' and r.revision_no>last_submission;
  delete from public.content_revisions where item_id=item.id and status='draft' and revision_no>last_submission;
 end if;
 insert into public.community_management_audit(actor_id,action,item_id,revision_id)
 values(auth.uid(),'delete_draft',item.id,latest.id);
end $$;

-- An editor opened on a discarded revision cannot recreate it through autosave.
create function public.community_save_revision(p_item_id uuid,p_title text,p_body jsonb,p_base_revision_id uuid) returns uuid
language plpgsql security definer set search_path='' as $$
begin
 perform 1 from public.content_items where id=p_item_id and author_id=auth.uid() and deleted_at is null for update;
 if not found or not exists(select 1 from public.content_revisions where id=p_base_revision_id and item_id=p_item_id) then
  raise exception '打开的草稿已删除或不可编辑，请返回账户中心。' using errcode='22023';
 end if;
 return public.community_save_revision(p_item_id,p_title,p_body);
end $$;

create or replace function public.community_request_deletion(p_item_id uuid,p_reason text default '') returns uuid
language plpgsql security definer set search_path='' as $$
declare item public.content_items; request_id uuid;
begin
 select * into item from public.content_items where id=p_item_id;
 if auth.uid() is null or item.author_id is distinct from auth.uid() then
  raise exception '只能为自己的内容提交删除申请。' using errcode='42501';
 end if;
 if p_reason is null or char_length(btrim(p_reason))>250 then
  raise exception '删除原因最多 250 字。' using errcode='22023';
 end if;
 perform public.community_cycle_lock(item.author_id,item.content_type);
 select * into item from public.content_items where id=p_item_id for update;
 if item.author_id is distinct from auth.uid() then raise exception '只能为自己的内容提交删除申请。' using errcode='42501';end if;
 if item.content_type not in ('article','album') or item.deleted_at is not null or item.published_revision_id is null then
  raise exception '只有已发布的文章和图册可以申请删除。' using errcode='22023';
 end if;
 select id into request_id from public.content_deletion_requests where item_id=item.id and status='pending';
 if found then return request_id;end if;
 if exists(select 1 from public.content_revisions where item_id=item.id and status='pending') then
  raise exception '请等待当前版本审核完成后再申请删除。' using errcode='22023';
 end if;
 insert into public.content_deletion_requests(item_id,requester_id,reason,published_revision_id)
 values(item.id,auth.uid(),btrim(p_reason),item.published_revision_id) returning id into request_id;
 insert into public.community_management_audit(actor_id,action,item_id,revision_id,details)
 values(auth.uid(),'request_deletion',item.id,item.published_revision_id,jsonb_build_object('request',request_id));
 return request_id;
end $$;

create or replace function public.community_review_deletion(p_request_id uuid,p_decision text,p_rejection_reason text) returns void
language plpgsql security definer set search_path='' as $$
declare req public.content_deletion_requests; item public.content_items; review_reason text:=btrim(p_rejection_reason);
begin
 if auth.uid() is null or not public.is_admin() then raise exception 'Admin required' using errcode='42501';end if;
 if p_decision is null or p_decision not in ('approved','rejected')
  or (p_decision='approved' and review_reason is not null)
  or (p_decision='rejected' and coalesce(char_length(review_reason),0) not between 1 and 2000) then
  raise exception '请提供有效的审核决定和拒绝原因。' using errcode='22023';
 end if;
 select i.* into item from public.content_items i join public.content_deletion_requests d on d.item_id=i.id
 where d.id=p_request_id;
 if not found then raise exception '删除申请不存在。' using errcode='22023';end if;
 -- Align with submission/review: cycle, item, then the associated request.
 perform public.community_cycle_lock(item.author_id,item.content_type);
 select * into item from public.content_items where id=item.id for update;
 select * into req from public.content_deletion_requests where id=p_request_id for update;
 if req.status=p_decision then return;end if;
 if req.status is distinct from 'pending' then raise exception '删除申请已处理。' using errcode='22023';end if;
 if p_decision='approved' then
  if item.deleted_at is not null or item.published_revision_id is null
   or item.published_revision_id is distinct from req.published_revision_id
   or exists(select 1 from public.content_revisions where item_id=item.id and status='pending') then
   raise exception '公开版本已变化，请拒绝此申请并请作者重新提交。' using errcode='22023';
  end if;
  update public.content_items set published_revision_id=null,deleted_at=now() where id=item.id;
 end if;
 update public.content_deletion_requests set status=p_decision,reviewer_id=auth.uid(),decision_reason=review_reason,resolved_at=now()
 where id=req.id;
 insert into public.community_management_audit(actor_id,action,item_id,revision_id,details)
 values(auth.uid(),case when p_decision='approved' then 'approve_deletion' else 'reject_deletion' end,
  item.id,req.published_revision_id,jsonb_build_object('request',req.id,'reason',review_reason));
 if item.author_id<>auth.uid() then
  insert into public.notifications(user_id,actor_id,type,title,body,target_type,target_id)
  values(item.author_id,auth.uid(),
   case when p_decision='approved' then 'content_deleted' else 'deletion_request_returned' end,
   case when p_decision='approved' then '删除申请已通过' else '删除申请未通过' end,
   case when p_decision='approved' then '内容将在站点同步部署后下架。' else review_reason end,
   'content',item.id::text);
 end if;
end $$;

create function public.community_guard_pending_deletion() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.content_deletion_requests where item_id=new.item_id and status='pending') then
  raise exception '此内容正在审核删除申请，请等待处理完成。' using errcode='22023';
 end if;
 return new;
end $$;
create trigger content_pending_deletion_guard before update of status on public.content_revisions
for each row when (old.status is distinct from new.status and new.status in ('pending','approved'))
execute function public.community_guard_pending_deletion();

alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check check(type in
 ('comment_approved','comment_rejected','comment_reply','comment_like','follow','content_approved','content_rejected',
  'content_returned','content_trashed','content_featured','comment_edit_approved','comment_edit_rejected','content_like',
  'content_comment','direct_message','content_deleted','deletion_request_returned'));

create or replace function public.community_review_queue(p_type text default 'all',p_status text default 'pending',p_search text default '',p_newest boolean default false,p_limit integer default 20,p_offset integer default 0)
returns setof jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or not public.is_admin() then raise exception 'Admin required' using errcode='42501';end if;
 perform public.community_check_page(p_limit,p_offset);
 if p_type not in ('all','article','moment','album','comment') or p_status not in ('all','pending','approved','returned','trashed') or char_length(p_search)>120 then raise exception 'Invalid review filter' using errcode='22023';end if;
 return query with entries as (
 select r.id,'content'::text kind,i.content_type type,i.author_id,r.title,r.submitted_at as submitted,
 case when v.review_outcome='trashed' and tr.restored_at is not null then 'returned' else coalesce(v.review_outcome,r.status) end status,r.body,coalesce(old.body,'{}'::jsonb) previous_body,old.title previous_title,
 i.published_revision_id is not null as is_edit,coalesce((v.policy_snapshot->>'review_due')::boolean,false) as review_due
 from public.content_reviews v join public.content_revisions r on r.id=v.revision_id join public.content_items i on i.id=r.item_id left join public.content_revisions old on old.id=i.published_revision_id and old.id<>r.id left join public.content_revision_trash tr on tr.revision_id=r.id
 where i.deleted_at is null
 union all
 select d.id,'deletion',i.content_type,d.requester_id,coalesce(r.title,i.draft_title,i.slug),d.created_at,
 case when d.status='rejected' then 'returned' else d.status end,
 jsonb_build_object('reason',d.reason,'decision_reason',d.decision_reason),coalesce(r.body,'{}'::jsonb),r.title,false,false
 from public.content_deletion_requests d join public.content_items i on i.id=d.item_id
 left join public.content_revisions r on r.id=coalesce(d.published_revision_id,i.published_revision_id)
 union all
 select c.id,'comment','comment',c.user_id,'评论',c.created_at,case when t.target_id is not null and t.restored_at is null then 'trashed' when c.status='rejected' then 'returned' else c.status end,jsonb_build_object('text',c.content),'{}',null,false,false from public.comments c left join public.community_comment_trash t on t.kind='comment' and t.target_id=c.id
 union all
 select c.id,'comment_edit','comment',c.author_id,'评论修改',c.created_at,case when t.target_id is not null and t.restored_at is null then 'trashed' when c.status='rejected' then 'returned' else c.status end,jsonb_build_object('text',c.proposed_content),jsonb_build_object('text',c.previous_content),null,true,false from public.comment_edits c left join public.community_comment_trash t on t.kind='comment_edit' and t.target_id=c.id
 ) select to_jsonb(e)||jsonb_build_object('author',jsonb_build_object('username',p.username,'display_name',p.display_name,'avatar_url',p.avatar_url))
 from entries e left join public.profiles p on p.id=e.author_id
 where (p_type='all' or e.type=p_type) and (p_status='all' or e.status=p_status)
 and (p_search='' or strpos(lower(coalesce(p.username,'')||' '||coalesce(p.display_name,'')||' '||coalesce(e.author_id::text,'')),lower(p_search))>0)
 order by case when p_newest then e.submitted end desc,case when not p_newest then e.submitted end asc,e.id limit p_limit offset p_offset;
end $$;

create or replace function public.community_review_count() returns bigint
language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or not public.is_admin() then raise exception 'Admin required' using errcode='42501';end if;
 return (select count(*) from public.content_reviews where status='pending')
      +(select count(*) from public.content_deletion_requests where status='pending')
      +(select count(*) from public.comments where status='pending')
      +(select count(*) from public.comment_edits where status='pending');
end $$;

-- Private draft identifiers must not enter the public snapshot.
create or replace function public.community_deleted_export() returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'type',i.content_type,'legacy_id',m.target_id) order by i.id),'[]'::jsonb)
 from public.content_items i left join public.community_legacy_mappings m on m.item_id=i.id
 where i.deleted_at is not null and (m.item_id is not null or exists(
  select 1 from public.content_revisions r where r.item_id=i.id and r.status='approved'));
$$;

revoke all on function public.community_delete_draft(uuid,uuid),public.community_save_revision(uuid,text,jsonb,uuid),
 public.community_request_deletion(uuid,text),public.community_review_deletion(uuid,text,text),public.community_guard_pending_deletion()
 from public,anon,authenticated;
grant execute on function public.community_delete_draft(uuid,uuid),public.community_save_revision(uuid,text,jsonb,uuid),
 public.community_request_deletion(uuid,text),public.community_review_deletion(uuid,text,text) to authenticated;
do $$begin
 if to_regprocedure('public.community_delete_draft(uuid)') is not null then
  revoke all on function public.community_delete_draft(uuid) from public,anon,authenticated;
 end if;
end$$;
notify pgrst,'reload schema';
commit;
