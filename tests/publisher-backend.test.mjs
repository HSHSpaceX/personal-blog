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
