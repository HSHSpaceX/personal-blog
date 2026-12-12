begin;

create table public.community_storage_projects (
 id uuid primary key default gen_random_uuid(),
 kind text not null check (kind in ('community-assets','published-media')),
 project_ref text not null check (project_ref ~ '^[a-z0-9]{20}$'),
 active boolean not null default true,
 sealed_key text not null check (char_length(sealed_key) between 40 and 4000),
 unique(kind,project_ref)
);
create unique index community_storage_active_project on public.community_storage_projects(kind) where active;
alter table public.community_storage_projects enable row level security;
revoke all on public.community_storage_projects from public,anon,authenticated,service_role;
grant select on public.community_storage_projects to service_role;

create function public.community_storage_set_project(p_kind text,p_ref text,p_sealed_key text) returns uuid
language plpgsql security definer set search_path='' as $$
declare project_id uuid;
begin
 perform pg_advisory_xact_lock(hashtextextended('community-storage/' || p_kind,0));
 update public.community_storage_projects set active=false where kind=p_kind and active and project_ref<>p_ref;
 insert into public.community_storage_projects(kind,project_ref,sealed_key) values(p_kind,p_ref,p_sealed_key)
 on conflict(kind,project_ref) do update set active=true,sealed_key=excluded.sealed_key
 returning id into project_id;
 return project_id;
end $$;
revoke all on function public.community_storage_set_project(text,text,text) from public,anon,authenticated;
grant execute on function public.community_storage_set_project(text,text,text) to service_role;

alter table public.user_assets add column storage_project_id uuid references public.community_storage_projects(id);
alter table public.user_assets add column library_removed boolean not null default false;
alter table public.user_assets add constraint community_external_object_identity check (storage_project_id is null or storage_object_id is null);

-- Preserve the installed primary Storage implementation and its version checks.
drop trigger community_registration_guard on public.user_assets;
create trigger community_registration_guard before insert or update on public.user_assets
 for each row when(not new.library_removed and new.storage_project_id is null) execute function public.private_object_guard_registration();
create function public.community_guard_remote_asset() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from public.community_storage_projects where id=new.storage_project_id and kind='community-assets')
    or not public.private_object_can_insert('community-assets',new.object_path)
    or (tg_op='UPDATE' and (new.id,new.owner_id,new.object_path,new.size_bytes,new.mime_type)
                       is distinct from (old.id,old.owner_id,old.object_path,old.size_bytes,old.mime_type)) then
  raise exception 'Invalid external storage registration' using errcode='23514';
 end if;
 return new;
end $$;
create trigger community_remote_registration_guard before insert or update on public.user_assets
 for each row when(not new.library_removed and new.storage_project_id is not null) execute function public.community_guard_remote_asset();
revoke all on function public.community_guard_remote_asset() from public,anon,authenticated;

create function public.community_lock_asset_original(p_asset public.user_assets) returns void
language plpgsql security definer set search_path='' as $$
begin
 if p_asset.storage_project_id is null then
  perform 1 from storage.objects o join storage.buckets b on b.id=o.bucket_id
   where o.id=p_asset.storage_object_id and b.id='community-assets' and not b.public
   and coalesce(to_jsonb(b)->>'versioning_status','DISABLED')='DISABLED'
   and o.name=p_asset.object_path and split_part(o.name,'/',1)=p_asset.owner_id::text
   and to_jsonb(o)->>'archived_at' is null and coalesce(to_jsonb(o)->>'is_delete_marker','false')='false'
   and coalesce(to_jsonb(o)->>'owner_id',p_asset.owner_id::text)=p_asset.owner_id::text
   and coalesce(to_jsonb(o)->>'owner',p_asset.owner_id::text)=p_asset.owner_id::text
   and o.metadata->>'size'=p_asset.size_bytes::text and o.metadata->>'mimetype'=p_asset.mime_type for share of o;
  if not found then raise exception 'Asset unavailable' using errcode='42501'; end if;
 end if;
 perform 1 from public.user_assets a where a.id=p_asset.id and a.owner_id=p_asset.owner_id
   and a.storage_object_id is not distinct from p_asset.storage_object_id
   and a.storage_project_id is not distinct from p_asset.storage_project_id for share;
 if not found then raise exception 'Asset unavailable' using errcode='42501'; end if;
end $$;
revoke all on function public.community_lock_asset_original(public.user_assets) from public,anon,authenticated;

-- A verified copy gets a durable location receipt before its primary object can be cleaned up.
create table public.community_storage_moves (
 asset_id uuid primary key, source_object_id uuid not null, object_path text not null, storage_project_id uuid not null
 references public.community_storage_projects(id), sha256 text not null check(sha256 ~ '^[a-f0-9]{64}$'),
 cleaned_at timestamptz
);
alter table public.community_storage_moves enable row level security;
revoke all on public.community_storage_moves from public,anon,authenticated,service_role;
grant select on public.community_storage_moves to service_role;
grant select on public.user_assets to service_role;

create function public.community_storage_commit_move(p_asset uuid,p_source_object uuid,p_project uuid,p_sha256 text) returns void
language plpgsql security definer set search_path='' as $$
declare asset public.user_assets;
begin
 select * into strict asset from public.user_assets where id=p_asset;
 perform public.community_lock_asset_original(asset);
 if asset.storage_project_id is not null or asset.storage_object_id is distinct from p_source_object or
    not exists(select 1 from public.community_storage_projects where id=p_project and kind='community-assets' and active) then
  raise exception 'Migration source or destination changed' using errcode='40001';
 end if;
 insert into public.community_storage_moves(asset_id,source_object_id,object_path,storage_project_id,sha256)
 values(p_asset,p_source_object,asset.object_path,p_project,p_sha256);
 update public.user_assets set storage_project_id=p_project,storage_object_id=null where id=p_asset;
end $$;
create function public.community_storage_finish_move(p_asset uuid,p_source_object uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from storage.objects where id=p_source_object) then
  raise exception 'Original is still present';
 end if;
 update public.community_storage_moves set cleaned_at=now() where asset_id=p_asset and source_object_id=p_source_object;
end $$;
revoke all on function public.community_storage_commit_move(uuid,uuid,uuid,text),public.community_storage_finish_move(uuid,uuid) from public,anon,authenticated;
grant execute on function public.community_storage_commit_move(uuid,uuid,uuid,text),public.community_storage_finish_move(uuid,uuid) to service_role;
commit;
