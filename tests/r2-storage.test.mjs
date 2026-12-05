/* R2 客户端单测：URL/方法/签名结构、分页 list、错误抛出。fetch 全部打桩，不发真实请求。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createR2 } from '../scripts/r2-storage.mjs';

const NOW = new Date('2026-12-05T12:00:00Z');
function stubFetch(responder) {
  const calls = [];
  const saved = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), init }); return responder(url, init, calls.length); };
  return { calls, restore: () => { globalThis.fetch = saved; } };
}
const client = (extra = {}) => createR2({ accountId: 'acct123', accessKeyId: 'AKID', secretAccessKey: 'SECRET', bucket: 'pub-bucket', now: () => NOW, ...extra });

test('put signs and sends to the R2 endpoint with content hash and auth header', async () => {
  const { calls, restore } = stubFetch(() => new Response(null, { status: 200 }));
  try {
    await client().put('community/i/r/a.png', new Uint8Array([1, 2, 3]), 'image/png');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://acct123.r2.cloudflarestorage.com/pub-bucket/community/i/r/a.png');
    assert.equal(calls[0].init.method, 'PUT');
    assert.equal(calls[0].init.headers['content-type'], 'image/png');
    const auth = calls[0].init.headers.Authorization;
    assert.match(auth, /^AWS4-HMAC-SHA256 Credential=AKID\/20261205\/auto\/s3\/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/);
  } finally { restore(); }
});

test('signature is deterministic for identical inputs', async () => {
  const { calls, restore } = stubFetch(() => new Response(null, { status: 200 }));
  try {
    const r2 = client();
    await r2.put('community/i/r/a.png', new Uint8Array([9]), 'image/png');
    await r2.put('community/i/r/a.png', new Uint8Array([9]), 'image/png');
    assert.equal(calls[0].init.headers.Authorization, calls[1].init.headers.Authorization);
  } finally { restore(); }
});

test('list follows continuation tokens and collects keys', async () => {
  const { calls, restore } = stubFetch((url, init, n) => {
    if (n === 1) {
      assert.match(String(url), /\?list-type=2&max-keys=1000&prefix=community%2F/);
      return new Response('<ListBucketResult><IsTruncated>true</IsTruncated><NextContinuationToken>TOKEN+1/</NextContinuationToken><Key>community/a.png</Key></ListBucketResult>', { status: 200 });
    }
    assert.match(String(url), /continuation-token=TOKEN%2B1%2F/);
    return new Response('<ListBucketResult><IsTruncated>false</IsTruncated><Key>community/b.png</Key></ListBucketResult>', { status: 200 });
  });
  try {
    const names = await client().list('community/');
    assert.deepEqual(names, ['community/a.png', 'community/b.png']);
  } finally { restore(); }
});

test('remove issues DELETE and failures throw with status', async () => {
  const { calls, restore } = stubFetch(() => new Response('nope', { status: 403 }));
  try {
    await assert.rejects(client().remove('community/i/r/a.png'), /HTTP 403/);
    assert.equal(calls[0].init.method, 'DELETE');
    assert.equal(calls[0].url, 'https://acct123.r2.cloudflarestorage.com/pub-bucket/community/i/r/a.png');
  } finally { restore(); }
});

test('missing credentials are rejected at construction', () => {
  assert.throws(() => createR2({ accountId: '', accessKeyId: 'a', secretAccessKey: 'b', bucket: 'c' }), /R2/);
});
