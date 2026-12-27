-- 评论卡片左下角「发自 操作系统 · 浏览器」（2026-12-27）
-- comments 新增 client_os / client_browser（登录用户由浏览器带 UA 解析结果，访客由 Pages Function 从 User-Agent 解析）；
-- community_guest_comment 新增 p_client_os / p_client_browser；community_public_comments_v2 多返回这两列。
begin;
set local lock_timeout='5s';

alter table public.comments add column client_os text check (client_os is null or char_length(client_os) between 1 and 24);
alter table public.comments add column client_browser text check (client_browser is null or char_length(client_browser) between 1 and 24);

drop function public.community_guest_comment(text, text, text, text, text, uuid, text, text);
create function public.community_guest_comment(
  p_slug text,
  p_nick text,
  p_email text,
  p_token text,
  p_content text,
  p_parent_id uuid default null,
  p_avatar text default null,
  p_website text default null,
  p_client_os text default null,
  p_client_browser text default null
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  clean_slug text := btrim(coalesce(p_slug, ''));
  clean_content text;
  clean_name text;
  clean_email text;
  avatar_action text := case when p_avatar is null then null
    when public.guest_clean_avatar(p_avatar) is not null then p_avatar else '' end;
  website_action text := case when p_website is null then null
    when public.guest_clean_website(p_website) is not null then public.guest_clean_website(p_website) else '' end;
  clean_os text := nullif(left(btrim(regexp_replace(coalesce(p_client_os, ''), '[[:cntrl:]]', '', 'g')), 24), '');
  clean_browser text := nullif(left(btrim(regexp_replace(coalesce(p_client_browser, ''), '[[:cntrl:]]', '', 'g')), 24), '');
  guest public.guest_authors;
  new_id uuid;
  new_token text;
begin
  if char_length(clean_slug) not between 1 and 160 then
    raise exception 'Invalid page for guest comments' using errcode='22023';
  end if;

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
      insert into public.guest_authors(provider, display_name, email, avatar_url, website, token)
      values ('email', clean_name, clean_email, nullif(avatar_action, ''), nullif(website_action, ''), new_token) returning * into guest;
    elsif guest.display_name is distinct from clean_name
      or (avatar_action is not null and guest.avatar_url is distinct from nullif(avatar_action, ''))
      or (website_action is not null and guest.website is distinct from nullif(website_action, '')) then
      update public.guest_authors set display_name = clean_name,
        avatar_url = case when avatar_action is null then avatar_url else nullif(avatar_action, '') end,
        website = case when website_action is null then website else nullif(website_action, '') end
      where id = guest.id returning * into guest;
    end if;
  elsif guest.provider = 'email' then
    if (avatar_action is not null and guest.avatar_url is distinct from nullif(avatar_action, ''))
      or (website_action is not null and guest.website is distinct from nullif(website_action, '')) then
      update public.guest_authors set
        avatar_url = case when avatar_action is null then avatar_url else nullif(avatar_action, '') end,
        website = case when website_action is null then website else nullif(website_action, '') end
      where id = guest.id returning * into guest;
    end if;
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

  insert into public.comments (post_slug, user_id, parent_id, legacy_author_name, guest_author_id, content, status, client_os, client_browser)
  values (clean_slug, null, p_parent_id, left(guest.display_name, 40), guest.id, clean_content, 'pending', clean_os, clean_browser)
  returning id into new_id;

  return jsonb_build_object('id', new_id, 'guest_id', guest.id, 'token', guest.token, 'nick', guest.display_name,
    'provider', guest.provider, 'github_login', guest.github_login, 'avatar_url', guest.avatar_url,
    'website', guest.website, 'email_hint', guest.email_hint, 'status', 'pending');
end;
$$;

drop function public.community_public_comments_v2(uuid, integer, integer);
create function public.community_public_comments_v2(p_item_id uuid, p_limit integer default 20, p_offset integer default 0)
returns table(
  id uuid, author_id uuid, parent_id uuid, content text, created_at timestamptz,
  username text, display_name text, avatar_url text,
  guest_id uuid, guest_provider text, guest_name text, guest_login text, guest_avatar text, guest_hint text, guest_website text,
  client_os text, client_browser text
)
language plpgsql stable security definer set search_path='' as $$
begin
  perform public.community_check_page(p_limit, p_offset);
  if public.community_public_target('content', p_item_id::text) is null then return; end if;
  return query
    select c.id, c.user_id, c.parent_id, c.content, c.created_at,
      p.username, p.display_name, p.avatar_url,
      c.guest_author_id, g.provider, g.display_name, g.github_login, g.avatar_url, g.email_hint, g.website,
      c.client_os, c.client_browser
    from public.comments c
    left join public.profiles p on p.id = c.user_id
    left join public.guest_authors g on g.id = c.guest_author_id
    where c.post_slug = 'community-' || p_item_id::text and c.status = 'approved'
    order by c.created_at desc, c.id desc
    limit p_limit offset p_offset;
end;
$$;
revoke all on function public.community_public_comments_v2(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.community_public_comments_v2(uuid, integer, integer) to anon, authenticated;

revoke all on function public.community_guest_comment(text, text, text, text, text, uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.community_guest_comment(text, text, text, text, text, uuid, text, text, text, text) to anon, authenticated;

notify pgrst, 'reload schema';
commit;
