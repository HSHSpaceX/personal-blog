begin;

-- 页面访问量：按页面键聚合计数。匿名可读，写入仅能通过下方安全函数。
create table if not exists public.page_views (
  page_key text primary key,
  views bigint not null default 0,
  updated_at timestamptz not null default now()
);

alter table public.page_views enable row level security;
revoke all on public.page_views from public, anon, authenticated;
create policy page_views_anon_read on public.page_views
  for select to anon, authenticated using (true);

create or replace function public.page_view_hit(p_key text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  k text := coalesce(p_key, '');
  v bigint;
begin
  if char_length(k) = 0 or char_length(k) > 200 or k ~ '[[:cntrl:]]' then
    raise exception '无效的页面键。' using errcode = '22023';
  end if;
  insert into public.page_views (page_key, views)
  values (k, 1)
  on conflict (page_key) do update
    set views = public.page_views.views + 1,
        updated_at = now()
  returning views into v;
  return v;
end $$;

revoke all on function public.page_view_hit(text) from public;
grant execute on function public.page_view_hit(text) to anon, authenticated;

commit;