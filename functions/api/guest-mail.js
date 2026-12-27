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

const MAIL_FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif";
function BuildMailText(guestName, originalText, replyText, replier, link) {
  const lines = [`${guestName}，你好：`, '', '你在拾光手记的评论收到了新回复。', ''];
  if (originalText) lines.push('【你之前的评论】', originalText, '');
  lines.push('【新回复' + (replier ? ' · ' + replier : '') + '】', replyText, '', `查看回复：${link}`, '', '—— 拾光手记', '这封邮件由系统自动发送，请到网站评论区继续交流。');
  return lines.join('\n');
}
function BuildMailHtml(guestName, originalText, replyText, replier, link) {
  const esc = EscapeHtml;
  const site = SITE_BASE_URL.replace(/\/$/, '');
  const originalBlock = originalText
    ? '<tr><td style="padding:18px 30px 0;">' +
      `<div style="font-family:${MAIL_FONT};font-size:12px;font-weight:600;color:#8a95a8;letter-spacing:.02em;margin:0 0 6px;">你之前的评论</div>` +
      `<div style="font-family:${MAIL_FONT};font-size:14px;line-height:1.75;color:#5a6475;background:#f5f8fc;border-left:3px solid #a9c1e0;border-radius:0 10px 10px 0;padding:10px 14px;white-space:pre-wrap;overflow-wrap:anywhere;">${esc(originalText)}</div>` +
      '</td></tr>'
    : '';
  const replyLabel = '新回复' + (replier ? ' · ' + esc(replier) : '');
  const replyBlock = '<tr><td style="padding:16px 30px 0;">' +
    `<div style="font-family:${MAIL_FONT};font-size:12px;font-weight:600;color:#8a95a8;letter-spacing:.02em;margin:0 0 6px;">${replyLabel}</div>` +
    `<div style="font-family:${MAIL_FONT};font-size:15.5px;line-height:1.8;color:#1d1d1f;background:#f2f7ff;border:1px solid #d8e6f8;border-radius:12px;padding:13px 16px;white-space:pre-wrap;overflow-wrap:anywhere;">${esc(replyText)}</div>` +
    '</td></tr>';
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>你的评论收到了新回复</title></head>' +
    '<body style="margin:0;padding:0;background:#eef2f7;">' +
    '<div style="display:none;max-height:0;overflow:hidden;opacity:0;">你的评论收到了来自拾光手记的新回复</div>' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#eef2f7;padding:28px 14px;"><tr><td align="center">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;width:100%;background:#ffffff;border:1px solid #e3e9f2;border-radius:18px;border-collapse:separate;overflow:hidden;">' +
    `<tr><td style="padding:20px 30px 14px;border-bottom:1px solid #eef1f6;font-family:${MAIL_FONT};">` +
    '<span style="display:inline-block;font-size:16px;font-weight:800;color:#1d1d1f;letter-spacing:.01em;">拾光手记</span>' +
    '<span style="display:inline-block;margin-left:8px;padding:2px 10px;border-radius:999px;background:#e8f2ff;color:#0066cc;font-size:11px;font-weight:700;vertical-align:2px;">回复提醒</span>' +
    '</td></tr>' +
    `<tr><td style="padding:22px 30px 0;font-family:${MAIL_FONT};">` +
    '<h1 style="margin:0 0 10px;font-size:21px;line-height:1.35;font-weight:700;color:#1d1d1f;">你的评论收到了新回复</h1>' +
    `<p style="margin:0;font-size:14.5px;line-height:1.75;color:#4a5160;">${esc(guestName)}，你好：</p>` +
    '</td></tr>' + originalBlock + replyBlock +
    `<tr><td style="padding:22px 30px 0;font-family:${MAIL_FONT};">` +
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>' +
    `<td style="border-radius:999px;background:#0071e3;"><a href="${esc(link)}" style="display:inline-block;padding:11px 30px;border-radius:999px;font-family:${MAIL_FONT};font-size:14.5px;font-weight:700;color:#ffffff;text-decoration:none;">查看回复</a></td>` +
    '</tr></table>' +
    `<p style="margin:12px 0 0;font-size:12px;line-height:1.6;color:#8a95a8;word-break:break-all;">按钮打不开？复制链接到浏览器：<a href="${esc(link)}" style="color:#0066cc;text-decoration:none;">${esc(link)}</a></p>` +
    '</td></tr>' +
    `<tr><td style="padding:22px 30px 24px;font-family:${MAIL_FONT};font-size:12px;line-height:1.7;color:#8a95a8;">` +
    `这封邮件由 <a href="${esc(site)}" style="color:#0066cc;text-decoration:none;font-weight:600;">拾光手记</a> 自动发送，因为你在本站的评论收到了新回复。<br>直接回复这封邮件不会送达，请到网站评论区继续交流。` +
    '</td></tr>' +
    '</table></td></tr></table></body></html>';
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
          '&select=id,post_slug,parent_id,content,user_id,guest_author_id', { headers, signal: AbortSignal.timeout(10000) });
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
        let replier = '';
        if (comment.user_id) {
          const profRes = await fetch(rest + 'profiles?id=eq.' + encodeURIComponent(comment.user_id) + '&select=display_name,username', { headers, signal: AbortSignal.timeout(8000) });
          const person = (await profRes.json().catch(() => []))[0] || {};
          replier = person.display_name || person.username || '';
        } else if (comment.guest_author_id) {
          const gaRes = await fetch(rest + 'guest_authors?id=eq.' + encodeURIComponent(comment.guest_author_id) + '&select=display_name', { headers, signal: AbortSignal.timeout(8000) });
          replier = ((await gaRes.json().catch(() => []))[0] || {}).display_name || '';
        }
        replier = String(replier || (comment.user_id ? '站内读者' : '访客')).slice(0, 40);
        const subject = '拾光手记：你的评论收到了新回复';
        const text = BuildMailText(guestName, originalText, replyText, replier, link);
        const html = BuildMailHtml(guestName, originalText, replyText, replier, link);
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
