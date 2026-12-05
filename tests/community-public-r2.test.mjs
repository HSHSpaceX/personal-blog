/* 公开快照校验：资源 URL 同时接受 Supabase published-media 旧形态与 R2 新形态；
 * 带查询串/错扩展名/错路径的 URL 一律拒绝。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const publicData = require('../js/community-public.js');

const ITEM = '10000001-0000-4000-8000-000000000001';
const REV = '20000001-0000-4000-8000-000000000001';
const ASSET = '30000001-0000-4000-8000-000000000001';

function item(url) {
  return {
    id: ITEM, revision_id: REV, content_type: 'article', slug: 'r2-url-test', title: '标题',
    body: { text: '正文', asset_ids: [ASSET] },
    published_at: '2026-12-05T00:00:00Z',
    author: { username: 'tester', display_name: '', avatar_url: '' },
    assets: [{ id: ASSET, mime_type: 'image/png', name: 'a.png', url }]
  };
}
const accepts = (url) => publicData.validate({ version: 1, items: [item(url)] });

test('legacy Supabase published-media URLs still validate', () => {
  accepts('https://hscqeswnscnvkdthhlfp.supabase.co/storage/v1/object/public/published-media/community/' + ITEM + '/' + REV + '/' + ASSET + '.png');
});

test('R2 public URLs validate on r2.dev and custom domains', () => {
  accepts('https://pub-abc123.r2.dev/community/' + ITEM + '/' + REV + '/' + ASSET + '.png');
  accepts('https://img.example.com/community/' + ITEM + '/' + REV + '/' + ASSET + '.png');
});

test('Cloudinary upload URLs validate (image/video/raw, optional version segment)', () => {
  accepts('https://res.cloudinary.com/demo-cloud/image/upload/community/' + ITEM + '/' + REV + '/' + ASSET + '.png');
  accepts('https://res.cloudinary.com/demo-cloud/image/upload/v1234567890/community/' + ITEM + '/' + REV + '/' + ASSET + '.png');
  const videoItem = item('https://res.cloudinary.com/demo-cloud/video/upload/community/' + ITEM + '/' + REV + '/' + ASSET + '.mp4');
  videoItem.assets[0].mime_type = 'video/mp4';
  videoItem.body = { text: '正文', asset_ids: [ASSET] };
  assert.doesNotThrow(() => publicData.validate({ version: 1, items: [videoItem] }));
  const pdfItem = item('https://res.cloudinary.com/demo-cloud/raw/upload/community/' + ITEM + '/' + REV + '/' + ASSET + '.pdf');
  pdfItem.assets[0].mime_type = 'application/pdf';
  assert.doesNotThrow(() => publicData.validate({ version: 1, items: [pdfItem] }));
});

test('Cloudinary URLs with query strings are rejected', () => {
  for (const bad of [
    'https://res.cloudinary.com/demo-cloud/image/upload/community/' + ITEM + '/' + REV + '/' + ASSET + '.png?_a=ABC',
    'https://res.cloudinary.com/demo-cloud/image/upload/f_auto,q_auto/community/' + ITEM + '/' + REV + '/' + ASSET + '.png'
  ]) assert.throws(() => accepts(bad), /INVALID_SNAPSHOT/, bad);
});

test('signed, foreign-path and wrong-extension URLs are rejected', () => {
  for (const bad of [
    'https://pub-abc123.r2.dev/community/' + ITEM + '/' + REV + '/' + ASSET + '.png?token=secret',
    'https://pub-abc123.r2.dev/storage/v1/object/public/published-media/community/' + ITEM + '/' + REV + '/' + ASSET + '.png?x=1',
    'https://pub-abc123.r2.dev/community/' + ITEM + '/' + REV + '/' + ASSET + '.jpg',
    'https://pub-abc123.r2.dev/other/' + ITEM + '/' + REV + '/' + ASSET + '.png',
    'http://pub-abc123.r2.dev/community/' + ITEM + '/' + REV + '/' + ASSET + '.png'
  ]) assert.throws(() => accepts(bad), /INVALID_SNAPSHOT/, bad);
});
