/* Cloudinary 公开副本客户端（免费层，无需银行卡）。
 * 上传走「未签名 upload preset」（算法零风险）；删除/列表走管理 API 签名：
 *   string_to_sign = 参数按 key 排序后 k=v&… 拼接 + api_secret，SHA-1 hex（Cloudinary 文档标准）。
 * 资源按扩展名路由：图片 /image/upload，视频 /video/upload，PDF/TXT /raw/upload。
 * 凭据只从环境变量读取，绝不写入仓库或日志。私有原件仍留在 Supabase。 */
import { createHash } from 'node:crypto';

const sha1 = (value) => createHash('sha1').update(value).digest('hex');

/* 管理 API 签名：timestamp 与其余业务参数一起参与（排除 api_key/signature/file）。 */
export function cloudinarySignature(params, apiSecret) {
  const toSign = Object.keys(params).sort().map((key) => key + '=' + params[key]).join('&') + apiSecret;
  return sha1(toSign);
}

export function resourceTypeFor(pathOrExt) {
  const ext = String(pathOrExt).split('.').pop().toLowerCase();
  if (ext === 'mp4') return 'video';
  if (ext === 'pdf' || ext === 'txt') return 'raw';
  return 'image';
}

export function createCloudinary(config) {
  const { cloudName, apiKey, apiSecret, uploadPreset } = config || {};
  if (!cloudName || !apiKey || !apiSecret || !uploadPreset) throw new Error('Cloudinary 配置不完整');
  const base = 'https://api.cloudinary.com/v1_1/' + encodeURIComponent(cloudName);

  /* 管理 API 端点：destroy 走 POST /<resource_type>/destroy（表单）；resources 走 GET /resources/<type>（查询串）。
     签名算法相同：参数（含 timestamp）排序后 k=v&… 拼接 + api_secret，SHA-1。 */
  async function adminCall(path, params, useQuery) {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = cloudinarySignature({ ...params, timestamp }, apiSecret);
    const all = { ...params, api_key: apiKey, timestamp, signature };
    let response;
    if (useQuery) {
      const qs = new URLSearchParams();
      for (const [key, value] of Object.entries(all)) qs.append(key, value);
      response = await fetch(base + path + '?' + qs.toString(), { method: 'GET' });
    } else {
      const form = new URLSearchParams();
      for (const [key, value] of Object.entries(all)) form.append(key, value);
      response = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form.toString() });
    }
    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).slice(0, 200);
      throw new Error('Cloudinary ' + path + ' 失败：HTTP ' + response.status + ' ' + detail);
    }
    return response.json();
  }

  return {
    cloudName,
    /* publicURL：无版本号 URL 始终解析到最新版本；键不可变，可长期缓存。 */
    publicURL: (name) => 'https://res.cloudinary.com/' + encodeURIComponent(cloudName) + '/' + resourceTypeFor(name) + '/upload/' + name,
    /* public_id 不带扩展名；overwrite=true 防止同键重传造成版本膨胀。 */
    async upload(name, bytes, mime) {
      const resourceType = resourceTypeFor(name);
      const form = new FormData();
      form.append('file', new Blob([bytes], { type: mime || 'application/octet-stream' }), 'asset');
      form.append('upload_preset', uploadPreset);
      form.append('public_id', String(name).replace(/\.[^.]+$/, ''));
      /* 注意：unsigned 上传不允许 overwrite 参数（Cloudinary API 限制）。
         去重逻辑已避免无谓重传；无版本号 URL 始终解析到最新版本，重传不破坏链接。 */
      const response = await fetch(base + '/' + resourceType + '/upload', { method: 'POST', body: form });
      if (!response.ok) {
        const detail = (await response.text().catch(() => '')).slice(0, 200);
        throw new Error('Cloudinary upload 失败：HTTP ' + response.status + ' ' + detail);
      }
      return response.json();
    },
    async destroy(name) {
      const resourceType = resourceTypeFor(name);
      const publicId = String(name).replace(/\.[^.]+$/, '');
      await adminCall('/' + resourceType + '/destroy', { public_id: publicId }, false);
    },
    /* 分页列出某资源类型的全部 public_id（清理用；数量级几百，够用）。 */
    async listResources(resourceType) {
      const ids = [];
      let cursor = '';
      for (;;) {
        const params = { max_results: '100' };
        if (cursor) params.next_cursor = cursor;
        const page = await adminCall('/resources/' + resourceType, params, true);
        for (const resource of page.resources || []) ids.push(resource.public_id + '.' + (resource.format || ''));
        if (!page.next_cursor) break;
        cursor = page.next_cursor;
      }
      return ids;
    }
  };
}

/* 从环境变量构建配置；缺任何一项返回 null（Publisher 回退 Supabase published-media）。 */
export function cloudinaryConfigFromEnv(env = process.env) {
  const config = {
    cloudName: (env.CLOUDINARY_CLOUD_NAME || '').trim(),
    apiKey: (env.CLOUDINARY_API_KEY || '').trim(),
    apiSecret: (env.CLOUDINARY_API_SECRET || '').trim(),
    uploadPreset: (env.CLOUDINARY_UPLOAD_PRESET || '').trim()
  };
  if (!config.cloudName || !config.apiKey || !config.apiSecret || !config.uploadPreset) return null;
  return config;
}
