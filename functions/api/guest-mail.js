import { GITHUB_OWNER, GITHUB_REPO, SITE_BASE_URL, SITE_MIRROR_BASE_URLS, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from '../../site.config.mjs';

/* 访客回复邮件提醒：管理员通过评论审核 / 回复访客后，浏览器调用此接口把
 * guest_reply_mail_queue 里待发的邮件通过 Resend 发出去（每封最多尝试 3 次）。
 * 需要 Cloudflare Pages 环境变量：
 *   SUPABASE_SERVICE_ROLE_KEY  —— 真正的 service_role / sb_secret_ 密钥（不能用 publishable key）
 *   RESEND_API_KEY             —— Resend API Key
 *   GUEST_MAIL_FROM            —— 发件人，如 "拾光手记 <no-reply@yourdomain>"
 * 未配置 Resend 时：若站点有 GitHub Actions token（GUEST_MAIL_GITHUB_TOKEN 或 COMMUNITY_SYNC_GITHUB_TOKEN），
 * 则立即 dispatch guest-mail-smtp.yml 工作流，由 GitHub Actions 通过 SMTP 发信；
 * 都没有时返回 503 { code: 'mail_not_configured' }，前端静默忽略，不影响评论本身。 */
const MAX_BATCH = 10;
const MAX_ATTEMPTS = 3;

function Reply(status, body) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store', Vary: 'Origin' } });
}
function Origins() {
  const list = new Set([new URL(SITE_BASE_URL).origin]);
  for (const mirror of SITE_MIRROR_BASE_URLS || []) { try { list.add(new URL(mirror).origin); } catch { /* ignore */ } }
  return list;
}
function ServerHeaders(key) {
  return key.startsWith('sb_') ? { apikey: key } : { apikey: key, Authorization: 'Bearer ' + key };
}
function EscapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function CommentLink(slug, id) {
  let path;
  if (slug === 'friends') path = 'friends.html';
  else if (slug === 'about') path = 'about.html';
  else if (slug.startsWith('moment-')) path = 'moments.html#' + slug;
  else if (slug.startsWith('album-')) path = 'gallery.html?album=' + encodeURIComponent(slug.slice(6));
  else if (slug.startsWith('community-')) path = 'posts/c-' + slug.slice(10) + '.html';
  else path = 'posts/' + slug + '.html';
  try { return new URL(path + '#comment-' + id, SITE_BASE_URL).href; } catch { return SITE_BASE_URL; }
}
async function AdminCheck(token) {
  if (!token) return false;
  try {
    const base = SUPABASE_URL.replace(/\/$/, '');
    const userRes = await fetch(base + '/auth/v1/user', {
      headers: { apikey: SUPABASE_PUBLISHABLE_KEY, Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(8000)
    });
    if (!userRes.ok) return false;
    const user = await userRes.json().catch(() => null);
    if (!user || !user.id) return false;
    const adminRes = await fetch(base + '/rest/v1/rpc/is_admin', {
      method: 'POST', signal: AbortSignal.timeout(8000),
      headers: { apikey: SUPABASE_PUBLISHABLE_KEY, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: '{}'
    });
    if (!adminRes.ok) return false;
    return (await adminRes.json().catch(() => false)) === true;
  } catch { return false; }
}

export async function onRequest({ request, env }) {
  const origin = request.headers.get('Origin');
  if (origin && !Origins().has(origin)) return Reply(403, { code: 'origin_forbidden' });
  if (request.method !== 'POST') return Reply(405, { code: 'method_not_allowed' });

  const authHeader = request.headers.get('Authorization') || '';
  const token = /^Bearer\s+(.+)$/i.exec(authHeader)?.[1] || '';
  if (!await AdminCheck(token)) return Reply(403, { code: 'admin_required' });

  const serviceKey = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const resendKey = String(env.RESEND_API_KEY || '').trim();
  const from = String(env.GUEST_MAIL_FROM || '').trim();
  const canSendResend = !!serviceKey && !serviceKey.startsWith('sb_publishable_') && !!resendKey && !!from;
  if (!canSendResend) {
    /* 未配置 Resend：如果站点有 GitHub Actions token，立即触发 guest-mail-smtp workflow，
     * 由它用 SMTP 账号发信（复用 /api/community-sync 的 COMMUNITY_SYNC_GITHUB_TOKEN，也可单独设 GUEST_MAIL_GITHUB_TOKEN）。 */
    const githubToken = String(env.GUEST_MAIL_GITHUB_TOKEN || env.COMMUNITY_SYNC_GITHUB_TOKEN || '').trim();
    if (!githubToken) return Reply(503, { code: 'mail_not_configured' });
    try {
      const dispatch = await fetch(`https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/actions/workflows/guest-mail-smtp.yml/dispatches`, {
        method: 'POST', signal: AbortSignal.timeout(12000),
        headers: {
          Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + githubToken,
          'Content-Type': 'application/json', 'User-Agent': 'hsh-personal-blog-pages'
        },
        body: JSON.stringify({ ref: 'main' })
      });
      if (dispatch.status !== 204 && dispatch.status !== 200) return Reply(502, { code: 'dispatch_rejected' });
      return Reply(202, { dispatched: true });
    } catch { return Reply(502, { code: 'dispatch_unconfirmed' }); }
  }

  const rest = SUPABASE_URL.replace(/\/$/, '') + '/rest/v1/';
  const headers = { ...ServerHeaders(serviceKey), Accept: 'application/json' };
  let sent = 0, failed = 0;
  try {
    const queueRes = await fetch(rest + 'guest_reply_mail_queue?sent_at=is.null&attempts=lt.' + MAX_ATTEMPTS +
      '&order=created_at.asc&limit=' + MAX_BATCH + '&select=id,comment_id,guest_author_id,recipient_email,reply_excerpt,attempts', {
      headers, signal: AbortSignal.timeout(10000)
    });
    if (!queueRes.ok) return Reply(503, { code: 'mail_unavailable' });
    const queue = await queueRes.json().catch(() => []);
    for (const row of Array.isArray(queue) ? queue : []) {
      try {
        const commentRes = await fetch(rest + 'comments?id=eq.' + encodeURIComponent(row.comment_id) +
          '&select=id,post_slug,parent_id,content', { headers, signal: AbortSignal.timeout(10000) });
        const comment = (await commentRes.json().catch(() => []))[0];
        if (!comment) throw new Error('comment missing');
        let parentContent = '';
        if (comment.parent_id) {
          const parentRes = await fetch(rest + 'comments?id=eq.' + encodeURIComponent(comment.parent_id) + '&select=content', { headers, signal: AbortSignal.timeout(8000) });
          parentContent = ((await parentRes.json().catch(() => []))[0] || {}).content || '';
        }
        const guestRes = await fetch(rest + 'guest_authors?id=eq.' + encodeURIComponent(row.guest_author_id) + '&select=display_name', { headers, signal: AbortSignal.timeout(8000) });
        const guestName = ((await guestRes.json().catch(() => []))[0] || {}).display_name || '访客';
        const link = CommentLink(comment.post_slug, comment.id);
        const replyText = String(comment.content || '').slice(0, 600);
        const originalText = String(parentContent || '').slice(0, 200);
        const subject = '拾光手记：你的评论收到了新回复';
        const text = `${guestName} 你好：\n\n你在拾光手记的评论收到了新回复${originalText ? '：\n\n「' + originalText + '」' : ''}\n\n回复内容：\n${replyText}\n\n查看回复：${link}\n\n—— 拾光手记（这封邮件由系统自动发送，可直接到网站评论区继续交流）`;
        const html = `<p>${EscapeHtml(guestName)} 你好：</p>` +
          `<p>你在拾光手记的评论收到了新回复${originalText ? '：' : ''}</p>` +
          (originalText ? `<blockquote style="margin:0 0 12px;padding:8px 12px;border-left:3px solid #ccc;color:#555">${EscapeHtml(originalText)}</blockquote>` : '') +
          `<p style="white-space:pre-wrap">${EscapeHtml(replyText)}</p>` +
          `<p><a href="${EscapeHtml(link)}">查看回复</a></p>` +
          `<p style="color:#888;font-size:12px">—— 拾光手记 · 系统自动发送</p>`;
        const mailRes = await fetch('https://api.resend.com/emails', {
          method: 'POST', signal: AbortSignal.timeout(12000),
          headers: { Authorization: 'Bearer ' + resendKey, 'Content-Type': 'application/json' },
          body: JSON.stringify({ from, to: [row.recipient_email], subject, text, html })
        });
        if (!mailRes.ok) {
          const detail = (await mailRes.text().catch(() => '')).slice(0, 200);
          throw new Error('resend ' + mailRes.status + ' ' + detail);
        }
        await fetch(rest + 'guest_reply_mail_queue?id=eq.' + encodeURIComponent(row.id), {
          method: 'PATCH', headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ sent_at: new Date().toISOString(), last_error: null }), signal: AbortSignal.timeout(8000)
        });
        sent++;
      } catch (error) {
        failed++;
        await fetch(rest + 'guest_reply_mail_queue?id=eq.' + encodeURIComponent(row.id), {
          method: 'PATCH', headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ attempts: (Number(row.attempts) || 0) + 1, last_error: String(error && error.message || error).slice(0, 300) }),
          signal: AbortSignal.timeout(8000)
        }).catch(() => {});
      }
    }
  } catch { return Reply(503, { code: 'mail_unavailable' }); }
  return Reply(200, { sent, failed });
}
