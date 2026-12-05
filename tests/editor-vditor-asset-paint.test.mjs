/* 回归：重新打开草稿时，已保存的资源块必须重新画回可见图片，
 * 而不是停留在 [[asset:id]] 占位文本（"第二次修改图片不显示"的根因）。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const domModule = process.env.COMMUNITY_DOM_MODULE;
const options = { skip: !domModule && 'Set COMMUNITY_DOM_MODULE to run editor asset paint tests.' };
const ASSET = '30000001-0000-4000-8000-000000000001';

async function loadEditor() {
  const imported = await import(domModule);
  const JSDOM = imported.JSDOM || imported.default.JSDOM;
  const dom = new JSDOM('<!doctype html><html><body><div id="host"></div><div id="tb"></div></body></html>',
    { url: 'https://blog.invalid/account.html', runScripts: 'outside-only' });
  const w = dom.window;

  class FakeVditor {
    constructor(el, opts) {
      this.opts = opts; this.value = opts.value || '';
      w.__instances = w.__instances || []; w.__instances.push(this);
      if (opts.after) opts.after();
    }
    getValue() { return this.value; }
    setValue(v) { this.value = String(v || ''); if (this.opts.input) this.opts.input(this.value); }
    insertValue(v) { this.value += String(v || ''); if (this.opts.input) this.opts.input(this.value); }
    getHTML() { return '<p>' + this.value + '</p>'; }
    setTheme() {}
  }
  w.__editorEngine = 'vditor';
  w.EditorEngine = { use: () => true, CDN: 'vendor/vditor', load: () => Promise.resolve(FakeVditor) };
  /* 转换器桩：只需 getDocument 返回空文档即可驱动 readDocument 的块提取。 */
  w.ContentEditor = { create: () => ({ getDocument: () => ({ version: 1, blocks: [] }), setBody() {}, clear() {} }) };
  w.CommunitySchema = { renderDocument: () => '', documentText: () => '' };
  w.CommunityData = {
    signedAsset(id) {
      w.__signCalls = w.__signCalls || []; w.__signCalls.push(id);
      return Promise.resolve({ asset: { original_name: '照片 (1).png' }, url: 'https://sign.invalid/' + id + '?token=a b"c', expiresAt: Date.now() + 60000 });
    }
  };
  w.eval(await readFile(new URL('../js/editor-vditor.js', import.meta.url), 'utf8'));
  const api = w.ContentEditor.createVditor({ editor: w.document.getElementById('host'), toolbar: w.document.getElementById('tb'), maxLength: 100000 });
  for (let i = 0; i < 30 && !w.__instances; i++) await new Promise(r => setTimeout(r, 5));
  return { w, dom, api, fake: w.__instances[0] };
}
const settle = () => new Promise(r => setTimeout(r, 30));

test('setBody re-paints saved asset blocks as visible images instead of leaving tokens', options, async () => {
  const { w, dom, api, fake } = await loadEditor();
  try {
    api.setBody({ document: { version: 1, blocks: [
      { type: 'paragraph', runs: [{ text: '看图' }] },
      { type: 'asset', asset_id: ASSET },
      { type: 'paragraph', runs: [{ text: '完' }] }
    ] } });
    await settle();
    /* 名称中的括号被清洗（防止破坏 markdown 语法），URL 中空格/引号被转义。 */
    assert.match(fake.value, /!\[照片\s+1\s+\.png\]\(https:\/\/sign\.invalid\/[^)\s]*token=a%20b%22c "asset:/, 'asset block re-rendered as image markdown');
    assert.ok(!fake.value.includes('[[asset:' + ASSET + ']]'), 'token replaced by the image');
    assert.deepEqual(w.__signCalls, [ASSET], 'exactly one signature per asset');
  } finally { dom.window.close(); }
});

test('painting fails soft: a rejected signature keeps the token so saving still works', options, async () => {
  const { w, dom, api, fake } = await loadEditor();
  try {
    w.CommunityData.signedAsset = () => Promise.reject(Error('sign failed'));
    api.setBody({ document: { version: 1, blocks: [{ type: 'asset', asset_id: ASSET }] } });
    await settle();
    assert.equal(fake.value, '[[asset:' + ASSET + ']]', 'token retained on signature failure');
  } finally { dom.window.close(); }
});

test('removeAsset strips both token and painted-image forms', options, async () => {
  const { w, dom, api, fake } = await loadEditor();
  try {
    api.setBody({ document: { version: 1, blocks: [{ type: 'asset', asset_id: ASSET }] } });
    await settle();
    assert.ok(fake.value.includes('asset:' + ASSET));
    api.removeAsset(ASSET);
    assert.ok(!fake.value.includes(ASSET), 'painted image line removed');
  } finally { dom.window.close(); }
});
