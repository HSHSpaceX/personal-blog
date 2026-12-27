-- 邮箱访客可选预设头像（2026-12-27）
-- 访客不能上传图片，但可以从站点内置的 8 个预设头像（assets/guest-avatars/avatar-1..8.png）里挑一个；
-- GitHub 访客仍然同步 GitHub 头像，不受影响。
-- 本次替换 community_guest_identify / community_guest_comment（新增 p_avatar 参数），
-- 并新增 community_guest_set_avatar 供已有关联 token 的邮箱访客即时改头像。
begin;
set local lock_timeout='5s';

create function public.guest_clean_avatar(p_avatar text) returns text
language sql immutable set search_path='' as $$
  select case when coalesce(p_avatar, '') ~ '^assets/guest-avatars/avatar-[1-8]\.png$' then p_avatar else null end;
$$;

drop function public.community_guest_identify(text, text);
create function public.community_guest_identify(p_name text, p_email text, p_avatar text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  clean_name text := public.guest_clean_name(p_name);
  clean_email text := public.guest_clean_email(p_email);
  avatar_action text := case when p_avatar is null then null
    when public.guest_clean_avatar(p_avatar) is not null then p_avatar else '' end;
  guest public.guest_authors;
  new_token text;
begin
  if clean_name is null then raise exception 'Name is required' using errcode='22023'; end if;
  if clean_email is null then raise exception 'A valid email is required' using errcode='22023'; end if;
  select * into guest from public.guest_authors where provider = 'email' and email = clean_email;
  if guest.id is null then
    new_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
    insert into public.guest_authors(provider, display_name, email, avatar_url, token)
    values ('email', clean_name, clean_email, nullif(avatar_action, ''), new_token) returning * into guest;
  elsif guest.display_name is distinct from clean_name
    or (avatar_action is not null and guest.avatar_url is distinct from nullif(avatar_action, '')) then
    update public.guest_authors set display_name = clean_name,
      avatar_url = case when avatar_action is null then avatar_url else nullif(avatar_action, '') end
    where id = guest.id returning * into guest;
  end if;
  return jsonb_build_object('id', guest.id, 'provider', guest.provider, 'display_name', guest.display_name,
    'email', guest.email, 'email_hint', guest.email_hint, 'avatar_url', guest.avatar_url, 'token', guest.token);
end;
$$;

create function public.community_guest_set_avatar(p_token text, p_avatar text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  guest public.guest_authors;
  avatar_action text := case when public.guest_clean_avatar(p_avatar) is not null then p_avatar else '' end;
begin
  if p_token is null or char_length(p_token) < 16 then
    raise exception 'Guest identity required' using errcode='42501';
  end if;
  select * into guest from public.guest_authors where token = p_token;
  if guest.id is null then raise exception 'Guest identity required' using errcode='42501'; end if;
  /* GitHub 访客的头像由 GitHub 同步，这里只改邮箱访客的头像。 */
  if guest.provider = 'email' and guest.avatar_url is distinct from nullif(avatar_action, '') then
    update public.guest_authors set avatar_url = nullif(avatar_action, '') where id = guest.id returning * into guest;
  end if;
  return jsonb_build_object('id', guest.id, 'provider', guest.provider, 'avatar_url', guest.avatar_url);
end;
$$;

drop function public.community_guest_comment(text, text, text, text, text, uuid);
create function public.community_guest_comment(
  p_slug text,
  p_nick text,
  p_email text,
  p_token text,
  p_content text,
  p_parent_id uuid default null,
  p_avatar text default null
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  clean_slug text := btrim(coalesce(p_slug, ''));
  clean_content text;
  clean_name text;
  clean_email text;
  avatar_action text := case when p_avatar is null then null
    when public.guest_clean_avatar(p_avatar) is not null then p_avatar else '' end;
  guest public.guest_authors;
  new_id uuid;
  new_token text;
begin
  if char_length(clean_slug) not between 1 and 160 then
    raise exception 'Invalid page for guest comments' using errcode='22023';
  end if;

  -- 已有关联身份（GitHub 或之前用邮箱评论过）：按 token 识别。
  if p_token is not null and char_length(p_token) >= 16 then
    select * into guest from public.guest_authors where token = p_token;
  end if;
  if guest.id is null then
    clean_name := public.guest_clean_name(p_nick);
    clean_email := public.guest_clean_email(p_email);
    if clean_name is null then raise exception 'Name is required' using errcode='22023'; end if;
    if clean_email is null then raise exception 'A valid email is required' using errcode='22023'; end if;
    select * into guest from public.guest_authors where provider = 'email' and email = clean_email;
    if guest.id is null then
      new_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
      insert into public.guest_authors(provider, display_name, email, avatar_url, token)
      values ('email', clean_name, clean_email, nullif(avatar_action, ''), new_token) returning * into guest;
    elsif guest.display_name is distinct from clean_name
      or (avatar_action is not null and guest.avatar_url is distinct from nullif(avatar_action, '')) then
      update public.guest_authors set display_name = clean_name,
        avatar_url = case when avatar_action is null then avatar_url else nullif(avatar_action, '') end
      where id = guest.id returning * into guest;
    end if;
  elsif guest.provider = 'email' and avatar_action is not null and guest.avatar_url is distinct from nullif(avatar_action, '') then
    -- 用 token 评论的邮箱访客：顺便更新头像选择。
    update public.guest_authors set avatar_url = nullif(avatar_action, '') where id = guest.id returning * into guest;
  end if;

  clean_content := btrim(regexp_replace(coalesce(p_content, ''), '[[:cntrl:]]', '', 'g'));
  if char_length(clean_content) = 0 then
    raise exception 'Comment content is required' using errcode='22023';
  end if;
  if char_length(clean_content) > 1000 then
    raise exception 'Guest comment is too long' using errcode='22023';
  end if;

  if clean_content ~* '!\[[^\]]*\]\('
     or clean_content ~* '<\s*(img|picture|source|svg|video|audio|iframe|object|embed)(\s|>|/)'
     or clean_content ~* 'data:image/'
     or clean_content ~* '/storage/v1/object/'
     or clean_content ~* '/api/public-image/'
     or clean_content ~* 'api/community-storage'
     or clean_content ~* 'https?://[^[:space:])]+\.(png|jpe?g|gif|webp|svg|bmp|avif)([?)#[:space:]]|$)'
  then
    raise exception 'Images are not allowed in guest comments' using errcode='22023';
  end if;

  if p_parent_id is not null then
    if not exists (
      select 1 from public.comments p
      where p.id = p_parent_id and p.post_slug = clean_slug and p.status = 'approved'
    ) then
      raise exception 'Invalid reply target' using errcode='22023';
    end if;
  end if;

  insert into public.comments (post_slug, user_id, parent_id, legacy_author_name, guest_author_id, content, status)
  values (clean_slug, null, p_parent_id, left(guest.display_name, 40), guest.id, clean_content, 'pending')
  returning id into new_id;

  return jsonb_build_object('id', new_id, 'guest_id', guest.id, 'token', guest.token, 'nick', guest.display_name,
    'provider', guest.provider, 'github_login', guest.github_login, 'avatar_url', guest.avatar_url,
    'email_hint', guest.email_hint, 'status', 'pending');
end;
$$;

revoke all on function public.guest_clean_avatar(text), public.community_guest_identify(text, text, text),
  public.community_guest_set_avatar(text, text), public.community_guest_comment(text, text, text, text, text, uuid, text)
  from public, anon, authenticated;
grant execute on function public.community_guest_identify(text, text, text),
  public.community_guest_set_avatar(text, text), public.community_guest_comment(text, text, text, text, text, uuid, text)
  to anon, authenticated;

notify pgrst, 'reload schema';
commit;
