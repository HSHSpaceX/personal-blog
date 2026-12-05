begin;
set local lock_timeout='5s';

-- Coalesce a user's publication changes into one short-lived dispatch request.
create table public.community_sync_requests (
 user_id uuid primary key references auth.users(id) on delete cascade,
 requested_at timestamptz not null
);
alter table public.community_sync_requests enable row level security;
revoke all on public.community_sync_requests from public,anon,authenticated;

create function public.community_queue_sync_request() returns trigger
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid();
begin
 if actor is null then return new;end if;
 insert into public.community_sync_requests(user_id,requested_at)
 values(actor,clock_timestamp())
 on conflict(user_id) do update set requested_at=greatest(public.community_sync_requests.requested_at,excluded.requested_at);
 return new;
end $$;
revoke all on function public.community_queue_sync_request() from public,anon,authenticated;

create trigger community_sync_new_public_item
 after insert on public.content_items
 for each row when(new.published_revision_id is not null and new.deleted_at is null)
 execute function public.community_queue_sync_request();
create trigger community_sync_changed_public_item
 after update of published_revision_id,deleted_at,featured on public.content_items
 for each row when(
  (new.published_revision_id is not null and new.deleted_at is null and
   (new.published_revision_id is distinct from old.published_revision_id or old.deleted_at is not null or
    (new.content_type='article' and new.featured is distinct from old.featured)))
  or (old.published_revision_id is not null and old.deleted_at is null and
   (new.published_revision_id is null or new.deleted_at is not null))
 )
 execute function public.community_queue_sync_request();
-- Deletion requests recheck the public snapshot without changing its eligibility.
create trigger community_sync_requested_deletion
 after insert on public.content_deletion_requests
 for each row when(new.status='pending' and new.published_revision_id is not null)
 execute function public.community_queue_sync_request();
create trigger community_sync_saved_site_settings
 after insert on public.community_site_settings
 for each row execute function public.community_queue_sync_request();

create function public.community_claim_sync_request() returns boolean
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); queued_at timestamptz;
begin
 if actor is null then return false;end if;
 delete from public.community_sync_requests where user_id=actor returning requested_at into queued_at;
 return coalesce(queued_at>=clock_timestamp()-interval '10 minutes',false);
end $$;
revoke all on function public.community_claim_sync_request() from public,anon,authenticated;
grant execute on function public.community_claim_sync_request() to authenticated;

-- Preserve first publication and expose the save time of an edited album's current approved revision.
create or replace function public.community_publication_export() returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(v
  || jsonb_build_object('featured',i.featured,'published_at',coalesce(m.published_at,f.approved_at,(v->>'published_at')::timestamptz))
  || case when m.item_id is not null then jsonb_build_object('legacy',jsonb_build_object('target_type',m.target_type,'target_id',m.target_id,'source_sha256',m.source_sha256,'published_at',m.published_at)) else '{}'::jsonb end
  || case when r.id<>f.approved_revision_id then jsonb_build_object('album_edited_at',r.created_at) else '{}'::jsonb end
  order by i.id),'[]'::jsonb)
 from jsonb_array_elements(public.community_publication_export_base()) v
 join public.content_items i on i.id=(v->>'id')::uuid
 left join public.community_legacy_mappings m on m.item_id=i.id
 left join public.content_first_publications f on f.item_id=i.id
 left join public.content_revisions r on i.content_type='album' and r.id=(v->>'revision_id')::uuid;
$$;

notify pgrst,'reload schema';
commit;
