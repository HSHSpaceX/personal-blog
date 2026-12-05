/* Cloudflare R2（S3 兼容）最小客户端：Publisher 只需要 PUT/DELETE/LIST 三个操作。
 * 手写 SigV4 签名（node:crypto），零第三方依赖。凭据只从环境变量读取，绝不写入仓库或日志。
 * 私有原件仍留在 Supabase；本客户端只承载「批准后的公开副本」。 */
import { createHmac, createHash } from 'node:crypto';

const R2_HOST_SUFFIX = '.r2.cloudflarestorage.com';
const EMPTY_SHA256 = createHash('sha256').update('').digest('hex');

const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const hmac = (key, value) => createHmac('sha256', key).update(value).digest();
/* RFC3986：encodeURIComponent 之外还要转义 !'()* */
const encode = (value) => encodeURIComponent(String(value)).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
const uriPath = (path) => String(path).split('/').map(encode).join('/');

async function signingKey(secret, dateStamp, region) {
  let key = hmac('AWS4' + secret, dateStamp);
  key = hmac(key, region);
  key = hmac(key, 's3');
  return hmac(key, 'aws4_request');
}

export function createR2({ accountId, accessKeyId, secretAccessKey, bucket, region = 'auto', host, now = () => new Date() }) {
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) throw new Error('R2 凭据或桶名不完整');
  const hostname = host || accountId + R2_HOST_SUFFIX;

  async function request(method, key, { body = null, contentType = '', query = {} } = {}) {
    const moment = now();
    const amzDate = moment.toISOString().replace(/[:-]|\.\d{3}/g, '');
    const dateStamp = amzDate.slice(0, 8);
    const canonicalUri = '/' + bucket + (key ? '/' + uriPath(key) : '');
    const queryPairs = Object.keys(query).sort().map((name) => encode(name) + '=' + encode(query[name]));
    const canonicalQuery = queryPairs.join('&');
    const payloadHash = body ? sha256(body) : EMPTY_SHA256;
    const headers = { host: hostname, 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate };
    if (contentType) headers['content-type'] = contentType;
    const names = Object.keys(headers).sort();
    const canonicalHeaders = names.map((name) => name + ':' + String(headers[name]).trim() + '\n').join('');
    const signedHeaders = names.join(';');
    const canonicalRequest = [method, canonicalUri, canonicalQuery, canonicalHeaders, signedHeaders, payloadHash].join('\n');
    const scope = dateStamp + '/' + region + '/s3/aws4_request';
    const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonicalRequest)].join('\n');
    const signature = createHmac('sha256', await signingKey(secretAccessKey, dateStamp, region)).update(stringToSign).digest('hex');
    const url = 'https://' + hostname + canonicalUri + (canonicalQuery ? '?' + canonicalQuery : '');
    const response = await fetch(url, {
      method,
      body: body || undefined,
      headers: { ...headers, Authorization: 'AWS4-HMAC-SHA256 Credential=' + accessKeyId + '/' + scope + ', SignedHeaders=' + signedHeaders + ', Signature=' + signature }
    });
    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).slice(0, 200);
      throw new Error('R2 ' + method + ' 失败：HTTP ' + response.status + (detail ? ' ' + detail : ''));
    }
    return response;
  }

  return {
    /* 公开副本按内容不可变命名（community/<item>/<rev>/<asset>.<ext>），可长期缓存。 */
    put: (key, bytes, mime) => request('PUT', key, { body: bytes, contentType: mime || 'application/octet-stream' }),
    remove: (key) => request('DELETE', key),
    async list(prefix) {
      const names = [];
      let token = '';
      for (;;) {
        const query = { 'list-type': '2', prefix, 'max-keys': '1000' };
        if (token) query['continuation-token'] = token;
        const text = await (await request('GET', '', { query })).text();
        for (const match of text.matchAll(/<Key>([^<]+)<\/Key>/g)) names.push(match[1]);
        if (!/<IsTruncated>true<\/IsTruncated>/.test(text)) break;
        const next = text.match(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/);
        if (!next) break;
        token = next[1];
      }
      return names;
    }
  };
}

/* 从环境变量构建；缺任何一项返回 null（Publisher 回退 Supabase published-media）。 */
export function r2FromEnv(env = process.env) {
  const accountId = (env.R2_ACCOUNT_ID || '').trim();
  const accessKeyId = (env.R2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = (env.R2_SECRET_ACCESS_KEY || '').trim();
  const bucket = (env.R2_BUCKET || '').trim();
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) return null;
  return createR2({ accountId, accessKeyId, secretAccessKey, bucket });
}
