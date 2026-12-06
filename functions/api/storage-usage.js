/* 管理员「网站存储」页的按需实时用量接口。
   与 community-sync 同一安全模型：仅 POST、同源、需管理员会话；用 env 里的 service 密钥直查各 Supabase 项目存储桶（只读）。
   未在 Cloudflare 配置密钥时返回 storage_not_configured，前端回退到 CI 生成的 data/storage-usage.json。
   返回结构与 data/storage-usage.json 一致（外加 live:true），便于前端复用渲染。 */
import { SITE_BASE_URL, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from '../../site.config.mjs';

const SITE_ORIGIN = new URL(SITE_BASE_URL).origin;
const AUTH_CHECK_URL = new URL('/rest/v1/rpc/is_admin', SUPABASE_URL);
const LIMIT = 1073741824; /* 每项目 1 GB（Supabase 免费层） */
const MAIN_BUCKETS = ['community-assets', 'avatars', 'dm-media', 'published-media'];
const MEDIA_BUCKETS = ['published-media'];

function Reply(status, data, headers = {}) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
}

/* 从 Cloudflare env 读取项目（变量名与 GitHub Secrets 一致）。主项目 URL 来自公开 site.config，只需补 service 密钥；
   媒体项目需要 URL + 密钥成对提供，避免按顺序猜测造成错配。 */
function projectsFromEnv(env) {
  const projects = [];
  const mainKey = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (mainKey) projects.push({ url: SUPABASE_URL, key: mainKey, role: 'main', buckets: MAIN_BUCKETS });
  for (const suffix of ['', '_2', '_3']) {
    const url = String(env['MEDIA_SUPABASE_URL' + suffix] || '').trim();
    const key = String(env['MEDIA_SUPABASE_SERVICE_ROLE_KEY' + suffix] || '').trim();
    if (url && key) {
      try { const parsed = new URL(url); if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) projects.push({ url, key, role: 'media', buckets: MEDIA_BUCKETS }); }
      catch (e) { /* 跳过非法 URL */ }
    }
  }
  return projects;
}

/* 递归遍历桶，收集文件 {name,size,mimetype}；无 id 的条目是文件夹，继续下钻。 */
async function listAll(base, key, bucket) {
  const files = [];
  async function walk(prefix) {
    for (let offset = 0; ; offset += 100) {
      const res = await fetch(base + '/storage/v1/object/list/' + bucket, {
        method: 'POST',
        headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefix, limit: 100, offset, sortBy: { column: 'name', order: 'asc' } }),
        signal: AbortSignal.timeout(20000)
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const page = await res.json();
      for (const o of page) {
        const name = (prefix ? prefix + '/' : '') + o.name;
        if (!o.id) { await walk(name); continue; }
        const md = o.metadata || {};
        files.push({ name, size: Number(md.size) || 0, mimetype: md.mimetype || '' });
      }
      if (page.length < 100) break;
    }
  }
  await walk('');
  return files;
}

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') return Reply(405, { code: 'method_not_allowed' }, { Allow: 'POST' });
  if (new URL(request.url).origin !== SITE_ORIGIN || request.headers.get('Origin') !== SITE_ORIGIN) return Reply(403, { code: 'origin_forbidden' });
  const authorization = request.headers.get('Authorization') || '';
  if (!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/i.test(authorization)) return Reply(401, { code: 'session_required' });
  try {
    const verified = await fetch(AUTH_CHECK_URL, {
      method: 'POST', headers: { apikey: SUPABASE_PUBLISHABLE_KEY, Authorization: authorization, 'Content-Type': 'application/json' },
      body: '{}', redirect: 'manual', signal: AbortSignal.timeout(8000)
    });
    if (verified.status === 401 || verified.status === 403) return Reply(401, { code: 'session_required' });
    if (!verified.ok) return Reply(503, { code: 'authorization_unavailable' });
    if (await verified.json() !== true) return Reply(403, { code: 'admin_required' });
  } catch (e) { return Reply(503, { code: 'authorization_unavailable' }); }

  const projects = projectsFromEnv(env);
  if (!projects.length) return Reply(503, { code: 'storage_not_configured' });

  const out = [];
  for (const p of projects) {
    const base = p.url.replace(/\/+$/, '');
    let ref = ''; try { ref = new URL(base).host.split('.')[0]; } catch (e) { ref = 'project'; }
    const proj = { ref, role: p.role, total_bytes: 0, object_count: 0, unknown_size: 0, buckets: [], largest: [] };
    for (const bucket of p.buckets) {
      try {
        const files = await listAll(base, p.key, bucket);
        const bytes = files.reduce((s, f) => s + f.size, 0);
        const unknown = files.filter(f => !f.size).length;
        proj.buckets.push({ name: bucket, bytes, objects: files.length, unknown_size: unknown });
        proj.total_bytes += bytes; proj.object_count += files.length; proj.unknown_size += unknown;
        for (const f of files) proj.largest.push({ bucket, name: f.name, bytes: f.size, mimetype: f.mimetype });
      } catch (e) { proj.buckets.push({ name: bucket, error: e.message, bytes: 0, objects: 0 }); }
    }
    proj.largest.sort((a, b) => b.bytes - a.bytes);
    proj.largest = proj.largest.slice(0, 5);
    out.push(proj);
  }
  const total = out.reduce((s, p) => s + p.total_bytes, 0);
  return Reply(200, {
    generated_at: new Date().toISOString(), live: true, storage_limit_bytes: LIMIT,
    projects: out, totals: { bytes: total, limit: LIMIT * out.length, pct: out.length ? Math.round(100 * total / (LIMIT * out.length)) : 0 }
  });
}
