import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const schema = require('../js/community-schema.js');
const s = schema.sanitizeAssetName;
// Mirror of the publisher's original_name contract (scripts/sync-community-public.mjs validateMedia).
const publisherOk = (name, suffix) => name.length <= 255 && !/[\\/\x00-\x1f]/.test(name) && new RegExp('^[^.]+\\.' + (suffix === 'jpg' ? 'jpe?g' : suffix) + '$', 'i').test(name);

test('sanitizeAssetName repairs names the publisher contract rejects', () => {
  // The moya case: multi-dot base from a Bilibili export.
  assert.equal(s('Screenshot_20251122_210356_tv.danmaku.bili_edit_1583692739221544.jpg', 'image/jpeg'), 'Screenshot_20251122_210356_tv_danmaku_bili_edit_1583692739221544.jpg');
  // Path separators and control characters are repaired, not just dots.
  assert.equal(s('a/b\\c.png', 'image/png'), 'a_b_c.png');
  assert.equal(s('x\u0000y\nz.jpg', 'image/jpeg'), 'xyz.jpg');
  // Missing extension is derived from the known mime; unknown mime leaves the name extension-less.
  assert.equal(s('noext', 'image/png'), 'noext.png');
  assert.equal(s('noext', 'application/x-unknown'), 'noext');
  // User casing and unicode text are preserved.
  assert.equal(s('Photo.JPG', 'image/jpeg'), 'Photo.JPG');
  assert.equal(s('正常名-photo 01.png', 'image/png'), '正常名-photo 01.png');
  // Dotfiles and empty names get a safe base.
  assert.equal(s('.hidden.png', 'image/png'), '_hidden.png');
  assert.equal(s('', 'image/jpeg'), '资源.jpg');
  assert.equal(s(null, 'image/jpeg'), '资源.jpg');
  // Oversized names are truncated while keeping the extension within 255 chars.
  const long = s('a'.repeat(300) + '.png', 'image/png');
  assert.equal(long.length, 255);
  assert.ok(long.endsWith('.png'));
});

test('sanitizeAssetName results satisfy the publisher contract and are idempotent', () => {
  const cases = [
    ['Screenshot_20251122_210356_tv.danmaku.bili_edit_1583692739221544.jpg', 'image/jpeg'],
    ['a/b\\c.png', 'image/png'],
    ['x\u0000y\nz.jpg', 'image/jpeg'],
    ['noext', 'image/png'],
    ['Photo.JPG', 'image/jpeg'],
    ['普通.名字.第二层.webp', 'image/webp'],
    ['clip.mp4', 'video/mp4'],
    ['notes.txt', 'text/plain']
  ];
  for (const [name, mime] of cases) {
    const once = s(name, mime);
    assert.ok(publisherOk(once, schema.mime[mime]), `publisher contract for ${JSON.stringify(name)} -> ${JSON.stringify(once)}`);
    assert.equal(s(once, mime), once, `idempotent for ${JSON.stringify(once)}`);
  }
});
