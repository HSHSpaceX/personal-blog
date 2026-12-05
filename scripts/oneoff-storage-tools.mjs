/* 一次性存储工具（经 One-off storage tools 工作流触发，凭据只来自 Actions Secrets）：
 *   probe-cloudinary  Cloudinary 凭据冒烟：上传测试图 → 公网读回 → 列表可见 → 删除，全程不留对象。
 *   probe-r2          R2 凭据冒烟：PUT → 公网读回 → DELETE。
 *   purge-legacy      清空 Supabase published-media 桶的旧公开副本（公开后端切换并验证后执行，回收空间）。
 * purge-legacy 是破坏性操作：必须显式输入 CONFIRM=PURGE。 */
import { randomUUID } from 'node:crypto';
import { r2FromEnv } from './r2-storage.mjs';
import { cloudinaryConfigFromEnv, createCloudinary } from './cloudinary-storage.mjs';

const action = (process.env.ACTION || '').trim();
const confirm = (process.env.CONFIRM || '').trim();
if (!['probe-cloudinary', 'probe-r2', 'purge-legacy'].includes(action)) { console.error('ACTION 必须是 probe-cloudinary / probe-r2 / purge-legacy'); process.exit(2); }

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
  try {
    const listed = await cloudinary.listResources('image');
    if (!listed.includes(testId + '.png')) { console.error('list 未找到探针对象（管理 API 签名或权限问题）'); failed = true; }
    else console.log('list ok');
  } catch (error) { console.error('list 失败：' + error.message); failed = true; }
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
