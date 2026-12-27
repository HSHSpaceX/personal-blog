/* 访客网站图标代理（2026-12-27）：/api/guest-favicon?host=example.com
 * 访客填写自己的网站后，头像自动用该网站图标：服务端抓取网站首页 <link rel="icon">（或 /favicon.ico），
 * 只接受合法域名（不含 IP、不能是本站），只返回 ≤600KB 的图片并缓存，避免第三方 favicon 服务不可达。 */
const HOST_RE = /^(?=.{4,120}$)(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/;
const MAX_BYTES = 600 * 1024;
const UA = 'Mozilla/5.0 (compatible; ShiguangBlogFavicon/1.0)';
const OWN_HOSTS = new Set(['hsh-personal-blog.pages.dev', 'hshspacex.github.io']);

function CleanHost(value) {
  const host = String(value || '').trim().toLowerCase();
  if (!HOST_RE.test(host)) return '';
  if (/^\d+(\.\d+)+$/.test(host)) return ''; /* 拒绝 IP */
  if (OWN_HOSTS.has(host)) return '';
  return host;
}
function NotFound(cache) {
  return new Response('No icon', { status: 404, headers: { 'Cache-Control': cache || 'public, max-age=3600', 'Access-Control-Allow-Origin': '*' } });
}
async function FetchTimed(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    return await fetch(url, { redirect: 'follow', signal: controller.signal, ...options });
  } finally { clearTimeout(timer); }
}
function FindIconHref(html, baseUrl) {
  const tags = html.match(/<link\b[^>]*>/gi) || [];
  let fallback = '';
  for (const tag of tags) {
    if (!/\brel\s*=\s*["']?[^"'>]*\bicon\b/i.test(tag)) continue;
    const attr = /\bhref\s*=\s*["']([^"']+)["']/i.exec(tag) || /\bhref\s*=\s*([^\s>]+)/i.exec(tag);
    if (!attr) continue;
    let resolved;
    try { resolved = new URL(attr[1].trim().replace(/&amp;/g, '&'), baseUrl).href; } catch { continue; }
    if (!/^https?:\/\//i.test(resolved)) continue;
    if (/apple-touch-icon/i.test(tag) && !/rel\s*=\s*["']?icon/i.test(tag)) { if (!fallback) fallback = resolved; continue; }
    return resolved;
  }
  return fallback;
}

export async function onRequest({ request }) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
  }
  const url = new URL(request.url);
  const host = CleanHost(url.searchParams.get('host'));
  if (!host) return new Response('Bad host', { status: 400, headers: { 'Cache-Control': 'no-store' } });
  const origin = 'https://' + host;
  const candidates = [];
  try {
    const page = await FetchTimed(origin + '/', { headers: { Accept: 'text/html,application/xhtml+xml', 'User-Agent': UA } });
    if (page.ok) {
      const html = (await page.text()).slice(0, 200000);
      const href = FindIconHref(html, page.url || origin + '/');
      if (href) candidates.push(href);
    }
  } catch { /* 首页抓不到就直接尝试 /favicon.ico */ }
  candidates.push(origin + '/favicon.ico');

  for (const candidate of candidates) {
    try {
      const res = await FetchTimed(candidate, {
        headers: { Accept: 'image/avif,image/webp,image/png,image/svg+xml,image/*,*/*;q=0.8', 'User-Agent': UA }
      });
      if (!res.ok) continue;
      const type = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (type && !/^image\//.test(type) && !/\.ico(\?|$)/i.test(candidate)) continue;
      const buffer = await res.arrayBuffer();
      if (!buffer.byteLength || buffer.byteLength > MAX_BYTES) continue;
      const finalType = /^image\//.test(type) ? type : 'image/x-icon';
      return new Response(request.method === 'HEAD' ? null : buffer, {
        headers: {
          'Content-Type': finalType,
          'Cache-Control': 'public, max-age=86400, s-maxage=604800',
          'Access-Control-Allow-Origin': '*',
          'X-Content-Type-Options': 'nosniff'
        }
      });
    } catch { /* try next candidate */ }
  }
  return NotFound();
}
