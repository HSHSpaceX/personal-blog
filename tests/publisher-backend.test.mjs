/* 公开副本后端选择的离线测试：优先级（媒体项目 > Cloudinary > R2 > 主 Supabase）与配置错误回退。
   selectPublicBackend 只接线不发网络请求，可完全离线验证。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectPublicBackend } from '../scripts/sync-community-public.mjs';

const sentinel = () => {
  const a = { publicURL: () => 'sentinel-main', uploadPublic: () => 'u', listPublic: () => 'l', removePublic: () => 'r' };
  return a;
};
const KEY = 'community/10000001-0000-4000-8000-000000000001/20000001-0000-4000-8000-000000000001/30000001-0000-4000-8000-000000000001.png';

test('no backend configured keeps the main Supabase adapter untouched', () => {
  const a = sentinel();
  assert.equal(selectPublicBackend(a, {}), 'Supabase published-media');
  assert.equal(a.publicURL('x'), 'sentinel-main');
});

test('media Supabase project wins and repoints the four storage methods', () => {
  const a = sentinel();
  const label = selectPublicBackend(a, { MEDIA_SUPABASE_URL: 'https://mediaproj.supabase.co', MEDIA_SUPABASE_SERVICE_ROLE_KEY: 'k' });
  assert.equal(label, 'Supabase media project mediaproj.supabase.co');
  assert.equal(a.publicURL(KEY), 'https://mediaproj.supabase.co/storage/v1/object/public/published-media/' + KEY);
  assert.notEqual(a.uploadPublic, sentinel().uploadPublic);
});

test('media wins over Cloudinary and R2 when several are configured', () => {
  const a = sentinel();
  const label = selectPublicBackend(a, {
    MEDIA_SUPABASE_URL: 'https://mediaproj.supabase.co', MEDIA_SUPABASE_SERVICE_ROLE_KEY: 'k',
    CLOUDINARY_CLOUD_NAME: 'c', CLOUDINARY_API_KEY: 'k', CLOUDINARY_API_SECRET: 's', CLOUDINARY_UPLOAD_PRESET: 'p',
    R2_ACCOUNT_ID: 'a', R2_ACCESS_KEY_ID: 'k', R2_SECRET_ACCESS_KEY: 's', R2_BUCKET: 'b', R2_PUBLIC_BASE_URL: 'https://pub.test'
  });
  assert.equal(label, 'Supabase media project mediaproj.supabase.co');
});

test('media with only one of the two vars is ignored (falls through)', () => {
  const a = sentinel();
  assert.equal(selectPublicBackend(a, { MEDIA_SUPABASE_URL: 'https://mediaproj.supabase.co' }), 'Supabase published-media');
  assert.equal(a.publicURL('x'), 'sentinel-main');
});

test('malformed media URL falls through to the next backend', () => {
  const a = sentinel();
  const label = selectPublicBackend(a, {
    MEDIA_SUPABASE_URL: 'http://insecure.example', MEDIA_SUPABASE_SERVICE_ROLE_KEY: 'k',
    CLOUDINARY_CLOUD_NAME: 'c', CLOUDINARY_API_KEY: 'k', CLOUDINARY_API_SECRET: 's', CLOUDINARY_UPLOAD_PRESET: 'p'
  });
  assert.equal(label, 'Cloudinary c');
});

test('Cloudinary wiring (dormant backend) still works when media is absent', () => {
  const a = sentinel();
  const label = selectPublicBackend(a, { CLOUDINARY_CLOUD_NAME: 'demo', CLOUDINARY_API_KEY: 'k', CLOUDINARY_API_SECRET: 's', CLOUDINARY_UPLOAD_PRESET: 'p' });
  assert.equal(label, 'Cloudinary demo');
  assert.match(a.publicURL(KEY), /^https:\/\/res\.cloudinary\.com\/demo\/image\/upload\//);
});

test('R2 wiring with validated public base', () => {
  const a = sentinel();
  const label = selectPublicBackend(a, { R2_ACCOUNT_ID: 'acct', R2_ACCESS_KEY_ID: 'k', R2_SECRET_ACCESS_KEY: 's', R2_BUCKET: 'b', R2_PUBLIC_BASE_URL: 'https://pub.example.com/' });
  assert.equal(label, 'R2 https://pub.example.com');
  assert.equal(a.publicURL(KEY), 'https://pub.example.com/' + KEY);
});

test('R2 with an invalid public base falls back to main Supabase', () => {
  const a = sentinel();
  assert.equal(selectPublicBackend(a, { R2_ACCOUNT_ID: 'acct', R2_ACCESS_KEY_ID: 'k', R2_SECRET_ACCESS_KEY: 's', R2_BUCKET: 'b', R2_PUBLIC_BASE_URL: 'ftp://nope' }), 'Supabase published-media');
  assert.equal(a.publicURL('x'), 'sentinel-main');
});

/* ---- multi-project media pool ---- */
const keyFor = (n) => 'community/10000001-0000-4000-8000-000000000001/20000001-0000-4000-8000-000000000001/30000001-0000-4000-8000-' + n.toString(16).padStart(12, '0') + '.png';
const hostOf = (a, key) => new URL(a.publicURL(key)).host;
const POOL = {
  MEDIA_SUPABASE_URL: 'https://m1.supabase.co', MEDIA_SUPABASE_SERVICE_ROLE_KEY: 'k1',
  MEDIA_SUPABASE_URL_2: 'https://m2.supabase.co', MEDIA_SUPABASE_SERVICE_ROLE_KEY_2: 'k2',
  MEDIA_SUPABASE_URL_3: 'https://m3.supabase.co', MEDIA_SUPABASE_SERVICE_ROLE_KEY_3: 'k3'
};

test('three media projects form a pool with a descriptive label', () => {
  const a = sentinel();
  assert.equal(selectPublicBackend(a, POOL), 'Supabase media pool x3 (m1.supabase.co, m2.supabase.co, m3.supabase.co)');
});

test('asset assignment is deterministic and stays within configured hosts', () => {
  const a = sentinel();
  selectPublicBackend(a, POOL);
  const hosts = new Set(['m1.supabase.co', 'm2.supabase.co', 'm3.supabase.co']);
  for (let i = 0; i < 200; i++) {
    const key = keyFor(i);
    const host = hostOf(a, key);
    assert.ok(hosts.has(host), 'host in pool: ' + host);
    assert.equal(hostOf(a, key), host, 'deterministic for ' + key);
  }
});

test('the pool actually spreads assets across more than one project', () => {
  const a = sentinel();
  selectPublicBackend(a, POOL);
  const seen = new Set();
  for (let i = 0; i < 60; i++) seen.add(hostOf(a, keyFor(i * 7 + 1)));
  assert.ok(seen.size >= 2, 'expected spread across >=2 hosts, got ' + [...seen].join(','));
});

test('pool wires keepAlive/listPublic/removePublic and validates cleanup keys', () => {
  const a = sentinel();
  selectPublicBackend(a, POOL);
  assert.equal(typeof a.keepAlive, 'function');
  assert.equal(typeof a.listPublic, 'function');
  assert.equal(typeof a.removePublic, 'function');
  assert.throws(() => a.removePublic('not-a-valid-key'), /STORAGE_FAILED/);
});

test('an incomplete media slot is skipped while complete ones still pool', () => {
  const a = sentinel();
  const label = selectPublicBackend(a, {
    MEDIA_SUPABASE_URL: 'https://m1.supabase.co', MEDIA_SUPABASE_SERVICE_ROLE_KEY: 'k1',
    MEDIA_SUPABASE_URL_2: 'https://m2.supabase.co' /* key missing -> skipped */
  });
  assert.equal(label, 'Supabase media project m1.supabase.co');
});
