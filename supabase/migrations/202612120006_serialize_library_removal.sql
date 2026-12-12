begin;

-- A repeated request can arrive before the first prepare's intent becomes
-- visible. Serialize the entire prepare, including its first intent read.
alter function public.community_prepare_library_removal(uuid,uuid,text,uuid)
 rename to community_prepare_library_removal_locked;
revoke all on function public.community_prepare_library_removal_locked(uuid,uuid,text,uuid)
 from public,anon,authenticated,service_role;
create function public.community_prepare_library_removal(p_owner_id uuid,p_asset_id uuid,p_archive_path text,p_expected_project uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtextextended('community-library-removal/'||p_asset_id::text,0));
 return public.community_prepare_library_removal_locked(p_owner_id,p_asset_id,p_archive_path,p_expected_project);
end $$;
revoke all on function public.community_prepare_library_removal(uuid,uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.community_prepare_library_removal(uuid,uuid,text,uuid) to service_role;

notify pgrst,'reload schema';
commit;
