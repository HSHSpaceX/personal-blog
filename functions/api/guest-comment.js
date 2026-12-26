import { SITE_BASE_URL, SITE_MIRROR_BASE_URLS, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from '../../site.config.mjs';

/* 游客评论（无需登录）：只允许白名单页面（友链页）公开发布纯文字评论。
 * 强制 status='pending'、user_id=null、legacy_author_name=昵称；
 * 图片/附件/HTML 一律拒绝——游客不能上传图片，只有登录用户走正常的资源中心上传。
 * 评论仍需管理员审核通过后才公开（与登录用户一致）。
 *
 * 写入路径：优先带服务端密钥直接 INSERT；若绑定的是 publishable key（权限不足 42501），
 * 则回退到 public.community_guest_comment RPC（anon 可执行，在数据库内重复同样的校验），
 * 见 supabase/migrations/202612260001_guest_friend_comments.sql。 */
const ALLOWED_SLUGS = ['friends'];
const MAX_CONTENT = 1000;
const MAX_NICK = 24;

function Reply(status, body, more = {}) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store', Vary: 'Origin', ...more } });
}
function Origins() {
  const list = new Set([new URL(SITE_BASE_URL).origin]);
  for (const mirror of SITE_MIRROR_BASE_URLS || []) { try { list.add(new URL(mirror).origin); } catch { /* ignore */ } }
  return list;
}
function CleanText(value, max) {
  return String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/\r\n?/g, '\n').trim().slice(0, max);
}
function HasImage(content) {
  return /!\[[^\]]*\]\(/.test(content) || /<\s*(?:img|picture|source|svg|video|audio|iframe|object|embed)\b/i.test(content) ||
    /data:image\//i.test(content) || /\/storage\/v1\/object\//i.test(content) || /\/api\/public-image\//i.test(content) ||
    /api\/community-storage/i.test(content) || /\bhttps?:\/\/[^\s)]+\.(?:png|jpe?g|gif|webp|svg|bmp|avif)\b/i.test(content);
}
function CleanNick(value) {
  const nick = String(value ?? '').replace(/[\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_NICK);
  return nick || '游客';
}
// Supabase 新式 sb_secret_ 密钥只用 apikey 头识别；带 Bearer 会被当成 anon。
function ServerHeaders(key) {
  return key.startsWith('sb_') ? { apikey: key } : { apikey: key, Authorization: 'Bearer ' + key };
}
function PublicHeaders() {
  return { apikey: SUPABASE_PUBLISHABLE_KEY, Authorization: 'Bearer ' + SUPABASE_PUBLISHABLE_KEY };
}

async function InsertDirect(key, row) {
  const inserted = await fetch(`${SUPABASE_URL}/rest/v1/comments`, {
    method: 'POST', signal: AbortSignal.timeout(8000),
    headers: { ...ServerHeaders(key), 'Content-Type': 'application/json', Prefer: 'return=representation', Accept: 'application/json' },
    body: JSON.stringify(row)
  });
  if (!inserted.ok) return null;
  const rows = await inserted.json().catch(() => []);
  return Array.isArray(rows) && rows[0] && rows[0].id ? rows[0].id : null;
}
async function InsertViaRpc(slug, nick, content, parentId) {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/community_guest_comment`, {
    method: 'POST', signal: AbortSignal.timeout(8000),
    headers: { ...PublicHeaders(), 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ p_slug: slug, p_nick: nick, p_content: content, p_parent_id: parentId || null })
  });
  if (!response.ok) return null;
  const id = await response.json().catch(() => null);
  return typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id) ? id : null;
}
async function ParentValid(slug, parentId) {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/comments?id=eq.${parentId}&select=id,post_slug,status&limit=1`, {
    headers: { ...PublicHeaders(), Accept: 'application/json' }, signal: AbortSignal.timeout(8000)
  });
  if (!response.ok) return false;
  const rows = await response.json().catch(() => []);
  const parent = Array.isArray(rows) ? rows[0] : null;
  return !!(parent && parent.post_slug === slug && parent.status === 'approved');
}

export async function onRequest({ request, env }) {
  const allowed = Origins();
  const origin = request.headers.get('Origin');
  if (!origin || !allowed.has(origin)) return Reply(403, { code: 'origin_forbidden' });
  if (request.method !== 'POST') return Reply(405, { code: 'method_not_allowed' }, { Allow: 'POST' });

  let data;
  try { data = await request.json(); } catch { return Reply(400, { code: 'invalid_json' }); }
  const slug = CleanText(data?.slug, 160);
  if (!ALLOWED_SLUGS.includes(slug)) return Reply(403, { code: 'slug_not_allowed' });
  const content = CleanText(data?.content, MAX_CONTENT + 1);
  if (!content) return Reply(400, { code: 'empty_content' });
  if (content.length > MAX_CONTENT) return Reply(400, { code: 'content_too_long' });
  if (HasImage(content)) return Reply(400, { code: 'images_not_allowed' });
  const nick = CleanNick(data?.nick);
  const parentId = data?.parentId ? String(data.parentId) : null;
  if (parentId && !/^[0-9a-f-]{36}$/i.test(parentId)) return Reply(400, { code: 'invalid_parent' });
  if (parentId && !(await ParentValid(slug, parentId).catch(() => false))) return Reply(400, { code: 'invalid_parent' });

  let id = null;
  const key = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (key && !key.startsWith('sb_publishable_')) {
    id = await InsertDirect(key, { post_slug: slug, content, parent_id: parentId, user_id: null, legacy_author_name: nick, status: 'pending' }).catch(() => null);
  }
  if (!id) id = await InsertViaRpc(slug, nick, content, parentId).catch(() => null);
  if (!id) return Reply(503, { code: 'comment_unavailable' });
  return Reply(201, { comment: { id, slug, nick, content, status: 'pending', guest: true } });
}
