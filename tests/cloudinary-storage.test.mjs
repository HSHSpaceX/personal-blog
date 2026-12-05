/* Cloudinary 客户端单测：签名算法、按类型路由、管理 API 请求体、分页。fetch 全部打桩。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createCloudinary, cloudinarySignature, cloudinaryConfigFromEnv, resourceTypeFor } from '../scripts/cloudinary-storage.mjs';

const CONFIG = { cloudName: 'demo-cloud', apiKey: 'AK', apiSecret: 'SEC', uploadPreset: 'PRESET' };
const client = () => createCloudinary(CONFIG);
const sha1 = (v) => createHash('sha1').update(v).digest('hex');

function stubFetch(responder) {
  const calls = [];
  const saved = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), init }); return responder(String(url), init, calls.length); };
  return { calls, restore: () => { globalThis.fetch = saved; } };
}

test('resourceTypeFor routes by extension', () => {
  assert.equal(resourceTypeFor('community/a/b/c.png'), 'image');
  assert.equal(resourceTypeFor('community/a/b/c.jpg'), 'image');
  assert.equal(resourceTypeFor('community/a/b/c.webp'), 'image');
  assert.equal(resourceTypeFor('community/a/b/c.mp4'), 'video');
  assert.equal(resourceTypeFor('community/a/b/c.pdf'), 'raw');
  assert.equal(resourceTypeFor('community/a/b/c.txt'), 'raw');
});

test('cloudinarySignature matches the documented algorithm (sorted k=v + secret, SHA-1)', () => {
  const sig = cloudinarySignature({ timestamp: '123', public_id: 'a/b' }, 'SEC');
  assert.equal(sig, sha1('public_id=a/b&timestamp=123SEC'));
});

test('upload posts multipart to the type-routed endpoint with preset/public_id/overwrite', async () => {
  const { calls, restore } = stubFetch(() => new Response(JSON.stringify({ public_id: 'community/x/y/z', version: 1 }), { status: 200 }));
  try {
    await client().upload('community/x/y/z.mp4', new Uint8Array([1, 2]), 'video/mp4');
    assert.equal(calls[0].url, 'https://api.cloudinary.com/v1_1/demo-cloud/video/upload');
    assert.equal(calls[0].init.method, 'POST');
    const form = calls[0].init.body;
    assert.ok(form instanceof FormData);
    assert.equal(form.get('upload_preset'), 'PRESET');
    assert.equal(form.get('public_id'), 'community/x/y/z');
    assert.equal(form.get('overwrite'), null, 'unsigned uploads must not send overwrite');
  } finally { restore(); }
});

test('destroy signs public_id + timestamp and routes non-image resource types', async () => {
  const { calls, restore } = stubFetch(() => new Response(JSON.stringify({ result: 'ok' }), { status: 200 }));
  try {
    await client().destroy('community/x/y/z.png');
    assert.equal(calls[0].url, 'https://api.cloudinary.com/v1_1/demo-cloud/image/destroy');
    assert.equal(calls[0].init.method, 'POST');
    assert.match(String(calls[0].init.headers['Content-Type']), /x-www-form-urlencoded/);
    const body = Object.fromEntries(new URLSearchParams(calls[0].init.body));
    assert.equal(body.public_id, 'community/x/y/z');
    assert.equal(body.api_key, 'AK');
    assert.equal(body.signature, sha1('public_id=community/x/y/z&timestamp=' + body.timestamp + 'SEC'));
    await client().destroy('community/x/y/z.mp4');
    assert.equal(calls[1].url, 'https://api.cloudinary.com/v1_1/demo-cloud/video/destroy');
    const videoBody = Object.fromEntries(new URLSearchParams(calls[1].init.body));
    assert.equal(videoBody.signature, sha1('public_id=community/x/y/z&timestamp=' + videoBody.timestamp + 'SEC'));
  } finally { restore(); }
});

test('listResources follows next_cursor and appends formats', async () => {
  const { calls, restore } = stubFetch((url, init, n) => {
    void url; void init;
    const page = n === 1
      ? { resources: [{ public_id: 'community/a/b/c', format: 'png' }], next_cursor: 'CUR1' }
      : { resources: [{ public_id: 'community/d/e/f', format: 'mp4' }] };
    return new Response(JSON.stringify(page), { status: 200 });
  });
  try {
    const names = await client().listResources('video');
    assert.deepEqual(names, ['community/a/b/c.png', 'community/d/e/f.mp4']);
    assert.equal(calls[0].init.method, 'GET');
    assert.match(calls[0].url, /\/resources\/video\?/);
    const firstBody = Object.fromEntries(new URLSearchParams(calls[0].url.split('?')[1]));
    const secondBody = Object.fromEntries(new URLSearchParams(calls[1].url.split('?')[1]));
    assert.equal(firstBody.max_results, '100');
    assert.equal(secondBody.next_cursor, 'CUR1');
    assert.equal(firstBody.signature, sha1('max_results=100&timestamp=' + firstBody.timestamp + 'SEC'));
  } finally { restore(); }
});

test('publicURL is version-less and type-routed', () => {
  assert.equal(client().publicURL('community/i/r/a.png'), 'https://res.cloudinary.com/demo-cloud/image/upload/community/i/r/a.png');
  assert.equal(client().publicURL('community/i/r/a.mp4'), 'https://res.cloudinary.com/demo-cloud/video/upload/community/i/r/a.mp4');
});

test('incomplete env yields null (publisher falls back)', () => {
  assert.equal(cloudinaryConfigFromEnv({}), null);
  assert.equal(cloudinaryConfigFromEnv({ CLOUDINARY_CLOUD_NAME: 'c', CLOUDINARY_API_KEY: 'k', CLOUDINARY_API_SECRET: 's' }), null);
  assert.ok(cloudinaryConfigFromEnv({ CLOUDINARY_CLOUD_NAME: 'c', CLOUDINARY_API_KEY: 'k', CLOUDINARY_API_SECRET: 's', CLOUDINARY_UPLOAD_PRESET: 'p' }));
});
