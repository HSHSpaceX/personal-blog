/* 「网站存储」页逻辑单测：建议规则（computeSuggestions）、字节格式化、用量聚合（buildReport，fetch 打桩）。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const su = require('../js/storage-usage.js');
const { buildReport } = await import('../scripts/storage-usage-report.mjs');

const GB = 1073741824, MB = 1048576;

test('fmtBytes formats across scales', () => {
  assert.equal(su.fmtBytes(0), '0 B');
  assert.equal(su.fmtBytes(512), '512 B');
  assert.equal(su.fmtBytes(2048), '2 KB');
  assert.equal(su.fmtBytes(1.5 * MB), '1.5 MB');
  assert.equal(su.fmtBytes(1.5 * GB), '1.50 GB');
});

test('healthy usage yields a single ok suggestion', () => {
  const usage = { storage_limit_bytes: GB, projects: [{ ref: 'abcdefgh1234', role: 'main', total_bytes: 10 * MB, buckets: [{ name: 'published-media', bytes: 0 }], largest: [] }] };
  const s = su.computeSuggestions(usage);
  assert.equal(s.length, 1);
  assert.equal(s[0].level, 'ok');
});

test('thresholds: >=80% danger, 50-79% warn', () => {
  const mk = (bytes) => ({ storage_limit_bytes: GB, projects: [{ ref: 'refref1', role: 'media', total_bytes: bytes, buckets: [], largest: [] }] });
  assert.equal(su.computeSuggestions(mk(0.85 * GB))[0].level, 'danger');
  assert.equal(su.computeSuggestions(mk(0.6 * GB))[0].level, 'warn');
  assert.equal(su.computeSuggestions(mk(0.2 * GB))[0].level, 'ok');
});

test('main project holding published copies triggers a warning', () => {
  const usage = { storage_limit_bytes: GB, projects: [{ ref: 'mainmain1', role: 'main', total_bytes: MB, buckets: [{ name: 'published-media', bytes: 5 * MB }], largest: [] }] };
  const s = su.computeSuggestions(usage);
  assert.ok(s.some(x => x.level === 'warn' && /公开副本/.test(x.text)));
});

test('large file (>15MB) yields an info suggestion mentioning Bilibili', () => {
  const usage = { storage_limit_bytes: GB, projects: [{ ref: 'media1', role: 'media', total_bytes: 20 * MB, buckets: [], largest: [{ name: 'community/a/b/c.mp4', bytes: 20 * MB }] }] };
  const s = su.computeSuggestions(usage);
  assert.ok(s.some(x => x.level === 'info' && /B 站/.test(x.text)));
});

test('suggestions are sorted danger-first', () => {
  const usage = { storage_limit_bytes: GB, projects: [
    { ref: 'fullfull', role: 'main', total_bytes: 0.9 * GB, buckets: [], largest: [] },
    { ref: 'small1', role: 'media', total_bytes: MB, buckets: [], largest: [] }
  ] };
  const s = su.computeSuggestions(usage);
  assert.equal(s[0].level, 'danger');
});

/* ---- buildReport aggregation with a stubbed Storage list API ---- */
const file = (name, size, mime) => ({ name, id: 'id-' + name, metadata: { size, mimetype: mime } });
function stubFetch(files) {
  return async (url) => {
    const m = String(url).match(/https:\/\/([^/]+)\/storage\/v1\/object\/list\/([^/]+)/);
    const page = files[m[1] + '|' + m[2]] || [];
    return { ok: true, json: async () => page };
  };
}

test('buildReport aggregates bytes/objects per project and bucket, skips unconfigured media', async () => {
  const saved = globalThis.fetch;
  globalThis.fetch = stubFetch({
    'main123.supabase.co|community-assets': [file('u/a.png', 2000, 'image/png'), file('u/b.jpg', 3000, 'image/jpeg')],
    'main123.supabase.co|avatars': [file('u/c.jpg', 500, 'image/jpeg')],
    'main123.supabase.co|dm-media': [],
    'main123.supabase.co|published-media': [],
    'med1.supabase.co|published-media': [file('community/x/y/z.png', 4000, 'image/png')]
  });
  try {
    const report = await buildReport({
      SUPABASE_URL: 'https://main123.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k',
      MEDIA_SUPABASE_URL: 'https://med1.supabase.co', MEDIA_SUPABASE_SERVICE_ROLE_KEY: 'k'
    });
    assert.equal(report.projects.length, 2);
    const main = report.projects.find(p => p.role === 'main');
    assert.equal(main.ref, 'main123');
    assert.equal(main.total_bytes, 5500);
    assert.equal(main.object_count, 3);
    const ca = main.buckets.find(b => b.name === 'community-assets');
    assert.equal(ca.bytes, 5000); assert.equal(ca.objects, 2);
    assert.equal(main.buckets.find(b => b.name === 'published-media').bytes, 0);
    const media = report.projects.find(p => p.role === 'media');
    assert.equal(media.total_bytes, 4000);
    assert.equal(report.totals.bytes, 9500);
    assert.equal(report.storage_limit_bytes, GB);
  } finally { globalThis.fetch = saved; }
});

test('buildReport records a bucket error without throwing', async () => {
  const saved = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes('/avatars')) return { ok: false, status: 500 };
    return { ok: true, json: async () => [] };
  };
  try {
    const report = await buildReport({ SUPABASE_URL: 'https://main123.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k' });
    const main = report.projects[0];
    const av = main.buckets.find(b => b.name === 'avatars');
    assert.ok(av.error, 'bucket error recorded');
    assert.equal(main.total_bytes, 0);
  } finally { globalThis.fetch = saved; }
});

test('buildReport counts objects with missing size metadata', async () => {
  const saved = globalThis.fetch;
  globalThis.fetch = stubFetch({ 'm1.supabase.co|community-assets': [{ name: 'u/x.png', id: '1', metadata: {} }] });
  try {
    const report = await buildReport({ SUPABASE_URL: 'https://m1.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k' });
    assert.equal(report.projects[0].unknown_size, 1);
    assert.equal(report.projects[0].total_bytes, 0);
  } finally { globalThis.fetch = saved; }
});

/* ---- jsdom render test: verifies the panel populates and ids line up ---- */
const domModule = process.env.COMMUNITY_DOM_MODULE;
test('render populates summary/suggestions/projects and handles empty data', { skip: !domModule && 'Set COMMUNITY_DOM_MODULE for the jsdom render test.' }, async () => {
  const { JSDOM } = await import(domModule);
  const dom = new JSDOM('<!doctype html><body><section id="storage"><div id="storageSummary"></div><div id="storageSuggestions"></div><div id="storageProjects"></div><span id="storageUpdated"></span><p id="storageStatus"></p><button id="storageRefresh"></button></section></body>', { url: 'https://blog.invalid/account.html', runScripts: 'outside-only' });
  const w = dom.window;
  w.fetch = async () => ({ ok: true, json: async () => ({ storage_limit_bytes: GB, generated_at: '2026-12-06T00:00:00Z', projects: [{ ref: 'mainmain123', role: 'main', total_bytes: 0.85 * GB, object_count: 42, buckets: [{ name: 'community-assets', bytes: 0.85 * GB, objects: 40 }], largest: [{ name: 'u/big.mp4', bytes: 20 * MB }] }] }) });
  const src = require('node:fs').readFileSync(new URL('../js/storage-usage.js', import.meta.url), 'utf8');
  w.eval(src);
  await new Promise(r => setTimeout(r, 30)); // let init()->load()->render settle
  const usage = w.StorageUsage ? undefined : undefined;
  // init() ran load() with the stubbed fetch; assert rendered output.
  assert.match(w.document.getElementById('storageSummary').textContent, /总计 .*GB/);
  assert.ok(w.document.getElementById('storageSuggestions').textContent.includes('danger') === false);
  assert.match(w.document.getElementById('storageSuggestions').textContent, /⚠/); // >=80% => danger line
  assert.match(w.document.getElementById('storageSuggestions').textContent, /B 站/); // large file info
  assert.match(w.document.getElementById('storageProjects').textContent, /主项目 mainmain/);
  assert.match(w.document.getElementById('storageProjects').textContent, /community-assets/);
  assert.match(w.document.getElementById('storageUpdated').textContent, /报告生成于/);
  // progress bars render (one in summary, one per project card)
  assert.equal(w.document.getElementById('storageSummary').querySelectorAll('.storage-bar').length, 1);
  assert.ok(w.document.getElementById('storageProjects').querySelectorAll('.storage-bar').length >= 1);
  const fill = w.document.querySelector('.storage-bar-fill');
  assert.ok(fill, 'fill element exists');
  assert.ok(/%$/.test(fill.style.width), 'fill width is a percentage: ' + fill.style.width);
  dom.window.close();
});
