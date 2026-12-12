#!/usr/bin/env node
/* 一次性工具：把"媒体项目 published-media 里的公开副本"压小（访客实际加载的就是这些）。
 *
 * 安全边界：
 *  - 只动 published-media（公开副本）；主项目 community-assets 的原件绝不修改（留作备份/回退）。
 *  - 保持每个文件的路径和扩展名完全不变 → 站点引用不受影响，发布器按 URL 去重会继续跳过（压缩结果不被覆盖）。
 *  - 仅当新版本"有效且更小"时才替换；否则跳过。
 *  - 图片：最长边缩到 ≤1600px 后重编码（JPEG 质量75 / PNG 去元数据）。视频：H.264 crf28 重编码。
 *
 * 运行模式：
 *  - 默认 = 预演（dry-run）：压到临时文件、量尺寸、只报告，不上传任何东西。
 *  - 正式执行：环境变量 CONFIRM=COMPRESS。
 *
 * 凭据来自 Actions 环境：MEDIA_SUPABASE_URL[_2/_3] + MEDIA_SUPABASE_SERVICE_ROLE_KEY[_2/_3]。
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFile, readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const run = promisify(execFile);

const MIN_BYTES = 150 * 1024;      // 只处理大于此值的文件
const MAX_SIDE = 1600;             // 图片最长边上限
const JPEG_Q = 75;
const APPLY = (process.env.CONFIRM || '').trim() === 'COMPRESS';

const projects = [];
for (const sfx of ['', '_2', '_3']) {
  const url = (process.env['MEDIA_SUPABASE_URL' + sfx] || '').trim().replace(/\/+$/, '');
  const key = (process.env['MEDIA_SUPABASE_SERVICE_ROLE_KEY' + sfx] || '').trim();
  if (url && key) projects.push({ url, key, tag: '媒体' + (sfx || '①') });
}
if (!projects.length) { console.error('未找到任何媒体项目凭据（MEDIA_SUPABASE_URL*）'); process.exit(2); }

// 检测图片命令（IM7=magick / IM6=convert）与 ffmpeg 是否可用
let IMG = null;
for (const cand of ['magick', 'convert']) { try { await run(cand, ['-version']); IMG = cand; break; } catch {} }
let HAS_FFMPEG = false;
try { await run('ffmpeg', ['-version']); HAS_FFMPEG = true; } catch {}
console.log('工具: 图片=' + (IMG || '无!') + '  视频ffmpeg=' + (HAS_FFMPEG ? '有' : '无!'));
if (!IMG) { console.error('缺少 ImageMagick，无法压缩图片'); process.exit(3); }

async function req(p, route, init = {}) {
  const res = await fetch(p.url + route, { ...init, redirect: 'error', headers: { apikey: p.key, Authorization: 'Bearer ' + p.key, ...(init.headers || {}) } });
  if (!res.ok) { const t = (await res.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 160); throw new Error('HTTP ' + res.status + ' ' + t); }
  return res;
}
const enc = (p) => p.split('/').map(encodeURIComponent).join('/');

// 递归列出 published-media 下 community/ 的文件（含大小、mime）
async function listFiles(p) {
  const out = [];
  async function walk(prefix) {
    for (let offset = 0; ; offset += 100) {
      const res = await req(p, '/storage/v1/object/list/published-media', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prefix, limit: 100, offset, sortBy: { column: 'name', order: 'asc' } }) });
      const page = await res.json();
      for (const o of page) {
        const full = prefix ? prefix + '/' + o.name : o.name;
        if (o.id) out.push({ path: full, size: (o.metadata && o.metadata.size) || 0, mime: (o.metadata && o.metadata.mimetype) || '' });
        else await walk(full);
      }
      if (page.length < 100) break;
    }
  }
  await walk('community');
  return out;
}

// 压缩一个 buffer；返回更小的新 buffer，或 null（无效/没更小/类型不支持）
async function compress(buf, mime, dir) {
  const ext = mime === 'image/jpeg' ? 'jpg' : mime === 'image/png' ? 'png' : mime === 'video/mp4' ? 'mp4' : null;
  if (!ext) return null;
  if (mime === 'video/mp4' && !HAS_FFMPEG) return null;
  const inp = path.join(dir, 'in.' + ext), outp = path.join(dir, 'out.' + ext);
  await writeFile(inp, Buffer.from(buf));
  try {
    if (mime === 'image/jpeg') await run(IMG, [inp, '-auto-orient', '-resize', MAX_SIDE + 'x' + MAX_SIDE + '>', '-strip', '-interlace', 'Plane', '-quality', String(JPEG_Q), outp], { maxBuffer: 1 << 26 });
    else if (mime === 'image/png') await run(IMG, [inp, '-auto-orient', '-resize', MAX_SIDE + 'x' + MAX_SIDE + '>', '-strip', outp], { maxBuffer: 1 << 26 });
    else if (mime === 'video/mp4') await run('ffmpeg', ['-y', '-loglevel', 'error', '-i', inp, '-c:v', 'libx264', '-crf', '28', '-preset', 'veryfast', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', outp], { timeout: 300000, maxBuffer: 1 << 26 });
    const ob = await readFile(outp);
    // 魔数校验，确保产物是合法的同类型文件
    if (mime === 'image/jpeg' && !(ob.length > 3 && ob[0] === 0xff && ob[1] === 0xd8 && ob[2] === 0xff)) return null;
    if (mime === 'image/png' && ob.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return null;
    if (mime === 'video/mp4' && ob.subarray(4, 8).toString('latin1') !== 'ftyp') return null;
    if (ob.length === 0 || ob.length >= buf.length) return null; // 没更小就不换
    return ob;
  } catch (e) { return null; }
  finally { await rm(inp, { force: true }).catch(() => {}); await rm(outp, { force: true }).catch(() => {}); }
}

(async () => {
  console.log(APPLY ? '=== 正式执行 (CONFIRM=COMPRESS) ===' : '=== 预演 dry-run（只报告，不上传）===');
  const dir = await mkdtemp(path.join(tmpdir(), 'cm-'));
  let before = 0, after = 0, done = 0, skipped = 0;
  try {
    for (const p of projects) {
      let files;
      try { files = await listFiles(p); } catch (e) { console.log('[' + p.tag + '] 列目录失败: ' + e.message); continue; }
      const big = files.filter((f) => f.size > MIN_BYTES);
      console.log('[' + p.tag + '] 共 ' + files.length + ' 个文件，其中 ' + big.length + ' 个 > ' + Math.round(MIN_BYTES / 1024) + 'KB');
      for (const f of big) {
        const leaf = f.path.split('/').pop();
        let buf;
        try { const res = await req(p, '/storage/v1/object/published-media/' + enc(f.path)); buf = new Uint8Array(await res.arrayBuffer()); }
        catch (e) { console.log('  下载失败 ' + leaf + ': ' + e.message); skipped++; continue; }
        const comp = await compress(buf, f.mime, dir);
        if (!comp) { console.log('  跳过(未更小/无效/不支持) ' + (f.size / 1024).toFixed(0) + 'KB  ' + leaf); skipped++; continue; }
        before += buf.length; after += comp.length; done++;
        console.log('  ✓ ' + (buf.length / 1048576).toFixed(2) + 'MB → ' + (comp.length / 1048576).toFixed(2) + 'MB (省 ' + Math.round((1 - comp.length / buf.length) * 100) + '%)  ' + leaf);
        if (APPLY) {
          try { await req(p, '/storage/v1/object/published-media/' + enc(f.path), { method: 'POST', headers: { 'Content-Type': f.mime, 'x-upsert': 'true' }, body: comp }); }
          catch (e) { console.log('  ✗ 上传失败 ' + leaf + ': ' + e.message); done--; skipped++; }
        }
      }
    }
  } finally { await rm(dir, { recursive: true, force: true }).catch(() => {}); }
  console.log('———');
  console.log((APPLY ? '已压缩并上传 ' : '可压缩(dry-run) ') + done + ' 个，跳过 ' + skipped + ' 个');
  if (before) console.log('合计: ' + (before / 1048576).toFixed(2) + 'MB → ' + (after / 1048576).toFixed(2) + 'MB（省 ' + Math.round((1 - after / before) * 100) + '%）');
  if (!APPLY) console.log('（这是预演，未上传任何文件。确认无误后，用 CONFIRM=COMPRESS 正式执行。）');
})();
