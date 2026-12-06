/* 一次性存储工具（经 One-off storage tools 工作流触发，凭据只来自 Actions Secrets）：
 *   probe-cloudinary  Cloudinary 凭据冒烟：上传测试图 → 公网读回 → 列表可见 → 删除，全程不留对象。
 *   probe-r2          R2 凭据冒烟：PUT → 公网读回 → DELETE。
 *   purge-legacy      清空 Supabase published-media 桶的旧公开副本（公开后端切换并验证后执行，回收空间）。
 *   purge-orphans     清理媒体项目中「同键存在于多个项目」的孤儿副本（分库/churn 残留）：以快照里每个资源的规范 host 为准，
 *                     某媒体项目上键的规范 host 指向别处即删除；快照未引用的键不动（由 Publisher 常规清理负责）。
 * purge-legacy / purge-orphans 是破坏性操作：必须分别显式输入 CONFIRM=PURGE / CONFIRM=ORPHANS。 */
import { randomUUID } from 'node:crypto';
import { r2FromEnv } from './r2-storage.mjs';
import { cloudinaryConfigFromEnv, createCloudinary } from './cloudinary-storage.mjs';

const action = (process.env.ACTION || '').trim();
const confirm = (process.env.CONFIRM || '').trim();
if (!['probe-cloudinary', 'probe-r2', 'purge-legacy', 'purge-orphans'].includes(action)) { console.error('ACTION 必须是 probe-cloudinary / probe-r2 / purge-legacy / purge-orphans'); process.exit(2); }

const PNG_1PX = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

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

/* purge-orphans */
if (action === 'purge-orphans') {
  if (confirm !== 'ORPHANS') { console.error('purge-orphans 需要 CONFIRM=ORPHANS 才会执行'); process.exit(2); }
  const { readFile } = await import('node:fs/promises');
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
if (confirm !== 'PURGE') { console.error('purge-legacy 需要 CONFIRM=PURGE 才会执行（将清空 Supabase published-media 桶全部对象）'); process.exit(2); }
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
console.log('找到', all.length, '个对象');
for (let i = 0; i < all.length; i += 100) {
  await supa('/storage/v1/object/published-media', { method: 'DELETE', body: JSON.stringify({ prefixes: all.slice(i, i + 100) }) });
}
console.log('已清空 Supabase published-media：', all.length, '个对象。');
