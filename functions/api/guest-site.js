/* 访客网站信息（2026-12-27）：/api/guest-site?host=example.com
 * 访客填了自己的网站后，自动取网站名称填入「名字」（可再修改）；取不到就回退域名。
 * 只接受合法域名（不含 IP、不能是本站）。返回 JSON {host, name}。 */
const HOST_RE = /^(?=.{4,120}$)(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/;
const OWN_HOSTS = new Set(['hsh-personal-blog.pages.dev', 'hshspacex.github.io']);
const UA = 'Mozilla/5.0 (compatible; ShiguangBlogSiteInfo/1.0)';

function CleanHost(value) {
  const host = String(value || '').trim().toLowerCase();
  if (!HOST_RE.test(host) || /^\d+(\.\d+)+$/.test(host) || OWN_HOSTS.has(host)) return '';
  return host;
}
function Json(status, body, cache) {
  return Response.json(body, { status, headers: { 'Cache-Control': cache || 'no-store', 'Access-Control-Allow-Origin': '*' } });
}
function Decode(value) {
  return String(value || '')
    .replace(/&#x([0-9a-f]+);/gi, (m, hex) => { try { return String.fromCodePoint(parseInt(hex, 16)); } catch { return m; } })
    .replace(/&#(\d+);/g, (m, num) => { try { return String.fromCodePoint(Number(num)); } catch { return m; } })
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}
function CleanName(value) {
  return Decode(value).replace(/\s+/g, ' ').trim().slice(0, 40);
}
function ParseSiteName(html) {
  const metas = html.match(/<meta\b[^>]*>/gi) || [];
  let application = '', og = '';
  for (const tag of metas) {
    const content = /\bcontent\s*=\s*["']([^"']*)["']/i.exec(tag);
    if (!content) continue;
    if (!og && /\bproperty\s*=\s*["']og:site_name["']/i.test(tag)) og = CleanName(content[1]);
    if (!application && /\bname\s*=\s*["']application-name["']/i.test(tag)) application = CleanName(content[1]);
  }
  if (og) return og;
  if (application) return application;
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (title) {
    const full = CleanName(title[1]);
    if (full) {
      const part = full.split(/\s*[|\-—–·]\s*/).map((s) => s.trim()).filter(Boolean)[0] || full;
      return part.length >= 2 ? part : full;
    }
  }
  return '';
}

export async function onRequest({ request }) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return Json(405, { code: 'method_not_allowed' });
  const url = new URL(request.url);
  const host = CleanHost(url.searchParams.get('host'));
  if (!host) return Json(400, { code: 'bad_host' });
  let name = '';
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const res = await fetch('https://' + host + '/', {
        redirect: 'follow', signal: controller.signal,
        headers: { Accept: 'text/html,application/xhtml+xml', 'User-Agent': UA }
      });
      if (res.ok) name = ParseSiteName((await res.text()).slice(0, 200000));
    } finally { clearTimeout(timer); }
  } catch { /* 抓不到就用域名回退 */ }
  if (!name) name = host.replace(/^www\./, '').split('.')[0];
  return Json(200, { host, name }, 'public, max-age=3600, s-maxage=86400');
}
