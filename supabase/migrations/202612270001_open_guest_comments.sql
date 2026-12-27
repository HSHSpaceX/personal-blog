-- 全站评论向访客开放（2026-12-27）
-- 未登录访客可以：填写「名字 + 邮箱」评论，或关联 GitHub 账号（由 Pages Function 完成 OAuth）。
-- 访客身份存在 guest_authors（邮箱/令牌列不对 anon 开放，只能通过 security definer RPC 使用）；
-- 评论通过 comments.guest_author_id 关联访客作者；旧数据（user_id 为空、guest_author_id 为空）
-- 保持原样。访客不可设置头像：邮箱访客显示邮箱卡片，GitHub 访客同步 GitHub 头像与名字卡片。
-- 访客点赞存 guest_likes；点赞注册用户的评论/内容会写 notifications（actor 为空），
-- 点赞访客评论不通知（owner 为空）。访客评论被回复且回复审核通过后写入
-- guest_reply_mail_queue，由 Pages Function 调用邮件服务发送提醒。
begin;
set local lock_timeout='5s';

create table public.guest_authors (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('email', 'github')),
  display_name text not null check (char_length(display_name) between 1 and 40),
  email text,
  email_hint text,
  github_id text,
  github_login text,
  avatar_url text,
  token text not null unique check (char_length(token) between 32 and 128),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint guest_authors_identity check (
    (provider = 'email' and email is not null and char_length(email) between 5 and 200)
    or (provider = 'github' and github_id is not null and github_login is not null)
  ),
  constraint guest_authors_email_lower check (email is null or email = lower(email))
);
create unique index guest_authors_email_key on public.guest_authors (email) where provider = 'email';
create unique index guest_authors_github_key on public.guest_authors (github_id) where provider = 'github';
create trigger guest_authors_touch before update on public.guest_authors
  for each row execute function public.touch_updated_at();
-- 邮箱卡片只显示打码后的邮箱（如 al***@qq.com），完整邮箱永不对外公开。
create function public.guest_author_email_hint() returns trigger language plpgsql set search_path='' as $$
begin
  if new.email is null then new.email_hint := null;
  else new.email_hint := left(new.email, 2) || '***' || substr(new.email, strpos(new.email, '@'));
  end if;
  return new;
end;
$$;
create trigger guest_authors_email_hint before insert or update of email on public.guest_authors
  for each row execute function public.guest_author_email_hint();

alter table public.guest_authors enable row level security;
create policy guest_authors_read_public on public.guest_authors for select to anon, authenticated using (true);
-- 只开放公开列；email / token 仅能通过下方 security definer 函数使用。
revoke all on public.guest_authors from public, anon, authenticated;
grant select (id, provider, display_name, github_login, github_id, avatar_url, email_hint, created_at)
  on public.guest_authors to anon, authenticated;

alter table public.comments add column guest_author_id uuid references public.guest_authors(id) on delete set null;
create index comments_guest_author on public.comments(guest_author_id) where guest_author_id is not null;

create table public.guest_likes (
  guest_author_id uuid not null references public.guest_authors(id) on delete cascade,
  target_type text not null check (target_type in ('post', 'moment', 'comment', 'album', 'content')),
  target_id text not null check (char_length(target_id) between 1 and 160),
  created_at timestamptz not null default now(),
  primary key (guest_author_id, target_type, target_id)
);
create index guest_likes_target on public.guest_likes(target_type, target_id);
alter table public.guest_likes enable row level security;
revoke all on public.guest_likes from public, anon, authenticated;

create table public.guest_reply_mail_queue (
  id uuid primary key default gen_random_uuid(),
  comment_id uuid not null unique references public.comments(id) on delete cascade,
  guest_author_id uuid not null references public.guest_authors(id) on delete cascade,
  recipient_email text not null,
  reply_excerpt text not null default '',
  attempts integer not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index guest_reply_mail_pending on public.guest_reply_mail_queue(created_at) where sent_at is null;
alter table public.guest_reply_mail_queue enable row level security;
revoke all on public.guest_reply_mail_queue from public, anon, authenticated;

-- 公共清洗函数（不暴露为 RPC 权限，仅在 security definer 函数内部调用）。
create function public.guest_clean_name(p_name text) returns text
language sql immutable set search_path='' as $$
  select nullif(left(btrim(regexp_replace(regexp_replace(coalesce(p_name, ''), '[[:cntrl:]]', '', 'g'), '\s+', ' ', 'g')), 40), '');
$$;
create function public.guest_clean_email(p_email text) returns text
language sql immutable set search_path='' as $$
  select case
    when btrim(coalesce(p_email, '')) ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
      and char_length(btrim(p_email)) <= 200
    then lower(btrim(p_email))
    else null
  end;
$$;

-- 访客用邮箱建立/取回身份：返回 token（之后点赞、评论都用它识别同一位访客）。
create function public.community_guest_identify(p_name text, p_email text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  clean_name text := public.guest_clean_name(p_name);
  clean_email text := public.guest_clean_email(p_email);
  guest public.guest_authors;
  new_token text;
begin
  if clean_name is null then raise exception 'Name is required' using errcode='22023'; end if;
  if clean_email is null then raise exception 'A valid email is required' using errcode='22023'; end if;
  select * into guest from public.guest_authors where provider = 'email' and email = clean_email;
  if guest.id is null then
    new_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
    insert into public.guest_authors(provider, display_name, email, token)
    values ('email', clean_name, clean_email, new_token) returning * into guest;
  elsif guest.display_name is distinct from clean_name then
    update public.guest_authors set display_name = clean_name where id = guest.id returning * into guest;
  end if;
  return jsonb_build_object('id', guest.id, 'provider', guest.provider, 'display_name', guest.display_name,
    'email', guest.email, 'email_hint', guest.email_hint, 'token', guest.token);
end;
$$;

create function public.community_guest_me(p_token text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare guest public.guest_authors;
begin
  if p_token is null or char_length(p_token) < 16 then return null; end if;
  select * into guest from public.guest_authors where token = p_token;
  if guest.id is null then return null; end if;
  return jsonb_build_object('id', guest.id, 'provider', guest.provider, 'display_name', guest.display_name,
    'email', guest.email, 'email_hint', guest.email_hint, 'github_login', guest.github_login, 'avatar_url', guest.avatar_url);
end;
$$;

-- 旧的「仅友链页 + 昵称」游客评论 RPC 升级为全站版：名字 + 邮箱，或带访客 token。
drop function if exists public.community_guest_comment(text, text, text, uuid);
create function public.community_guest_comment(
  p_slug text,
  p_nick text,
  p_email text,
  p_token text,
  p_content text,
  p_parent_id uuid default null
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  clean_slug text := btrim(coalesce(p_slug, ''));
  clean_content text;
  clean_name text;
  clean_email text;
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
      insert into public.guest_authors(provider, display_name, email, token)
      values ('email', clean_name, clean_email, new_token) returning * into guest;
    elsif guest.display_name is distinct from clean_name then
      update public.guest_authors set display_name = clean_name where id = guest.id returning * into guest;
    end if;
  end if;

  clean_content := btrim(regexp_replace(coalesce(p_content, ''), '[[:cntrl:]]', '', 'g'));
  if char_length(clean_content) = 0 then
    raise exception 'Comment content is required' using errcode='22023';
  end if;
  if char_length(clean_content) > 1000 then
    raise exception 'Guest comment is too long' using errcode='22023';
  end if;

  -- 游客不能上传图片：拒绝所有图片形式的标记和本站资源地址。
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

  -- 回复目标必须是同一页面上已公开的评论。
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

create function public.community_guest_like(p_token text, p_target_type text, p_target_id text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  guest_id uuid;
  total bigint;
begin
  if p_token is null or char_length(p_token) < 16 then
    raise exception 'Guest identity required' using errcode='42501';
  end if;
  select id into guest_id from public.guest_authors where token = p_token;
  if guest_id is null then raise exception 'Guest identity required' using errcode='42501'; end if;
  if p_target_type is null or p_target_type not in ('post', 'moment', 'comment', 'album', 'content')
     or p_target_id is null or char_length(p_target_id) not between 1 and 160 then
    raise exception 'Invalid like target' using errcode='22023';
  end if;
  if p_target_type = 'comment' then
    if not exists (select 1 from public.comments c where c.id::text = p_target_id and c.status = 'approved') then
      raise exception 'Invalid like target' using errcode='22023';
    end if;
  elsif p_target_type in ('album', 'content') then
    if not public.community_like_target_visible(p_target_type, p_target_id) then
      raise exception 'Invalid like target' using errcode='22023';
    end if;
  else
    if public.community_public_target(p_target_type, p_target_id) is null then
      raise exception 'Invalid like target' using errcode='22023';
    end if;
  end if;

  delete from public.guest_likes
  where guest_author_id = guest_id and target_type = p_target_type and target_id = p_target_id;
  if found then
    select count(*) into total from (
      select 1 from public.likes where target_type = p_target_type and target_id = p_target_id
      union all
      select 1 from public.guest_likes where target_type = p_target_type and target_id = p_target_id
    ) s;
    return jsonb_build_object('liked', false, 'count', total);
  end if;

  insert into public.guest_likes (guest_author_id, target_type, target_id) values (guest_id, p_target_type, p_target_id);
  select count(*) into total from (
    select 1 from public.likes where target_type = p_target_type and target_id = p_target_id
    union all
    select 1 from public.guest_likes where target_type = p_target_type and target_id = p_target_id
  ) s;
  return jsonb_build_object('liked', true, 'count', total);
end;
$$;

create function public.community_guest_liked(p_token text, p_target_type text, p_target_ids text[]) returns text[]
language plpgsql stable security definer set search_path='' as $$
declare
  guest_id uuid;
begin
  if p_token is null or char_length(p_token) < 16 or p_target_ids is null then return array[]::text[]; end if;
  if p_target_type is null or p_target_type not in ('post', 'moment', 'comment', 'album', 'content')
     or coalesce(array_ndims(p_target_ids), 1) <> 1 or cardinality(p_target_ids) > 100 then
    return array[]::text[];
  end if;
  select id into guest_id from public.guest_authors where token = p_token;
  if guest_id is null then return array[]::text[]; end if;
  return coalesce((
    select array_agg(g.target_id) from public.guest_likes g
    where g.guest_author_id = guest_id and g.target_type = p_target_type and g.target_id = any(p_target_ids)
  ), array[]::text[]);
end;
$$;

-- 点赞数 = 注册用户点赞 + 访客点赞。
create or replace function public.like_counts(p_target_type text, p_target_ids text[])
returns table(target_id text, like_count bigint)
language plpgsql stable security definer set search_path='' as $$
begin
  if p_target_type is null or p_target_type not in ('post', 'moment', 'comment', 'album', 'content') or
     p_target_ids is null or cardinality(p_target_ids) > 100 or coalesce(array_ndims(p_target_ids), 1) <> 1 or
     exists (select 1 from unnest(p_target_ids) v(id) where v.id is null or char_length(v.id) not between 1 and 160) then
    raise exception 'Invalid like count request' using errcode='22023';
  end if;
  return query select t.target_id, count(*)::bigint from (
    select l.target_id from public.likes l
    where l.target_type = p_target_type and l.target_id = any(p_target_ids)
      and (p_target_type in ('post', 'moment', 'comment') or public.community_like_target_visible(p_target_type, l.target_id))
    union all
    select g.target_id from public.guest_likes g
    where g.target_type = p_target_type and g.target_id = any(p_target_ids)
      and (p_target_type in ('post', 'moment', 'comment') or public.community_like_target_visible(p_target_type, g.target_id))
  ) t group by t.target_id;
end;
$$;

-- 访客点赞：只有被点赞的是注册用户（评论作者 user_id 非空 / 内容作者存在）才通知；
-- 点赞访客评论（user_id 为空）不产生任何通知。actor_id 为空，前端显示为访客。
create function public.notify_guest_comment_like() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  owner_id uuid;
  target jsonb;
  c public.comments;
  cid uuid;
begin
  if new.target_type = 'comment' then
    select * into c from public.comments where id::text = new.target_id and status = 'approved';
    owner_id := c.user_id;
    cid := c.id;
    target := public.notification_comment_target(c.post_slug);
  else
    owner_id := public.notification_content_owner(new.target_type, new.target_id);
    target := jsonb_build_object('type', new.target_type, 'id', new.target_id);
  end if;
  if owner_id is not null then
    insert into public.notifications (user_id, actor_id, type, title, body, target_type, target_id, comment_id)
    values (owner_id, null,
      case when new.target_type = 'comment' then 'comment_like' else 'content_like' end,
      case when new.target_type = 'comment' then '评论被点赞' else '你的内容被点赞' end,
      '来自访客的点赞', target->>'type', target->>'id', cid);
  end if;
  return new;
end;
$$;
create trigger notifications_guest_comment_like after insert on public.guest_likes
  for each row execute function public.notify_guest_comment_like();

-- 访客评论被回复：回复审核通过时把提醒邮件放进队列（由 /api/guest-mail 发送）。
create function public.community_enqueue_guest_reply_mail() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  parent_guest uuid;
  recipient text;
begin
  if new.status <> 'approved' or new.parent_id is null then return new; end if;
  if tg_op = 'UPDATE' and old.status = 'approved' then return new; end if;
  select c.guest_author_id into parent_guest from public.comments c where c.id = new.parent_id and c.status = 'approved';
  if parent_guest is null or parent_guest = new.guest_author_id then return new; end if;
  select nullif(btrim(g.email), '') into recipient from public.guest_authors g where g.id = parent_guest;
  if recipient is null then return new; end if;
  insert into public.guest_reply_mail_queue (comment_id, guest_author_id, recipient_email, reply_excerpt)
  values (new.id, parent_guest, recipient, left(new.content, 300))
  on conflict (comment_id) do nothing;
  return new;
end;
$$;
create trigger comments_guest_reply_mail after insert or update of status on public.comments
  for each row execute function public.community_enqueue_guest_reply_mail();

revoke all on function public.guest_clean_name(text), public.guest_clean_email(text),
  public.community_guest_identify(text, text), public.community_guest_me(text),
  public.community_guest_comment(text, text, text, text, text, uuid),
  public.community_guest_like(text, text, text), public.community_guest_liked(text, text, text[]),
  public.notify_guest_comment_like(), public.community_enqueue_guest_reply_mail()
  from public, anon, authenticated;
grant execute on function public.community_guest_identify(text, text), public.community_guest_me(text),
  public.community_guest_comment(text, text, text, text, text, uuid),
  public.community_guest_like(text, text, text), public.community_guest_liked(text, text, text[])
  to anon, authenticated;

notify pgrst, 'reload schema';
commit;
