import { SITE_BASE_URL, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from '../../../site.config.mjs';
import { ReadState, SafeNext } from './github-start.js';

/* GitHub 访客关联：第二步 —— GitHub 回跳后换取 access token、读取 GitHub 资料，
 * 写入 guest_authors（provider='github'，同步 GitHub 头像 / 名字 / 邮箱），
 * 生成访客 token 后以 URL fragment（#guest_github=…，不会发送到服务器日志）跳回原页面。
 * 写库需要真正的 service_role 密钥（publishable key 无写入权限）；未配置时返回错误码。 */
const USER_AGENT = 'shiguang-blog-guest-auth';

function Redirect(location) {
  return new Response(null, { status: 302, headers: { Location: location, 'Cache-Control': 'no-store' } });
}
function Fail(next, code) {
  return Redirect(SafeNext(next) + '#guest_github_error=' + encodeURIComponent(code));
}
function ServerHeaders(key) {
  return key.startsWith('sb_') ? { apikey: key } : { apikey: key, Authorization: 'Bearer ' + key };
}
function CleanName(value, fallback) {
  const name = String(value || '').replace(/[\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40);
  return name || String(fallback || 'GitHub 访客').slice(0, 40);
}
function RandomToken() {
  return (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, '');
}

export async function onRequest({ request, env }) {
  const url = new URL(request.url);
  const secret = String(env.GITHUB_OAUTH_CLIENT_SECRET || '').trim();
  const clientId = String(env.GITHUB_OAUTH_CLIENT_ID || '').trim();
  const state = await ReadState(secret, url.searchParams.get('state'));
  if (!clientId || !secret || !state) return Fail('/', 'github_state');
  const next = state.next;
  if (url.searchParams.get('error')) return Fail(next, url.searchParams.get('error') === 'access_denied' ? 'github_denied' : 'github_failed');
  const code = String(url.searchParams.get('code') || '').trim();
  if (!code) return Fail(next, 'github_failed');

  const callback = new URL('/api/guest-auth/github-callback', SITE_BASE_URL).href;
  let githubToken = '';
  try {
    const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST', signal: AbortSignal.timeout(10000),
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': USER_AGENT },
      body: JSON.stringify({ client_id: clientId, client_secret: secret, code, redirect_uri: callback })
    });
    const tokenJson = await tokenRes.json().catch(() => null);
    githubToken = String((tokenJson && tokenJson.access_token) || '');
  } catch { return Fail(next, 'github_failed'); }
  if (!githubToken) return Fail(next, 'github_failed');

  let profile;
  try {
    const userRes = await fetch('https://api.github.com/user', {
      signal: AbortSignal.timeout(10000),
      headers: { Authorization: 'Bearer ' + githubToken, Accept: 'application/vnd.github+json', 'User-Agent': USER_AGENT }
    });
    if (!userRes.ok) return Fail(next, 'github_failed');
    profile = await userRes.json();
  } catch { return Fail(next, 'github_failed'); }
  if (!profile || !profile.id || !profile.login) return Fail(next, 'github_failed');

  let email = String(profile.email || '').trim().toLowerCase();
  if (!email) {
    try {
      const emailRes = await fetch('https://api.github.com/user/emails', {
        signal: AbortSignal.timeout(10000),
        headers: { Authorization: 'Bearer ' + githubToken, Accept: 'application/vnd.github+json', 'User-Agent': USER_AGENT }
      });
      if (emailRes.ok) {
        const list = await emailRes.json().catch(() => []);
        if (Array.isArray(list)) {
          const primary = list.find((item) => item && item.primary && item.verified && item.email);
          const verified = list.find((item) => item && item.verified && item.email);
          email = String((primary || verified || {}).email || '').trim().toLowerCase();
        }
      }
    } catch { /* 邮箱可缺省（例如 GitHub 用户未公开邮箱且无 user:email 授权）。 */ }
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) email = '';

  const serviceKey = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!serviceKey || serviceKey.startsWith('sb_publishable_')) return Fail(next, 'github_unavailable');
  const headers = { ...ServerHeaders(serviceKey), Accept: 'application/json', 'Content-Type': 'application/json' };
  const base = SUPABASE_URL.replace(/\/$/, '') + '/rest/v1/guest_authors';
  const githubId = String(profile.id);
  const row = {
    display_name: CleanName(profile.name, profile.login),
    github_login: String(profile.login).slice(0, 80),
    avatar_url: String(profile.avatar_url || '').slice(0, 500) || null
  };
  if (email) row.email = email;

  try {
    const existingRes = await fetch(`${base}?provider=eq.github&github_id=eq.${encodeURIComponent(githubId)}&select=id,token`, {
      headers, signal: AbortSignal.timeout(10000)
    });
    const existing = await existingRes.json().catch(() => []);
    if (Array.isArray(existing) && existing[0] && existing[0].id) {
      const patch = await fetch(`${base}?id=eq.${encodeURIComponent(existing[0].id)}`, {
        method: 'PATCH', headers: { ...headers, Prefer: 'return=representation' }, body: JSON.stringify(row), signal: AbortSignal.timeout(10000)
      });
      const rows = await patch.json().catch(() => []);
      const token = rows[0] && rows[0].token;
      if (!patch.ok || !token) return Fail(next, 'github_failed');
      return Redirect(next + '#guest_github=' + encodeURIComponent(token));
    }
    const token = RandomToken();
    const inserted = await fetch(base, {
      method: 'POST', headers: { ...headers, Prefer: 'return=representation' },
      body: JSON.stringify({ ...row, provider: 'github', github_id: githubId, token }), signal: AbortSignal.timeout(10000)
    });
    if (!inserted.ok) return Fail(next, 'github_failed');
    return Redirect(next + '#guest_github=' + encodeURIComponent(token));
  } catch { return Fail(next, 'github_failed'); }
}
