/* 存储用量报告：遍历各 Supabase 项目的存储桶，统计真实字节数与对象数，
   写入 data/storage-usage.json 供管理员账号中心「网站存储」页展示。
   只在 CI 运行（需要 SUPABASE_* / MEDIA_SUPABASE_* Secrets）；全程只读，不修改任何数据。
   纯函数 buildReport 可离线测试（fetch 打桩）。 */
import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LIMIT = 1073741824; /* Supabase 免费层：每项目 1 GB 存储 */
const MAIN_BUCKETS = ['community-assets', 'avatars', 'dm-media', 'published-media'];
const MEDIA_BUCKETS = ['published-media'];

/* 递归遍历一个桶，收集每个文件的 {name,size,mimetype}。沿用发布器 listPublic 的行走模式：
   无 id 的条目是文件夹，继续下钻；有 id 的是文件。每页 100，offset 翻页直到不足一页。 */
async function listAll(base, key, bucket, fetchImpl) {
  const files = [];
  async function walk(prefix) {
    for (let offset = 0; ; offset += 100) {
      const res = await fetchImpl(base + '/storage/v1/object/list/' + bucket, {
        method: 'POST',
        headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefix, limit: 100, offset, sortBy: { column: 'name', order: 'asc' } })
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

export async function buildReport(env, fetchImpl = fetch) {
  const projects = [];
  async function addProject(ref, base, key, role, buckets) {
    if (!base || !key) return;
    const proj = { ref, role, total_bytes: 0, object_count: 0, unknown_size: 0, buckets: [], largest: [] };
    for (const bucket of buckets) {
      try {
        const files = await listAll(base, key, bucket, fetchImpl);
        const bytes = files.reduce((s, f) => s + f.size, 0);
        const unknown = files.filter(f => !f.size).length;
        proj.buckets.push({ name: bucket, bytes, objects: files.length, unknown_size: unknown });
        proj.total_bytes += bytes; proj.object_count += files.length; proj.unknown_size += unknown;
        for (const f of files) proj.largest.push({ bucket, name: f.name, bytes: f.size, mimetype: f.mimetype });
      } catch (error) {
        proj.buckets.push({ name: bucket, error: error.message, bytes: 0, objects: 0 });
      }
    }
    proj.largest.sort((a, b) => b.bytes - a.bytes);
    proj.largest = proj.largest.slice(0, 5);
    projects.push(proj);
  }
  const mainUrl = String(env.SUPABASE_URL || '').trim(), mainKey = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (mainUrl && mainKey) {
    let ref = ''; try { ref = new URL(mainUrl).host.split('.')[0]; } catch (e) { ref = 'main'; }
    await addProject(ref, mainUrl, mainKey, 'main', MAIN_BUCKETS);
  }
  for (const suffix of ['', '_2', '_3']) {
    const url = String(env['MEDIA_SUPABASE_URL' + suffix] || '').trim();
    const key = String(env['MEDIA_SUPABASE_SERVICE_ROLE_KEY' + suffix] || '').trim();
    if (!url || !key) continue;
    let ref = ''; try { ref = new URL(url).host.split('.')[0]; } catch (e) { ref = 'media'; }
    await addProject(ref, url, key, 'media', MEDIA_BUCKETS);
  }
  const total = projects.reduce((s, p) => s + p.total_bytes, 0);
  const limitTotal = LIMIT * projects.length;
  return {
    generated_at: new Date().toISOString(),
    storage_limit_bytes: LIMIT,
    projects,
    totals: { bytes: total, limit: limitTotal, pct: limitTotal ? Math.round(100 * total / limitTotal) : 0 }
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const report = await buildReport(process.env);
    if (!report.projects.length) { console.error('未找到任何 Supabase 配置（SUPABASE_URL / MEDIA_SUPABASE_URL）'); process.exit(1); }
    await mkdir(path.join(root, 'data'), { recursive: true });
    await writeFile(path.join(root, 'data', 'storage-usage.json'), JSON.stringify(report, null, 2) + '\n');
    console.log('存储用量：' + report.projects.length + ' 个项目，合计 ' + (report.totals.bytes / 1048576).toFixed(1) + ' MB（' + report.totals.pct + '%）');
    for (const p of report.projects) {
      const pct = Math.round(100 * p.total_bytes / LIMIT);
      console.log('  ' + p.ref + ' (' + p.role + '): ' + (p.total_bytes / 1048576).toFixed(1) + ' MB / ' + p.object_count + ' 对象 / ' + pct + '%' + (p.unknown_size ? ' · ' + p.unknown_size + ' 个对象缺 size 元数据' : ''));
    }
  } catch (error) { console.error('storage-usage-report 失败：' + error.message); process.exit(1); }
}
