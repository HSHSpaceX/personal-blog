/* 一次性存储工具（经 One-off storage tools 工作流触发，凭据只来自 Actions Secrets）：
 *   probe-cloudinary  Cloudinary 凭据冒烟：上传测试图 → 公网读回 → 列表可见 → 删除，全程不留对象。
 *   probe-r2          R2 凭据冒烟：PUT → 公网读回 → DELETE。
 *   purge-legacy      清理主项目 published-media 中已脱离发布快照的旧公开副本。
 *   purge-orphans     清理媒体项目中「同键存在于多个项目」的孤儿副本（分库/churn 残留）：以快照里每个资源的规范 host 为准，
 *                     某媒体项目上键的规范 host 指向别处即删除；快照未引用的键不动（由 Publisher 常规清理负责）。
 *   audit             只读审计 community-assets：按 MIME 分解、列出所有视频及其是否被修订引用、孤儿对象、最大文件。
 *   purge-unreferenced 清理 community-assets 中「未登记」与「已登记但零修订引用」的对象（删除存储对象，user_assets 行由
 *                     ON DELETE CASCADE 自动清除）；被任何修订引用的对象绝不动。破坏性：需 CONFIRM=CLEAN。
 * purge-legacy / purge-orphans / purge-unreferenced 是破坏性操作：必须分别显式输入 CONFIRM=PURGE / ORPHANS / CLEAN。 */
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { r2FromEnv } from './r2-storage.mjs';
import { cloudinaryConfigFromEnv, createCloudinary } from './cloudinary-storage.mjs';

const action = (process.env.ACTION || '').trim();
const confirm = (process.env.CONFIRM || '').trim();
if (!['probe-cloudinary', 'probe-r2', 'purge-legacy', 'purge-orphans', 'audit', 'purge-unreferenced'].includes(action)) { console.error('ACTION 必须是 probe-cloudinary / probe-r2 / purge-legacy / purge-orphans / audit / purge-unreferenced'); process.exit(2); }

const PNG_1PX = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

/* 构建 object_path → 是否被引用的映射。revision_assets / user_assets 必须分页拉全：
   单次查询会被 PostgREST 行数上限截断，导致被引用的资产被误判为孤儿（purge 会安全跳过，但审计数字会失真）。 */
async function lookupRefs(url, hdr) {
  async function all(path) {
    const out = [];
    for (let offset = 0; ; offset += 1000) {
      const res = await fetch(url + path + '&limit=1000&offset=' + offset, { headers: hdr });
      if (!res.ok) throw new Error('读取资源引用失败，HTTP ' + res.status);
      const page = await res.json();
      out.push(...page);
      if (page.length < 1000) break;
    }
    return out;
  }
  const userAssets = await all('/rest/v1/user_assets?select=id,object_path&order=id');
  const refIds = new Set((await all('/rest/v1/revision_assets?select=asset_id&order=revision_id,asset_id')).map(r => r.asset_id));
  const map = new Map();
  for (const a of userAssets) map.set(a.object_path, refIds.has(a.id));
  return map;
}

if (action === 'audit') {
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url?.trim() || !key?.trim()) { console.error('缺少 SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY'); process.exit(2); }
  const hdr = { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', Accept: 'application/json' };
  const files = [];
  async function walk(prefix) {
    for (let offset = 0; ; offset += 100) {
      const res = await fetch(url + '/storage/v1/object/list/community-assets', { method: 'POST', headers: hdr, body: JSON.stringify({ prefix, limit: 100, offset, sortBy: { column: 'name', order: 'asc' } }) });
      if (!res.ok) throw new Error('list community-assets HTTP ' + res.status);
      const page = await res.json();
      for (const o of page) { const name = (prefix ? prefix + '/' : '') + o.name; if (!o.id) await walk(name); else files.push({ name, size: Number(o.metadata && o.metadata.size) || 0, mime: (o.metadata && o.metadata.mimetype) || '' }); }
      if (page.length < 100) break;
    }
  }
  await walk('');
  const refByPath = await lookupRefs(url, hdr);
  const ref = (f) => f.name.startsWith('publication-archive/') ? 'publication-archive' : refByPath.has(f.name) ? refByPath.get(f.name) : null;
  const byMime = {};
  for (const f of files) { const cls = f.mime.startsWith('video') ? 'video' : f.mime.startsWith('image') ? 'image' : (f.mime || 'other'); (byMime[cls] = byMime[cls] || { n: 0, bytes: 0 }).n++; byMime[cls].bytes += f.size; }
  console.log('=== community-assets 分解 ===');
  console.log('总对象:', files.length, ' 总字节:', files.reduce((s, f) => s + f.size, 0));
  for (const cls in byMime) console.log('  ' + cls + ': ' + byMime[cls].n + ' 个 / ' + byMime[cls].bytes + ' B');
  console.log('=== 视频明细（ref=是否被任一修订引用）===');
  const videos = files.filter(f => f.mime.startsWith('video'));
  if (!videos.length) console.log('  （无视频）');
  for (const v of videos.sort((a, b) => b.size - a.size)) console.log('  ' + v.size + ' B  ref=' + ref(v) + '  ' + v.name);
  const orphans = files.filter(f => ref(f) === false);
  const unregistered = files.filter(f => ref(f) === null);
  console.log('=== 孤儿（已登记但无修订引用）===', orphans.length, '个 /', orphans.reduce((s, f) => s + f.size, 0), 'B');
  for (const o of orphans.sort((a, b) => b.size - a.size)) console.log('  ' + o.size + ' B  ' + o.mime + '  ref=false  ' + o.name);
  console.log('=== 未登记对象（不在 user_assets）===', unregistered.length, '个 /', unregistered.reduce((s, f) => s + f.size, 0), 'B');
  console.log('=== 最大 10 个 ===');
  for (const f of files.slice().sort((a, b) => b.size - a.size).slice(0, 10)) console.log('  ' + f.size + ' B  ' + f.mime + '  ref=' + ref(f) + '  ' + f.name);
  process.exit(0);
}

if (action === 'probe-cloudinary') {
  const config = cloudinaryConfigFromEnv();
  if (!config) { console.error('Cloudinary 凭据不完整：需要 CLOUDINARY_CLOUD_NAME / CLOUDINARY_API_KEY / CLOUDINARY_API_SECRET / CLOUDINARY_UPLOAD_PRESET 四个 Secret'); process.exit(1); }
  const cloudinary = createCloudinary(config);
  const testId = 'community/_probe/' + randomUUID();
  let failed = false;
  try {
    await cloudinary.upload(testId + '.png', PNG_1PX, 'image/png');
    console.log('upload ok:', testId);
  } catch (error) { console.error('upload 失败：' + error.message); process.exit(1); }
  try {
    const response = await fetch(cloudinary.publicURL(testId + '.png')).catch(() => null);
    if (!response || !response.ok) { console.error('公网读回失败（HTTP ' + (response ? response.status : 'network') + '）：请检查 upload preset 是否 Unsigned、公开访问是否开启'); failed = true; }
    else console.log('公网读回 ok:', response.status);
  } catch (error) { console.error('公网读回异常：' + error.message); failed = true; }
  /* list 为信息性步骤（管线暂不依赖）：探测两种签名约定，供后续启用清理时参考。 */
  try {
    const { cloudinarySignature } = await import('./cloudinary-storage.mjs');
    const ts = String(Math.floor(Date.now() / 1000));
    for (const includeKey of [false, true]) {
      const toSign = includeKey ? { max_results: '5', api_key: config.apiKey, timestamp: ts } : { max_results: '5', timestamp: ts };
      const qs = new URLSearchParams({ max_results: '5', api_key: config.apiKey, timestamp: ts, signature: cloudinarySignature(toSign, config.apiSecret) });
      const res = await fetch('https://api.cloudinary.com/v1_1/' + encodeURIComponent(config.cloudName) + '/resources/image?' + qs.toString());
      console.log('list 探测（签名' + (includeKey ? '含' : '不含') + ' api_key）：HTTP ' + res.status + (res.ok ? ' ✓ 可用约定=' + (includeKey ? '含 api_key' : '不含 api_key') : ''));
      if (res.ok) break;
    }
  } catch (error) { console.warn('list 探测异常（不影响判定）：' + error.message); }
  try {
    await cloudinary.destroy(testId + '.png');
    console.log('destroy ok');
  } catch (error) { console.error('destroy 失败：' + error.message); failed = true; }
  console.log(failed ? 'probe-cloudinary 未通过（见上方各项）' : 'probe-cloudinary 通过。');
  process.exit(failed ? 1 : 0);
}

if (action === 'probe-r2') {
  const r2 = r2FromEnv();
  if (!r2) { console.error('R2 凭据不完整：需要 R2_ACCOUNT_ID / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY / R2_BUCKET 四个 Secret'); process.exit(1); }
  const testKey = 'community/_probe/' + randomUUID() + '.txt';
  const bytes = new TextEncoder().encode('r2 probe ' + new Date().toISOString());
  await r2.put(testKey, bytes, 'text/plain');
  console.log('PUT ok:', testKey);
  const base = String(process.env.R2_PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
  if (base) {
    const res = await fetch(base + '/' + testKey).catch(() => null);
    if (!res || !res.ok) console.warn('警告：公网读回失败（HTTP ' + (res ? res.status : 'network') + '）。请检查 R2_PUBLIC_BASE_URL 与桶的公开访问设置。');
    else console.log('公网读回 ok:', res.status);
  }
  await r2.remove(testKey);
  console.log('DELETE ok。R2 probe 通过。');
  process.exit(0);
}

/* purge-unreferenced */
if (action === 'purge-unreferenced') {
  if (confirm !== 'CLEAN') { console.error('purge-unreferenced 需要 CONFIRM=CLEAN 才会执行'); process.exit(2); }
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url?.trim() || !key?.trim()) { console.error('缺少 SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY'); process.exit(2); }
  const hdr = { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', Accept: 'application/json' };
  const files = [];
  async function walk(prefix) {
    for (let offset = 0; ; offset += 100) {
      const res = await fetch(url + '/storage/v1/object/list/community-assets', { method: 'POST', headers: hdr, body: JSON.stringify({ prefix, limit: 100, offset, sortBy: { column: 'name', order: 'asc' } }) });
      if (!res.ok) throw new Error('list community-assets HTTP ' + res.status);
      const page = await res.json();
      for (const o of page) { const name = (prefix ? prefix + '/' : '') + o.name; if (!o.id) await walk(name); else files.push({ name, size: Number(o.metadata && o.metadata.size) || 0, mime: (o.metadata && o.metadata.mimetype) || '' }); }
      if (page.length < 100) break;
    }
  }
  await walk('');
  const refByPath = await lookupRefs(url, hdr);
  const toDelete = [];
  const cutover=await fetch(url+'/rest/v1/rpc/community_storage_gateway_enabled',{method:'POST',headers:hdr,body:'{}',redirect:'error'});
  const gateway=await cutover.json();
  if(!cutover.ok && !(cutover.status===404 && gateway.code==='PGRST202'))throw new Error('无法确认上传模式，请重新运行。');
  for (const f of files) {
    // Personal originals have two UUID path segments. Site-owned private
    // publication archives are intentionally independent of the original path.
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(?:jpg|jpeg|png|webp|mp4|pdf|txt)$/i.test(f.name)) continue;
    const state = refByPath.has(f.name) ? (refByPath.get(f.name) ? 'referenced' : 'orphan') : 'unregistered';
    // With reservations enabled, recovery in the media gateway owns pending uploads.
    if (state === 'unregistered' && gateway===true) continue;
    if (state !== 'referenced') toDelete.push({ ...f, state });
  }
  const unreg = toDelete.filter(f => f.state === 'unregistered');
  const orph = toDelete.filter(f => f.state === 'orphan');
  console.log('待删：未登记 ' + unreg.length + ' 个/' + unreg.reduce((s, f) => s + f.size, 0) + ' B，登记零引用 ' + orph.length + ' 个/' + orph.reduce((s, f) => s + f.size, 0) + ' B');
  // 逐个删除：批量删除是事务性的，一个被外键引用会连累整批回滚；逐个删则安全的照常删除、被引用的自动跳过。
  let deleted = 0, deletedBytes = 0, skipped = 0;
  for (const f of toDelete) {
    const res = await fetch(url + '/storage/v1/object/community-assets', { method: 'DELETE', headers: hdr, body: JSON.stringify({ prefixes: [f.name] }) });
    if (res.ok) { deleted++; deletedBytes += f.size; console.log('  ✓ 已删 ' + f.state + ' ' + f.size + ' B ' + f.name); }
    else { skipped++; console.log('  ✗ 跳过（HTTP ' + res.status + '，可能被引用）' + f.state + ' ' + f.size + ' B ' + f.name); }
  }
  console.log('purge-unreferenced 完成：删除 ' + deleted + ' 个 / ' + deletedBytes + ' B，跳过 ' + skipped + ' 个（user_assets 行由 ON DELETE CASCADE 清除）。');
  process.exit(0);
}

/* purge-orphans */
if (action === 'purge-orphans') {
  if (confirm !== 'ORPHANS') { console.error('purge-orphans 需要 CONFIRM=ORPHANS 才会执行'); process.exit(2); }
  const nodePath = await import('node:path');
  const nodeUrl = await import('node:url');
  const root = nodePath.resolve(nodePath.dirname(nodeUrl.fileURLToPath(import.meta.url)), '..');
  const snapshot = JSON.parse(await readFile(nodePath.join(root, 'data', 'community-public.json'), 'utf8'));
  const refMap = new Map();
  for (const item of snapshot.items || []) for (const a of item.assets || []) {
    try { const u = new URL(a.url); const at = u.pathname.indexOf('/community/'); if (at >= 0) refMap.set(u.pathname.slice(at + 1), u.host); }
    catch (e) { /* 跳过无法解析的 URL */ }
  }
  console.log('快照规范资源数：', refMap.size);
  let totalOrphans = 0;
  for (const suffix of ['', '_2', '_3']) {
    const mUrl = (process.env['MEDIA_SUPABASE_URL' + suffix] || '').trim();
    const mKey = (process.env['MEDIA_SUPABASE_SERVICE_ROLE_KEY' + suffix] || '').trim();
    if (!mUrl || !mKey) continue;
    const host = new URL(mUrl).host;
    const supa = async (route, init = {}) => {
      const res = await fetch(mUrl + route, { ...init, headers: { apikey: mKey, Authorization: 'Bearer ' + mKey, 'Content-Type': 'application/json', ...(init.headers || {}) } });
      if (!res.ok) throw new Error(route + ' HTTP ' + res.status);
      return res;
    };
    const keys = [];
    async function walk(prefix) {
      for (let offset = 0; ; offset += 100) {
        const page = await (await supa('/storage/v1/object/list/published-media', { method: 'POST', body: JSON.stringify({ prefix, limit: 100, offset, sortBy: { column: 'name', order: 'asc' } }) })).json();
        for (const o of page) { const name = (prefix ? prefix + '/' : '') + o.name; if (!o.id) await walk(name); else keys.push(name); }
        if (page.length < 100) break;
      }
    }
    await walk('community');
    const orphans = keys.filter(k => { const canon = refMap.get(k); return canon && canon !== host; });
    console.log('媒体项目 ' + host + '：' + keys.length + ' 个对象，孤儿 ' + orphans.length + ' 个（规范 host 在别处）');
    for (let i = 0; i < orphans.length; i += 100) {
      await supa('/storage/v1/object/published-media', { method: 'DELETE', body: JSON.stringify({ prefixes: orphans.slice(i, i + 100) }) });
    }
    totalOrphans += orphans.length;
  }
  console.log('purge-orphans 完成：共删除', totalOrphans, '个孤儿副本。');
  process.exit(0);
}

/* purge-legacy */
if (confirm !== 'PURGE') { console.error('purge-legacy 需要 CONFIRM=PURGE 才会执行。'); process.exit(2); }
const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url?.trim() || !key?.trim()) { console.error('缺少 SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY'); process.exit(2); }
async function supa(route, init = {}) {
  const res = await fetch(url + route, { ...init, headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', ...(init.headers || {}) } });
  if (!res.ok) throw new Error(route + ' HTTP ' + res.status);
  return res;
}
const all = [];
async function walk(prefix) {
  for (let offset = 0; ; offset += 100) {
    const page = await (await supa('/storage/v1/object/list/published-media', { method: 'POST', body: JSON.stringify({ prefix, limit: 100, offset, sortBy: { column: 'name', order: 'asc' } }) })).json();
    for (const object of page) {
      const name = (prefix ? prefix + '/' : '') + object.name;
      if (!object.id) await walk(name); else all.push(name);
    }
    if (page.length < 100) break;
  }
}
await walk('');
const snapshot=JSON.parse(await readFile(new URL('../data/community-public.json',import.meta.url),'utf8'));
const publicRoot=new URL('/storage/v1/object/public/published-media/',url).href;
const retained=new Set(snapshot.items.flatMap(item=>item.assets.map(asset=>asset.url))
 .filter(media=>media.startsWith(publicRoot)).map(media=>decodeURIComponent(media.slice(publicRoot.length))));
const obsolete=all.filter(name=>!retained.has(name));
for (let i = 0; i < obsolete.length; i += 100) {
  await supa('/storage/v1/object/published-media', { method: 'DELETE', body: JSON.stringify({ prefixes: obsolete.slice(i, i + 100) }) });
}
console.log('已清理旧项目中的公开副本',obsolete.length,'个，保留当前发布内容引用的副本',all.length-obsolete.length,'个。');
