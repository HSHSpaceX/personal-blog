/* 上传前图片压缩的单元回归：规则、优雅降级、以及桩 canvas 下的真实压缩路径。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ic = require('../js/image-compress.js');

const bigJpeg = () => new File([new Uint8Array(200 * 1024)], '照片 (1).JPG', { type: 'image/jpeg' });
const bigPng = () => new File([new Uint8Array(200 * 1024)], 'screen.PNG', { type: 'image/png' });
const smallJpeg = () => new File([new Uint8Array(5 * 1024)], 'small.jpg', { type: 'image/jpeg' });

test('shouldCompress only targets large JPEG/PNG', () => {
  assert.equal(ic.shouldCompress(bigJpeg()), true);
  assert.equal(ic.shouldCompress(bigPng()), true);
  assert.equal(ic.shouldCompress(smallJpeg()), false);
  assert.equal(ic.shouldCompress(new File([new Uint8Array(200 * 1024)], 'a.webp', { type: 'image/webp' })), false);
  assert.equal(ic.shouldCompress(new File([new Uint8Array(200 * 1024)], 'a.mp4', { type: 'video/mp4' })), false);
  assert.equal(ic.shouldCompress(null), false);
});

test('compress passes through when no canvas support exists (node/jsdom)', async () => {
  const file = bigJpeg();
  assert.equal(await ic.compress(file), file, 'returns the very same file when decoding is impossible');
  const small = smallJpeg();
  assert.equal(await ic.compress(small), small, 'small files pass through untouched');
});

test('compress produces a smaller WebP file when the browser can encode', async () => {
  const savedBitmap = globalThis.createImageBitmap, savedDocument = globalThis.document;
  try {
    globalThis.createImageBitmap = async () => ({ width: 4000, height: 3000, close() {} });
    globalThis.document = { createElement: () => ({
      width: 0, height: 0,
      getContext: () => ({ drawImage() {} }),
      toBlob: (cb) => cb(new Blob([new Uint8Array(30 * 1024)], { type: 'image/webp' }))
    }) };
    const out = await ic.compress(bigJpeg());
    assert.equal(out.type, 'image/webp');
    assert.equal(out.name, '照片 (1).webp');
    assert.ok(out.size < 200 * 1024);
  } finally {
    globalThis.createImageBitmap = savedBitmap;
    globalThis.document = savedDocument;
  }
});

test('compress keeps the original when the encoded result is larger', async () => {
  const savedBitmap = globalThis.createImageBitmap, savedDocument = globalThis.document;
  try {
    globalThis.createImageBitmap = async () => ({ width: 100, height: 100, close() {} });
    globalThis.document = { createElement: () => ({
      width: 0, height: 0,
      getContext: () => ({ drawImage() {} }),
      toBlob: (cb) => cb(new Blob([new Uint8Array(500 * 1024)], { type: 'image/webp' }))
    }) };
    const file = bigPng();
    assert.equal(await ic.compress(file), file, 'a bigger result never replaces the source');
  } finally {
    globalThis.createImageBitmap = savedBitmap;
    globalThis.document = savedDocument;
  }
});

test('scales the longest side down to MAX_SIDE (balanced profile)', async () => {
  const savedBitmap = globalThis.createImageBitmap, savedDocument = globalThis.document;
  let canvas = null;
  try {
    globalThis.createImageBitmap = async () => ({ width: 4000, height: 3000, close() {} });
    globalThis.document = { createElement: () => {
      canvas = { width: 0, height: 0, getContext: () => ({ drawImage() {} }), toBlob: (cb) => cb(new Blob([new Uint8Array(30 * 1024)], { type: 'image/webp' })) };
      return canvas;
    } };
    await ic.compress(bigJpeg());
    assert.ok(canvas.width <= ic.MAX_SIDE && canvas.height <= ic.MAX_SIDE, 'both sides stay within MAX_SIDE');
    assert.equal(Math.max(canvas.width, canvas.height), ic.MAX_SIDE, 'longest side is scaled exactly to MAX_SIDE');
  } finally {
    globalThis.createImageBitmap = savedBitmap;
    globalThis.document = savedDocument;
  }
});

/* iOS/WebKit 回归：canvas.toBlob 请求 WebP 时静默返回巨大的 PNG。必须拒绝该伪结果并回退 JPEG，
 * 否则压缩在 iPhone 上完全失效（这正是"上传后大小不变"的根因）。 */
test('falls back to JPEG when WebP encoding is unavailable (iOS Safari returns PNG)', async () => {
  const savedBitmap = globalThis.createImageBitmap, savedDocument = globalThis.document;
  try {
    globalThis.createImageBitmap = async () => ({ width: 2000, height: 1500, close() {} });
    globalThis.document = { createElement: () => ({
      width: 0, height: 0,
      getContext: () => ({ drawImage() {} }),
      toBlob: (cb, type) => {
        if (type === 'image/webp') cb(new Blob([new Uint8Array(900 * 1024)], { type: 'image/png' }));
        else cb(new Blob([new Uint8Array(60 * 1024)], { type: 'image/jpeg' }));
      }
    }) };
    const out = await ic.compress(bigJpeg());
    assert.equal(out.type, 'image/jpeg', 'must reject the PNG-as-WebP and fall back to JPEG');
    assert.equal(out.name, '照片 (1).jpg');
    assert.ok(out.size < 200 * 1024, 'smaller than the source');
  } finally {
    globalThis.createImageBitmap = savedBitmap;
    globalThis.document = savedDocument;
  }
});

test('opaque PNG falls back to JPEG when WebP unavailable', async () => {
  const savedBitmap = globalThis.createImageBitmap, savedDocument = globalThis.document;
  try {
    globalThis.createImageBitmap = async () => ({ width: 1200, height: 900, close() {} });
    globalThis.document = { createElement: () => ({
      width: 0, height: 0,
      getContext: () => ({ drawImage() {}, getImageData: () => ({ data: new Uint8Array(16).fill(255) }) }),
      toBlob: (cb, type) => {
        if (type === 'image/webp') cb(new Blob([new Uint8Array(900 * 1024)], { type: 'image/png' }));
        else cb(new Blob([new Uint8Array(60 * 1024)], { type: 'image/jpeg' }));
      }
    }) };
    const out = await ic.compress(bigPng());
    assert.equal(out.type, 'image/jpeg', 'opaque PNG may safely become JPEG');
  } finally {
    globalThis.createImageBitmap = savedBitmap;
    globalThis.document = savedDocument;
  }
});

test('transparent PNG is left untouched (no alpha-destroying JPEG fallback)', async () => {
  const savedBitmap = globalThis.createImageBitmap, savedDocument = globalThis.document;
  try {
    globalThis.createImageBitmap = async () => ({ width: 1200, height: 900, close() {} });
    globalThis.document = { createElement: () => ({
      width: 0, height: 0,
      getContext: () => ({ drawImage() {}, getImageData: () => { const d = new Uint8Array(16).fill(255); d[3] = 100; return { data: d }; } }),
      toBlob: (cb, type) => {
        if (type === 'image/webp') cb(new Blob([new Uint8Array(900 * 1024)], { type: 'image/png' }));
        else cb(new Blob([new Uint8Array(60 * 1024)], { type: 'image/jpeg' }));
      }
    }) };
    const file = bigPng();
    assert.equal(await ic.compress(file), file, 'transparent PNG must not be converted to JPEG');
  } finally {
    globalThis.createImageBitmap = savedBitmap;
    globalThis.document = savedDocument;
  }
});
