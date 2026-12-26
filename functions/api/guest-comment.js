import { SITE_BASE_URL, SITE_MIRROR_BASE_URLS, SUPABASE_URL } from '../../site.config.mjs';

/* 游客评论（无需登录）：只允许白名单页面（友链页等）公开发布纯文字评论。
 * 写入走 service_role，强制 status='pending'、user_id=null、legacy_author_name=昵称；
 * 图片/附件/HTML 一律拒绝——游客不能上传图片，只有登录用户走正常的资源中心上传。
 * 复用 community 的审核流程：管理员在后台通过的评论才会公开。 */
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
// 游客评论禁止任何图片标记：Markdown 图片、HTML img/picture/svg、data URI、站内资源签名链接。
function HasImage(content) {
  return /!\[[^\]]*\]\(/.test(content) || /<\s*(?:img|picture|source|svg|video|audio|iframe|object|embed)\b/i.test(content) ||
    /data:image\//i.test(content) || /\/storage\/v1\/object\//i.test(content) || /\/api\/public-image\//i.test(content) ||
    /api\/community-storage/i.test(content) || /\bhttps?:\/\/[^\s)]+\.(?:png|jpe?g|gif|webp|svg|bmp|avif)\b/i.test(content);
}
// Supabase 新式 sb_secret_ 密钥只用 apikey 头识别；带上 Bearer 会被当成 anon 而 42501。
function AuthHeaders(key) {
  return key.startsWith('sb_') ? { apikey: key } : { apikey: key, Authorization: 'Bearer ' + key };
}
function CleanNick(value) {
  const nick = String(value ?? '').replace(/[\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_NICK);
  return nick || '游客';
}

export async function onRequest({ request, env }) {
  const allowed = Origins();
  const origin = request.headers.get('Origin');
  if (!origin || !allowed.has(origin)) return Reply(403, { code: 'origin_forbidden' });
  if (request.method !== 'POST') return Reply(405, { code: 'method_not_allowed' }, { Allow: 'POST' });
  const key = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!key) return Reply(503, { code: 'guest_comment_not_configured' });
  // TEMP diagnostics
  const diag = { keyLen: key.length, keyPrefix: key.slice(0, 10), envKeys: Object.keys(env).filter(k=>/SUPABASE|SECRET|SERVICE/i.test(k)).map(k=>k+':'+String(env[k]||'').slice(0,10)).join(',') };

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

  // 回复目标必须存在、同页、已公开（游客无法验证自己的评论）。
  if (parentId) {
    try {
      const check = await fetch(`${SUPABASE_URL}/rest/v1/comments?id=eq.${parentId}&select=id,post_slug,status&limit=1`, {
        headers: { ...AuthHeaders(key), Accept: 'application/json' }, signal: AbortSignal.timeout(8000)
      });
      const rows = check.ok ? await check.json() : [];
      const parent = Array.isArray(rows) ? rows[0] : null;
      if (!check.ok) return Reply(503, { code: 'comment_unavailable', stage: 'parent_check', status: check.status, ...diag });
      if (!parent || parent.post_slug !== slug || parent.status !== 'approved') return Reply(400, { code: 'invalid_parent' });
    } catch (e) { return Reply(503, { code: 'comment_unavailable', stage: 'parent_exc', ...diag }); }
  }

  try {
    const inserted = await fetch(`${SUPABASE_URL}/rest/v1/comments`, {
      method: 'POST', signal: AbortSignal.timeout(8000),
      headers: {
        ...AuthHeaders(key), 'Content-Type': 'application/json',
        Prefer: 'return=representation', Accept: 'application/json'
      },
      body: JSON.stringify({ post_slug: slug, content, parent_id: parentId, user_id: null, legacy_author_name: nick, status: 'pending' })
    });
    if (!inserted.ok) { let d=''; try { d = await inserted.text(); } catch {} return Reply(503, { code: 'comment_unavailable', ...diag, status: inserted.status, body: d.slice(0,200) }); }
    const row = (await inserted.json())[0] || {};
    return Reply(201, { comment: { id: row.id, slug, nick, content, status: 'pending', guest: true } });
  } catch (e) {
    return Reply(503, { code: 'comment_unavailable', stage: 'exc', ...diag });
  }
}
