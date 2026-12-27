import { SITE_BASE_URL } from '../../../site.config.mjs';

/* GitHub 访客关联：第一步 —— 跳转到 GitHub 授权页。
 * 需要 Cloudflare Pages 环境变量 GITHUB_OAUTH_CLIENT_ID / GITHUB_OAUTH_CLIENT_SECRET，
 * GitHub OAuth App 的 Authorization callback URL 填：
 *   https://hsh-personal-blog.pages.dev/api/guest-auth/github-callback
 * 回调地址必须与 redirect_uri 完全一致。
 * state 用 HMAC-SHA256 签名（密钥为 client secret），10 分钟内有效，防止伪造 next 跳转。 */
const STATE_TTL_SECONDS = 600;

function TextBase64Url(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function Hex(buffer) {
  return Array.from(new Uint8Array(buffer)).map((b) => b.toString(16).padStart(2, '0')).join('');
}
async function Sign(secret, data) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return Hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data)));
}
export function SafeNext(value) {
  const next = String(value || '/');
  if (!next.startsWith('/') || next.startsWith('//') || next.includes('\\') || /[\u0000-\u001f\u007f]/.test(next) || next.length > 300) return '/';
  return next;
}
export async function MakeState(secret, next) {
  const payload = JSON.stringify({ n: crypto.randomUUID(), next: SafeNext(next), exp: Math.floor(Date.now() / 1000) + STATE_TTL_SECONDS });
  const body = TextBase64Url(payload);
  return body + '.' + await Sign(secret, body);
}
export async function ReadState(secret, state) {
  try {
    const parts = String(state || '').split('.');
    if (parts.length !== 2) return null;
    const expected = await Sign(secret, parts[0]);
    if (expected.length !== parts[1].length) return null;
    let diff = 0;
    for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ parts[1].charCodeAt(i);
    if (diff !== 0) return null;
    const data = JSON.parse(atob(parts[0].replace(/-/g, '+').replace(/_/g, '/')));
    if (!data || typeof data.exp !== 'number' || data.exp < Math.floor(Date.now() / 1000)) return null;
    return { next: SafeNext(data.next) };
  } catch { return null; }
}
function Redirect(location) {
  return new Response(null, { status: 302, headers: { Location: location, 'Cache-Control': 'no-store' } });
}

export async function onRequest({ request, env }) {
  const url = new URL(request.url);
  const next = SafeNext(url.searchParams.get('next'));
  const clientId = String(env.GITHUB_OAUTH_CLIENT_ID || '').trim();
  const secret = String(env.GITHUB_OAUTH_CLIENT_SECRET || '').trim();
  if (!clientId || !secret) return Redirect(next + '#guest_github_error=github_not_configured');
  const callback = new URL('/api/guest-auth/github-callback', SITE_BASE_URL).href;
  const authorize = new URL('https://github.com/login/oauth/authorize');
  authorize.searchParams.set('client_id', clientId);
  authorize.searchParams.set('redirect_uri', callback);
  authorize.searchParams.set('scope', 'read:user user:email');
  authorize.searchParams.set('state', await MakeState(secret, next));
  authorize.searchParams.set('allow_signup', 'true');
  return Redirect(authorize.href);
}
