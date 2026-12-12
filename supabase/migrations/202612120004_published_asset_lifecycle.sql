begin;

alter table public.user_assets add column archive_project_id uuid references public.community_storage_projects(id);
alter table public.user_assets add column publication_archive_path text;
alter table public.user_assets add constraint community_library_archive_location check (
 (not library_removed and archive_project_id is null and publication_archive_path is null) or
 (library_removed and storage_object_id is null and storage_project_id is null and
  publication_archive_path is not null and
  publication_archive_path='publication-archive/'||id::text||'.'||split_part(object_path,'.',2))
);

-- An owner may discard a referenced original only after the publisher has actually
-- completed at least one publication with that attachment.
create table public.community_published_asset_history (
 asset_id uuid primary key references public.user_assets(id) on delete cascade
);
alter table public.community_published_asset_history enable row level security;
revoke all on public.community_published_asset_history from public,anon,authenticated;
create function public.community_remember_published_assets() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 insert into public.community_published_asset_history(asset_id)
 select asset_id from public.revision_assets where revision_id=new.published_revision_id on conflict do nothing;
 return new;
end $$;
revoke all on function public.community_remember_published_assets() from public,anon,authenticated;
create trigger community_remember_published_assets after insert or update on public.community_publication_state
 for each row when (new.status='published' and new.published_revision_id is not null)
 execute function public.community_remember_published_assets();
insert into public.community_published_asset_history(asset_id)
select distinct ra.asset_id from public.community_publication_state s
 join public.revision_assets ra on ra.revision_id=s.published_revision_id where s.published_at is not null;

-- Preserve the route after registry detachment, including across an uncertain HTTP result.
create table public.community_remote_asset_deletes (
 asset_id uuid primary key, owner_id uuid not null references auth.users(id) on delete cascade,
 storage_project_id uuid references public.community_storage_projects(id), object_path text not null,
 archive_path text, mime_type text not null, size_bytes bigint not null check(size_bytes>0)
);
create index community_pending_asset_deletes_owner on public.community_remote_asset_deletes(owner_id);
alter table public.community_remote_asset_deletes enable row level security;
revoke all on public.community_remote_asset_deletes from public,anon,authenticated;
grant select on public.community_remote_asset_deletes to service_role;
create or replace function public.community_storage_pending_delete_bytes(p_owner uuid) returns bigint
language sql stable security definer set search_path='' as $$
 select coalesce(sum(size_bytes),0)::bigint from public.community_remote_asset_deletes
 where owner_id=p_owner and storage_project_id is not null;
$$;
revoke all on function public.community_storage_pending_delete_bytes(uuid) from public,anon,authenticated;

create function public.community_get_asset_delete_plan(p_owner uuid,p_asset_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare asset public.user_assets; pending public.community_remote_asset_deletes; archive_path text;
begin
 select * into pending from public.community_remote_asset_deletes where asset_id=p_asset_id and owner_id=p_owner;
 if found then return to_jsonb(pending);end if;
 select * into asset from public.user_assets where id=p_asset_id and owner_id=p_owner and not library_removed;
 if not found then raise exception '找不到可删除的个人素材。' using errcode='42501';end if;
 if exists(select 1 from public.revision_assets where asset_id=asset.id) then
  if not exists(select 1 from public.community_published_asset_history where asset_id=asset.id) then
   raise exception '素材仍在草稿或待同步的内容中使用。请先移除引用，或等待内容发布完成。' using errcode='23503';
  end if;
  archive_path:='publication-archive/'||asset.id::text||'.'||split_part(asset.object_path,'.',2);
 end if;
 return jsonb_build_object('asset_id',asset.id,'owner_id',asset.owner_id,'storage_project_id',asset.storage_project_id,
  'object_path',asset.object_path,'archive_path',archive_path,'mime_type',asset.mime_type,'size_bytes',asset.size_bytes);
end $$;
revoke all on function public.community_get_asset_delete_plan(uuid,uuid) from public,anon,authenticated;
create function public.community_asset_delete_plan(p_asset_id uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select public.community_get_asset_delete_plan(auth.uid(),p_asset_id);
$$;
revoke all on function public.community_asset_delete_plan(uuid) from public,anon,authenticated;
grant execute on function public.community_asset_delete_plan(uuid) to authenticated;

-- The authenticated worker has already copied and verified the immutable source when
-- archive_path is present. Recheck references under the same locks used to save revisions.
create function public.community_prepare_library_removal(p_owner_id uuid,p_asset_id uuid,p_archive_path text,p_expected_project uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare asset public.user_assets; plan jsonb;
begin
 if exists(select 1 from public.community_remote_asset_deletes where asset_id=p_asset_id and owner_id=p_owner_id) then
  plan:=public.community_get_asset_delete_plan(p_owner_id,p_asset_id);
  if (plan->>'storage_project_id')::uuid is distinct from p_expected_project then
   raise exception '素材已移动，请重新删除。' using errcode='40001';end if;
  return plan;
 end if;
 select * into asset from public.user_assets where id=p_asset_id and owner_id=p_owner_id;
 if asset.id is null then raise exception 'Asset unavailable' using errcode='42501';end if;
 if not asset.library_removed then perform public.community_lock_asset_original(asset);end if;
 perform 1 from public.user_assets where id=asset.id for update;
 plan:=public.community_get_asset_delete_plan(p_owner_id,p_asset_id);
 if (plan->>'storage_project_id')::uuid is distinct from p_expected_project or plan->>'archive_path' is distinct from p_archive_path then
  raise exception '素材的引用状态已改变，请再次删除。' using errcode='40001';end if;
 insert into public.community_remote_asset_deletes(asset_id,owner_id,storage_project_id,object_path,archive_path,mime_type,size_bytes)
 values(asset.id,asset.owner_id,asset.storage_project_id,asset.object_path,p_archive_path,asset.mime_type,asset.size_bytes)
 on conflict(asset_id) do nothing;
 insert into public.private_object_tombstones(bucket_id,object_path,owner_id)
 values('community-assets',asset.object_path,asset.owner_id) on conflict do nothing;
 if asset.storage_project_id is null then
  insert into public.community_asset_delete_intents(owner_id,object_path,deletion_kind) values(asset.owner_id,asset.object_path,'registered')
  on conflict do nothing;
 end if;
 if p_archive_path is null then delete from public.user_assets where id=asset.id;
 else
  update public.user_assets set library_removed=true,publication_archive_path=p_archive_path,archive_project_id=storage_project_id,
   storage_project_id=null,storage_object_id=null where id=asset.id;
 end if;
 return plan;
end $$;
revoke all on function public.community_prepare_library_removal(uuid,uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.community_prepare_library_removal(uuid,uuid,text,uuid) to service_role;
create function public.community_finish_remote_asset_delete(p_asset_id uuid,p_owner_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare pending public.community_remote_asset_deletes;
begin
 select * into pending from public.community_remote_asset_deletes where asset_id=p_asset_id and owner_id=p_owner_id for update;
 if not found then return;end if;
 if pending.storage_project_id is null then
  if exists(select 1 from storage.objects o where o.bucket_id='community-assets' and o.name=pending.object_path
     and to_jsonb(o)->>'archived_at' is null and coalesce(to_jsonb(o)->>'is_delete_marker','false')='false') then
   raise exception 'Private object deletion is still pending' using errcode='40001';end if;
  delete from public.community_asset_delete_intents where object_path=pending.object_path and owner_id=p_owner_id;
 end if;
 delete from public.community_remote_asset_deletes where asset_id=p_asset_id and owner_id=p_owner_id;
end $$;
revoke all on function public.community_finish_remote_asset_delete(uuid,uuid) from public,anon,authenticated;
grant execute on function public.community_finish_remote_asset_delete(uuid,uuid) to service_role;

drop function public.community_assets_page(text,text,integer,integer);
create function public.community_assets_page(p_search text default '',p_kind text default 'all',p_limit integer default 20,p_offset integer default 0)
returns table(id uuid,original_name text,mime_type text,size_bytes bigint,created_at timestamptz,reference_count bigint,can_remove boolean)
language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null then raise exception 'Login required' using errcode='42501';end if;
 perform public.community_check_page(p_limit,p_offset);
 if p_search is null or char_length(p_search)>120 or p_kind is null or p_kind not in ('all','image','video','document') then
  raise exception 'Invalid asset filter' using errcode='22023';end if;
 return query select a.id,a.original_name,a.mime_type,a.size_bytes,a.created_at,refs.n,
  refs.n=0 or exists(select 1 from public.community_published_asset_history h where h.asset_id=a.id)
 from public.user_assets a cross join lateral(select count(*) n from public.revision_assets r where r.asset_id=a.id) refs
 where a.owner_id=auth.uid() and not a.library_removed and strpos(lower(a.original_name),lower(p_search))>0
  and (p_kind='all' or (p_kind='image' and a.mime_type like 'image/%') or (p_kind='video' and a.mime_type like 'video/%')
       or (p_kind='document' and a.mime_type in ('application/pdf','text/plain')))
 order by a.created_at desc,a.id limit p_limit offset p_offset;
end $$;
revoke all on function public.community_assets_page(text,text,integer,integer) from public,anon,authenticated;
grant execute on function public.community_assets_page(text,text,integer,integer) to authenticated;

-- A removed personal asset can be carried forward in the same work. Its
-- remaining source belongs to the site's publication history, outside the library.
create or replace function public.community_save_revision(p_item_id uuid,p_title text,p_body jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare item public.content_items; rid uuid; next_no integer; ids uuid[]; aid uuid; asset public.user_assets;
begin
 select * into item from public.content_items where id=p_item_id for update;
 if auth.uid() is null or item.author_id is distinct from auth.uid() or item.deleted_at is not null then
  raise exception 'Content unavailable' using errcode='42501';end if;
 if p_title is null or char_length(p_title)>160 or char_length(btrim(p_title))<1 then
  raise exception 'Invalid content title' using errcode='22023';end if;
 ids:=public.community_validate_body(item.content_type,p_body);
 for aid in select id from unnest(ids) id order by id loop
  select * into asset from public.user_assets where id=aid and owner_id=item.author_id;
  if asset.id is null then raise exception 'Asset unavailable' using errcode='42501';end if;
  if not asset.library_removed then perform public.community_lock_asset_original(asset);end if;
  select * into asset from public.user_assets where id=aid and owner_id=item.author_id for update;
  if asset.id is null or (asset.library_removed and not exists(select 1 from public.revision_assets ra
    join public.content_revisions r on r.id=ra.revision_id where r.item_id=item.id and ra.asset_id=aid)) then
   raise exception 'Asset unavailable' using errcode='42501';end if;
  if item.content_type='album' and asset.mime_type not in ('image/jpeg','image/png','image/webp') then
   raise exception 'Album photos must be images' using errcode='22023';end if;
 end loop;
 select coalesce(max(revision_no),0)+1 into next_no from public.content_revisions where item_id=p_item_id;
 insert into public.content_revisions(item_id,revision_no,title,body) values(p_item_id,next_no,p_title,p_body) returning id into rid;
 insert into public.revision_assets(revision_id,asset_id) select rid,id from unnest(ids) id;
 return rid;
end $$;

create or replace function public.community_check_revision_assets() returns trigger
language plpgsql security definer set search_path='' as $$
declare kind text; owner uuid; ids uuid[]; actual uuid[];
begin
 select content_type,author_id into kind,owner from public.content_items where id=new.item_id;
 ids:=public.community_validate_body(kind,new.body);
 select coalesce(array_agg(id order by id),'{}'::uuid[]) into ids from unnest(ids) id;
 select coalesce(array_agg(asset_id order by asset_id),'{}'::uuid[]) into actual from public.revision_assets where revision_id=new.id;
 if ids<>actual or exists(select 1 from public.revision_assets r join public.user_assets a on a.id=r.asset_id
    where r.revision_id=new.id and (a.owner_id<>owner or
      (a.storage_object_id is null and a.storage_project_id is null and not a.library_removed))) then
  raise exception 'Invalid revision asset references' using errcode='22023';end if;
 return new;
end $$;

create or replace function public.community_publication_export_base() returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'revision_id',r.id,'content_type',i.content_type,'slug',i.slug,
  'title',r.title,'body',r.body,'published_at',r.resolved_at,
  'author',jsonb_build_object('username',p.username,'display_name',p.display_name,'avatar_url',p.avatar_url),
  'assets',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'owner_id',a.owner_id,'bucket_id',a.bucket_id,
   'object_path',a.object_path,'original_name',a.original_name,'mime_type',a.mime_type,'size_bytes',a.size_bytes,
   'storage_project_id',coalesce(a.storage_project_id,a.archive_project_id),'publication_archive_path',a.publication_archive_path,
   'storage_metadata',case when a.storage_project_id is not null or a.library_removed then
      jsonb_build_object('size',a.size_bytes,'mimetype',a.mime_type) else o.metadata end) order by a.id)
   from public.revision_assets ra join public.user_assets a on a.id=ra.asset_id
   left join storage.objects o on o.id=a.storage_object_id and o.bucket_id='community-assets' and o.name=a.object_path
   where ra.revision_id=r.id),'[]'::jsonb)) order by i.id),'[]'::jsonb)
 from public.content_items i join public.content_revisions r on r.id=i.published_revision_id and r.status='approved'
 join public.profiles p on p.id=i.author_id;
$$;
notify pgrst,'reload schema';
commit;
