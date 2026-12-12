/* 存储用量报告：遍历各 Supabase 项目的存储桶，统计真实字节数与对象数，
   写入 data/storage-usage.json 供管理员账号中心「网站存储」页展示。
   只在 CI 运行（需要 SUPABASE_* / MEDIA_SUPABASE_* Secrets）；全程只读，不修改任何数据。
   纯函数 buildReport 可离线测试（fetch 打桩）。 */
import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Storage_Headers, Storage_LoadProjects } from '../lib/community-storage.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAIN_BUCKETS = ['community-assets', 'avatars', 'dm-media', 'published-media'];
const MEDIA_BUCKETS = ['published-media'];

/* Only publish bucket aggregates. Object names are needed transiently to traverse folders. */
async function listAll(base, key, bucket, fetchImpl) {
  const totals = {name:bucket, bytes:0, objects:0, unknown_size:0};
  async function walk(prefix) {
    for (let offset = 0; ; offset += 100) {
      const res = await fetchImpl(base + '/storage/v1/object/list/' + bucket, {
        method: 'POST',
        headers: { ...Storage_Headers(key), 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefix, limit: 100, offset, sortBy: { column: 'name', order: 'asc' } })
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const page = await res.json();
      for (const o of page) {
        if (!o.id) { await walk((prefix ? prefix + '/' : '') + o.name); continue; }
        totals.objects++;
        const raw = o.metadata?.size, bytes = Number(raw);
        if (raw == null || !/^\d+$/.test(String(raw)) || !Number.isSafeInteger(bytes)) totals.unknown_size++;
        else totals.bytes += bytes;
      }
      if (page.length < 100) break;
    }
  }
  await walk('');
  return totals;
}

export async function buildReport(env, fetchImpl = fetch) {
  const projects = [];
  let registryRead = false;
  async function addProject(ref, base, key, role, buckets) {
    if (!base || !key) return;
    let proj = projects.find(project => project.ref === ref);
    if (!proj) {
      proj = { ref, role, total_bytes: 0, object_count: 0, unknown_size: 0, buckets: [] };
      projects.push(proj);
    }
    for (const bucket of buckets) {
      if (proj.buckets.some(row => row.name === bucket)) continue;
      try {
        const totals = await listAll(base, key, bucket, fetchImpl);
        proj.buckets.push(totals);
        proj.total_bytes += totals.bytes;
        proj.object_count += totals.objects;
        proj.unknown_size += totals.unknown_size;
      } catch (error) {
        proj.buckets.push({ name: bucket, error: 'unavailable' });
      }
    }
  }
  const mainUrl = String(env.SUPABASE_URL || '').trim(), mainKey = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (mainUrl && mainKey) {
    let ref = ''; try { ref = new URL(mainUrl).host.split('.')[0]; } catch (e) { ref = 'main'; }
    await addProject(ref, mainUrl, mainKey, 'main', MAIN_BUCKETS);
    try {
      const registered = await Storage_LoadProjects(mainUrl,mainKey,fetchImpl);
      for (const target of registered.projects) {
        await addProject(target.projectRef,target.url,target.key,'media',[target.kind]);
      }
      registryRead = true;
    } catch {
      // Existing deployments can still report their environment-configured projects.
    }
  }
  for (const suffix of ['', '_2', '_3']) {
    const url = String(env['MEDIA_SUPABASE_URL' + suffix] || '').trim();
    const key = String(env['MEDIA_SUPABASE_SERVICE_ROLE_KEY' + suffix] || '').trim();
    if (!url || !key) continue;
    let ref = ''; try { ref = new URL(url).host.split('.')[0]; } catch (e) { ref = 'media'; }
    await addProject(ref, url, key, 'media', MEDIA_BUCKETS);
  }
  const total = projects.reduce((s, p) => s + p.total_bytes, 0);
  return {
    generated_at: new Date().toISOString(),
    registry_read: registryRead,
    projects,
    totals: { bytes: total }
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const report = await buildReport(process.env);
    if (!report.projects.length) { console.error('未找到任何 Supabase 配置（SUPABASE_URL / MEDIA_SUPABASE_URL）'); process.exit(1); }
    await mkdir(path.join(root, 'data'), { recursive: true });
    await writeFile(path.join(root, 'data', 'storage-usage.json'), JSON.stringify(report, null, 2) + '\n');
    console.log('已统计 ' + report.projects.length + ' 个项目的文件，共 ' + report.totals.bytes + ' 字节。');
    for (const p of report.projects) {
      console.log('  ' + p.ref + ' (' + p.role + ') ' + p.total_bytes + ' 字节，' + p.object_count + ' 个文件');
    }
  } catch (error) { console.error('storage-usage-report 失败：' + error.message); process.exit(1); }
}
