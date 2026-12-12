-- Account quota is decimal MB and covers personal community-assets originals.
begin;

create table public.community_upload_accounts (
 owner_id uuid primary key references auth.users(id) on delete cascade,
 last_reservation_at timestamptz not null default now()
);
create table public.community_upload_reservations (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null references public.community_upload_accounts(owner_id) on delete cascade,
 storage_project_id uuid references public.community_storage_projects(id),
 object_path text not null unique,
 original_name text not null,
 mime_type text not null,
 size_bytes bigint not null check(size_bytes between 1 and 30000000),
 recover_after timestamptz not null default (now() + interval '2 hours'),
 reclaiming boolean not null default false
);
create index community_upload_recovery on public.community_upload_reservations(owner_id,recover_after);
create table public.community_upload_cutover (
 singleton boolean primary key check(singleton),
 enabled_at timestamptz not null default now()
);
alter table public.community_upload_accounts enable row level security;
alter table public.community_upload_reservations enable row level security;
alter table public.community_upload_cutover enable row level security;
revoke all on public.community_upload_accounts,public.community_upload_reservations,public.community_upload_cutover
 from public,anon,authenticated,service_role;

create function public.community_storage_enable_gateway() returns void
language sql security definer set search_path='' as $$
 insert into public.community_upload_cutover(singleton) values(true) on conflict do nothing;
$$;
create function public.community_storage_gateway_enabled() returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.community_upload_cutover where singleton);
$$;
revoke all on function public.community_storage_enable_gateway(),public.community_storage_gateway_enabled()
 from public,anon,authenticated,service_role;
grant execute on function public.community_storage_enable_gateway() to service_role;
grant execute on function public.community_storage_gateway_enabled() to anon,authenticated,service_role;

-- Supabase's Storage API checks RLS before its internal service writes the object.
-- A declared upload length in a browser request cannot prove the stored size.
create policy community_upload_via_gateway on storage.objects as restrictive for insert to anon,authenticated
 with check(bucket_id <> 'community-assets' or not (select public.community_storage_gateway_enabled()));

-- The detached-asset migration supplies the pending remote deletion ledger.
create function public.community_storage_pending_delete_bytes(p_owner uuid) returns bigint
language sql stable security definer set search_path='' as $$select 0::bigint$$;

create function public.community_storage_usage(p_owner uuid)
returns table(used_bytes bigint,reserved_bytes bigint,limit_bytes bigint)
language sql stable security definer set search_path='' as $$
 with local_objects as (
  select o.name,case when o.metadata->>'size' ~ '^[0-9]{1,15}$' then (o.metadata->>'size')::bigint
                     else coalesce(a.size_bytes,30000000) end as bytes
  from storage.objects o left join public.user_assets a on a.storage_object_id=o.id
  where o.bucket_id='community-assets' and o.name like (p_owner::text || '/%')
    and to_jsonb(o)->>'archived_at' is null and coalesce(to_jsonb(o)->>'is_delete_marker','false')='false'
 ), remote_objects as (
  select a.object_path,a.size_bytes from public.user_assets a
  where a.owner_id=p_owner and a.storage_project_id is not null
 )
 select (coalesce((select sum(l.bytes) from local_objects l where not exists
           (select 1 from remote_objects r where r.object_path=l.name)),0)
       + coalesce((select sum(size_bytes) from remote_objects),0)
       + public.community_storage_pending_delete_bytes(p_owner))::bigint,
        coalesce((select sum(r.size_bytes) from public.community_upload_reservations r
                 where r.owner_id=p_owner and (r.storage_project_id is not null
                   or not exists(select 1 from local_objects l where l.name=r.object_path))),0)::bigint,
        30000000::bigint;
$$;

create function public.community_storage_quota() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null then raise exception 'Login required' using errcode='42501'; end if;
 return (select to_jsonb(q) || jsonb_build_object('enabled',public.community_storage_gateway_enabled())
         from public.community_storage_usage(auth.uid()) q);
end $$;

create function public.community_storage_reserve(p_owner uuid,p_project uuid,p_path text,p_name text,p_mime text,p_size bigint)
returns uuid language plpgsql security definer set search_path='' as $$
declare quota record; reservation uuid; suffix text;
begin
 if not public.community_storage_gateway_enabled() then
  raise exception 'STORAGE_GATEWAY_DISABLED' using errcode='55000';
 end if;
 suffix:=case p_mime when 'image/jpeg' then 'jpg' when 'image/png' then 'png' when 'image/webp' then 'webp'
         when 'video/mp4' then 'mp4' when 'application/pdf' then 'pdf' when 'text/plain' then 'txt' end;
 if p_owner is null or suffix is null or p_size is null or p_size < 1
    or p_name is null or char_length(p_name)>255 or char_length(btrim(p_name))=0 or p_name ~ '[/\\[:cntrl:]]'
    or p_path is null or p_path !~ ('^' || p_owner::text || '/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}[.]' || suffix || '$') then
  raise exception 'Invalid upload metadata' using errcode='22023';
 end if;
 if p_size>30000000 then raise exception 'STORAGE_QUOTA_EXCEEDED' using errcode='23514'; end if;
 if p_project is not null and not exists(
  select 1 from public.community_storage_projects where id=p_project and kind='community-assets' and active
 ) then raise exception 'Inactive storage project' using errcode='22023'; end if;

 -- All writers that can increase usage reserve first. Updating the per-owner
 -- row also forces a serialization retry for stale repeatable-read snapshots.
 insert into public.community_upload_accounts(owner_id) values(p_owner)
 on conflict(owner_id) do update set last_reservation_at=clock_timestamp();
 if exists(select 1 from public.private_object_tombstones where bucket_id='community-assets' and object_path=p_path)
    or exists(select 1 from public.user_assets where object_path=p_path)
    or exists(select 1 from storage.objects where bucket_id='community-assets' and name=p_path) then
  raise exception 'Upload path already used' using errcode='23505';
 end if;
 select * into quota from public.community_storage_usage(p_owner);
 if quota.used_bytes+quota.reserved_bytes+p_size>quota.limit_bytes then
  raise exception 'STORAGE_QUOTA_EXCEEDED' using errcode='23514';
 end if;
 insert into public.community_upload_reservations(owner_id,storage_project_id,object_path,original_name,mime_type,size_bytes)
 values(p_owner,p_project,p_path,p_name,p_mime,p_size) returning id into reservation;
 return reservation;
end $$;

create function public.community_storage_finalize(p_reservation uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare r public.community_upload_reservations; obj storage.objects;
begin
 select * into r from public.community_upload_reservations where id=p_reservation for update;
 if not found then
  if exists(select 1 from public.user_assets where id=p_reservation) then return p_reservation; end if;
  raise exception 'Unknown upload reservation' using errcode='22023';
 end if;
 if r.reclaiming then raise exception 'Upload expired and is being reclaimed' using errcode='23514'; end if;
 if r.storage_project_id is null then
  select * into obj from storage.objects o where o.bucket_id='community-assets' and o.name=r.object_path
   and to_jsonb(o)->>'archived_at' is null and coalesce(to_jsonb(o)->>'is_delete_marker','false')='false' for share;
  if obj.id is null or obj.metadata->>'size' is distinct from r.size_bytes::text
     or obj.metadata->>'mimetype' is distinct from r.mime_type then
   raise exception 'Upload contents do not match reservation' using errcode='23514';
  end if;
 end if;
 -- Only the trusted gateway calls this after the remote Storage API accepted
 -- exactly the bytes in the reservation. The primary path additionally has a FK.
 insert into public.user_assets(id,owner_id,object_path,original_name,mime_type,size_bytes,storage_object_id,storage_project_id)
 values(r.id,r.owner_id,r.object_path,r.original_name,r.mime_type,r.size_bytes,obj.id,r.storage_project_id);
 delete from public.community_upload_reservations where id=r.id;
 return r.id;
end $$;

-- Stale uploads remain charged until the gateway has removed the object or
-- confirmed it never existed. Leases let another request recover a dead worker.
create function public.community_storage_recover_uploads(p_owner uuid)
returns table(reservation_id uuid,storage_project_id uuid,object_path text)
language sql security definer set search_path='' as $$
 with expired as (
  select r.id from public.community_upload_reservations r
  where r.owner_id=p_owner and r.recover_after<=statement_timestamp()
  order by r.recover_after,r.id limit 10 for update skip locked
 )
 update public.community_upload_reservations r set reclaiming=true,recover_after=statement_timestamp()+interval '2 minutes'
 from expired where r.id=expired.id returning r.id,r.storage_project_id,r.object_path;
$$;

create function public.community_storage_cancel(p_reservation uuid) returns void
language sql security definer set search_path='' as $$
 delete from public.community_upload_reservations where id=p_reservation;
$$;

revoke all on function public.community_storage_pending_delete_bytes(uuid),public.community_storage_usage(uuid),
 public.community_storage_quota(),public.community_storage_reserve(uuid,uuid,text,text,text,bigint),
 public.community_storage_finalize(uuid),public.community_storage_recover_uploads(uuid),public.community_storage_cancel(uuid)
 from public,anon,authenticated,service_role;
grant execute on function public.community_storage_quota() to authenticated;
grant execute on function public.community_storage_reserve(uuid,uuid,text,text,text,bigint),
 public.community_storage_finalize(uuid),public.community_storage_recover_uploads(uuid),public.community_storage_cancel(uuid) to service_role;

commit;
