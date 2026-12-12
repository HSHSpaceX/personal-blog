-- Once a verified move commits, the retained primary object belongs to the
-- migration operator. The customer's original now lives in the destination.
begin;
create index community_storage_move_source on public.community_storage_moves(source_object_id);

create function public.community_storage_is_move_source(p_id uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.community_storage_moves where source_object_id=p_id);
$$;
revoke all on function public.community_storage_is_move_source(uuid) from public,anon,authenticated;
grant execute on function public.community_storage_is_move_source(uuid) to anon,authenticated;
create policy community_move_backup_guard on storage.objects as restrictive for all to anon,authenticated
 using(bucket_id<>'community-assets' or not public.community_storage_is_move_source(id))
 with check(bucket_id<>'community-assets' or not public.community_storage_is_move_source(id));

create or replace function public.community_storage_usage(p_owner uuid)
returns table(used_bytes bigint,reserved_bytes bigint,limit_bytes bigint)
language sql stable security definer set search_path='' as $$
 with local_objects as (
  select o.name,case when o.metadata->>'size' ~ '^[0-9]{1,15}$' then (o.metadata->>'size')::bigint
                     else coalesce(a.size_bytes,30000000) end as bytes
  from storage.objects o left join public.user_assets a on a.storage_object_id=o.id
  where o.bucket_id='community-assets' and o.name like (p_owner::text || '/%')
    and to_jsonb(o)->>'archived_at' is null and coalesce(to_jsonb(o)->>'is_delete_marker','false')='false'
    and not exists(select 1 from public.community_storage_moves m where m.source_object_id=o.id)
 )
 select (coalesce((select sum(bytes) from local_objects),0)
       + coalesce((select sum(a.size_bytes) from public.user_assets a where a.owner_id=p_owner and a.storage_project_id is not null),0)
       + public.community_storage_pending_delete_bytes(p_owner))::bigint,
        coalesce((select sum(r.size_bytes) from public.community_upload_reservations r
                 where r.owner_id=p_owner and (r.storage_project_id is not null
                   or not exists(select 1 from local_objects l where l.name=r.object_path))),0)::bigint,
        30000000::bigint;
$$;

create or replace function public.community_orphan_assets(p_limit integer default 20,p_offset integer default 0)
returns table(object_id uuid,object_path text)
language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null then raise exception 'Login required' using errcode='42501'; end if;
 perform public.community_check_page(p_limit,p_offset);
 if not exists(select 1 from storage.buckets b where b.id='community-assets' and not b.public
  and coalesce(to_jsonb(b)->>'versioning_status','DISABLED')='DISABLED') then
  raise exception 'Private bucket must remain DISABLED' using errcode='23514';
 end if;
 return query select o.id,o.name from storage.objects o
 where o.bucket_id='community-assets' and split_part(o.name,'/',1)=auth.uid()::text
   and coalesce(to_jsonb(o)->>'owner_id',auth.uid()::text)=auth.uid()::text
   and coalesce(to_jsonb(o)->>'owner',auth.uid()::text)=auth.uid()::text
   and to_jsonb(o)->>'archived_at' is null and coalesce(to_jsonb(o)->>'is_delete_marker','false')='false'
   and not public.community_storage_is_move_source(o.id)
   and not exists(select 1 from public.user_assets a where a.storage_object_id=o.id or (a.bucket_id=o.bucket_id and a.object_path=o.name))
 order by o.name,o.id limit p_limit offset p_offset;
end $$;

create or replace function public.community_prepare_orphan_delete(p_object_id uuid) returns text
language plpgsql security definer set search_path='' as $$
begin
 -- Same object-first lock order as commit_move: no race can produce an owner
 -- tombstone while the authoritative pointer is being transferred.
 perform 1 from storage.objects where id=p_object_id and bucket_id='community-assets'
  and split_part(name,'/',1)=auth.uid()::text for update;
 if not found or public.community_storage_is_move_source(p_object_id) then
  raise exception 'Orphan unavailable' using errcode='42501';
 end if;
 return public.private_object_prepare_delete('community-assets',null,p_object_id);
end $$;

create function public.community_storage_cleanup_target(p_asset uuid,p_source_object uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare moved public.community_storage_moves; asset public.user_assets;
begin
 select * into strict moved from public.community_storage_moves where asset_id=p_asset and source_object_id=p_source_object;
 select * into asset from public.user_assets where id=p_asset;
 if asset.storage_project_id=moved.storage_project_id and not asset.library_removed and asset.object_path=moved.object_path then
  return jsonb_build_object('kind','live','path',moved.object_path);
 end if;
 -- Only a confirmed library removal can retire a pointer. An unexplained
 -- missing/mismatched row must never authorize deleting the verified backup.
 if not exists(select 1 from public.private_object_tombstones t where t.bucket_id='community-assets'
    and t.object_path=moved.object_path and t.owner_id::text=split_part(moved.object_path,'/',1)) then
  raise exception 'MOVED_POINTER_CHANGED' using errcode='40001';
 end if;
 if asset.id is null then return jsonb_build_object('kind','deleted','path',moved.object_path); end if;
 if asset.library_removed and asset.object_path=moved.object_path and asset.archive_project_id=moved.storage_project_id
    and asset.publication_archive_path is not null then
  return jsonb_build_object('kind','archive','path',asset.publication_archive_path);
 end if;
 raise exception 'MOVED_POINTER_CHANGED' using errcode='40001';
end $$;
revoke all on function public.community_storage_cleanup_target(uuid,uuid) from public,anon,authenticated;
grant execute on function public.community_storage_cleanup_target(uuid,uuid) to service_role;
commit;
