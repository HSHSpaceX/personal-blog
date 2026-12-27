import { SITE_BASE_URL, SITE_MIRROR_BASE_URLS, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from '../../site.config.mjs';

/* 访客评论（无需登录，全站评论区开放）。
 * 访客身份二选一：
 *   1) 名字 + 邮箱（不设置头像）——由 RPC 创建/取回 guest_authors 并返回访客 token；
 *   2) GitHub 关联（OAuth 见 functions/api/guest-auth/）——拿到 token 后这里直接用 token 评论。
 * 所有写入都走 anon 可执行的 security definer RPC `community_guest_comment`，
 * 数据库内强制 status='pending'、user_id=null、纯文字（拒绝任何图片标记）、长度 ≤1000。
 * 评论仍需管理员审核通过后才公开。 */
const MAX_CONTENT = 1000;
const MAX_NICK = 24;
const GENERIC_ERROR = 'comment_unavailable';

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
  return String(value ?? '').replace(/[\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_NICK);
}
function CleanEmail(value) {
  const email = String(value ?? '').trim().toLowerCase().slice(0, 200);
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : '';
}
function CleanToken(value) {
  const token = String(value ?? '').trim();
  return /^[a-f0-9]{32,128}$/i.test(token) ? token : '';
}
/* 邮箱访客的头像：支持上传到 guest-avatars 桶的随机 UUID 图片地址（也兼容旧的 8 个内置头像）；
 * null = 不改动，'' = 用回默认头像。 */
function CleanAvatar(value) {
  if (value === undefined || value === null) return null;
  const avatar = String(value).trim();
  const preset = /^assets\/guest-avatars\/avatar-[1-8]\.png$/.test(avatar);
  const uploaded = /^https:\/\/[a-z0-9-]+\.supabase\.co\/storage\/v1\/object\/public\/guest-avatars\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpe?g|webp)$/i.test(avatar);
  const favicon = /^https:\/\/hsh-personal-blog\.pages\.dev\/api\/guest-favicon\?host=[a-z0-9.-]{4,120}$/.test(avatar);
  return preset || uploaded || favicon ? avatar : '';
}
function PublicHeaders() {
  /* 新式 sb_publishable_ 密钥只用 apikey 头（带 Bearer 会被当成无效 JWT）。 */
  return SUPABASE_PUBLISHABLE_KEY.startsWith('sb_')
    ? { apikey: SUPABASE_PUBLISHABLE_KEY }
    : { apikey: SUPABASE_PUBLISHABLE_KEY, Authorization: 'Bearer ' + SUPABASE_PUBLISHABLE_KEY };
}
function RpcErrorCode(message) {
  const text = String(message || '');
  if (/Name is required/i.test(text)) return 'name_required';
  if (/valid email is required/i.test(text)) return 'email_invalid';
  if (/content is required/i.test(text)) return 'empty_content';
  if (/too long/i.test(text)) return 'content_too_long';
  if (/Images are not allowed/i.test(text)) return 'images_not_allowed';
  if (/Invalid reply target/i.test(text)) return 'invalid_parent';
  if (/Invalid page/i.test(text)) return 'slug_not_allowed';
  return GENERIC_ERROR;
}
/* 访客的网站：只能是合法域名；null = 不改动，'' = 清除。 */
function CleanWebsite(value) {
  if (value === undefined || value === null) return null;
  const site = String(value).trim().toLowerCase();
  const valid = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/.test(site) &&
    !/^[0-9.]+$/.test(site) && site.length >= 4 && site.length <= 120;
  return valid ? site : '';
}
/* 从 User-Agent 解析操作系统 / 浏览器（访客评论显示「发自 OS · 浏览器」）。
 * iPadOS 请求桌面版网站时 UA 与 macOS 相同，服务端只能依赖前端通过 clientOs 传回的识别结果。 */
function DetectClient(ua) {
  const text = String(ua || '');
  let os = '其他';
  if (/HarmonyOS|OpenHarmony/i.test(text)) os = '鸿蒙';
  else if (/iPad/i.test(text)) os = 'iPadOS';
  else if (/iPhone|iPod/i.test(text)) os = 'iOS';
  else if (/Android/i.test(text)) os = 'Android';
  else if (/Windows NT|Windows/i.test(text)) os = 'Windows';
  else if (/CrOS/i.test(text)) os = 'ChromeOS';
  else if (/Macintosh|Mac OS X/i.test(text)) os = 'macOS';
  else if (/Linux/i.test(text)) os = 'Linux';
  let browser = '其他';
  if (/Edg(e|A|iOS)?\//.test(text) || /Edge\//.test(text)) browser = 'Edge';
  else if (/SamsungBrowser\//i.test(text)) browser = 'Samsung';
  else if (/OPR\/|Opera[ /]/i.test(text)) browser = 'Opera';
  else if (/Firefox\/|FxiOS\//i.test(text)) browser = 'Firefox';
  else if (/MicroMessenger\//i.test(text)) browser = '微信';
  else if (/MQQBrowser/i.test(text)) browser = 'QQ浏览器';
  else if (/Chrome\/|CriOS\//.test(text)) browser = 'Chrome';
  else if (/Safari\//.test(text) && /Version\//.test(text)) browser = 'Safari';
  return { os: os.slice(0, 24), browser: browser.slice(0, 24) };
}
/* 只接受前端 DetectClient 可能产出的固定标签，其余回退到 UA 结果。 */
const CLIENT_OS = ['鸿蒙', 'iPadOS', 'iOS', 'Android', 'Windows', 'ChromeOS', 'macOS', 'Linux', '其他'];
const CLIENT_BROWSERS = ['Edge', 'Samsung', 'Opera', 'Firefox', '微信', 'QQ浏览器', 'Chrome', 'Safari', '其他'];
function CleanClient(value, allowed) {
  const text = String(value ?? '').trim();
  return allowed.includes(text) ? text : '';
}
async function InsertViaRpc(slug, nick, email, token, content, parentId, avatar, website, clientOs, clientBrowser) {
  let response;
  try {
    response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/community_guest_comment`, {
      method: 'POST', signal: AbortSignal.timeout(8000),
      headers: { ...PublicHeaders(), 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ p_slug: slug, p_nick: nick, p_email: email, p_token: token || null, p_content: content, p_parent_id: parentId || null, p_avatar: avatar, p_website: website, p_client_os: clientOs || null, p_client_browser: clientBrowser || null })
    });
  } catch { return { code: GENERIC_ERROR }; }
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message = (payload && (payload.message || payload.error_description || payload.error)) || '';
    return { code: RpcErrorCode(message) };
  }
  if (!payload || typeof payload.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(payload.id)) return { code: GENERIC_ERROR };
  return { comment: payload };
}

export async function onRequest({ request, env }) {
  const allowed = Origins();
  const origin = request.headers.get('Origin');
  if (!origin || !allowed.has(origin)) return Reply(403, { code: 'origin_forbidden' });
  if (request.method !== 'POST') return Reply(405, { code: 'method_not_allowed' }, { Allow: 'POST' });

  let data;
  try { data = await request.json(); } catch { return Reply(400, { code: 'invalid_json' }); }
  const slug = CleanText(data?.slug, 161);
  if (!slug || slug.length > 160) return Reply(400, { code: 'slug_not_allowed' });
  const content = CleanText(data?.content, MAX_CONTENT + 1);
  if (!content) return Reply(400, { code: 'empty_content' });
  if (content.length > MAX_CONTENT) return Reply(400, { code: 'content_too_long' });
  if (HasImage(content)) return Reply(400, { code: 'images_not_allowed' });
  const nick = CleanNick(data?.nick);
  const email = CleanEmail(data?.email);
  const token = CleanToken(data?.token);
  const avatar = CleanAvatar(data?.avatar);
  const website = CleanWebsite(data?.website);
  const parentId = data?.parentId ? String(data.parentId) : null;
  if (parentId && !/^[0-9a-f-]{36}$/i.test(parentId)) return Reply(400, { code: 'invalid_parent' });
  if (!token && !nick) return Reply(400, { code: 'name_required' });
  if (!token && !email) return Reply(400, { code: 'email_invalid' });

  const fallbackClient = DetectClient(request.headers.get('User-Agent') || '');
  const clientOs = CleanClient(data?.clientOs, CLIENT_OS) || fallbackClient.os;
  const clientBrowser = CleanClient(data?.clientBrowser, CLIENT_BROWSERS) || fallbackClient.browser;
  const result = await InsertViaRpc(slug, nick, email, token, content, parentId, avatar, website, clientOs, clientBrowser).catch(() => ({ code: GENERIC_ERROR }));
  if (result.code) {
    const status = result.code === 'comment_unavailable' ? 503 : 400;
    return Reply(status, { code: result.code });
  }
  const comment = result.comment;
  return Reply(201, {
    comment: {
      id: comment.id, slug, nick: comment.nick, content, status: 'pending', guest: true,
      token: comment.token, provider: comment.provider || 'email', guest_id: comment.guest_id || null,
      github_login: comment.github_login || '', avatar_url: comment.avatar_url || '', email_hint: comment.email_hint || '',
      website: comment.website || ''
    }
  });
}
