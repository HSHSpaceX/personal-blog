const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const read = (file) => readFileSync(path.join(root, file), 'utf8');

function levels() {
  const context = { window: {}, URL, AbortSignal, Promise, Number, Math, Error, String, Object, Array };
  context.window.window = context.window;
  vm.runInNewContext(read('js/levels.js'), context);
  return context.window.SiteLevels;
}

function element() {
  return {
    innerHTML: '', hidden: false, disabled: false, style: {}, children: [], attributes: {}, handlers: {},
    closest: () => ({ style: {} }), appendChild(node) { this.children.push(node); return node; },
    replaceChildren(...nodes) { this.children = nodes; },
    setAttribute(name, value) { this.attributes[name] = value; },
    addEventListener(name, fn) { this.handlers[name] = fn; }
  };
}

function siteHarness(posts, { withLevels = true } = {}) {
  const ids = Object.fromEntries(['featuredRail', 'featuredSection', 'railPrev', 'railNext', 'postGrid', 'postPagination'].map((id) => [id, element()]));
  const nav = element();
  ids.featuredRail.parentElement = { querySelector: () => nav };
  const location = { search: '' };
  const context = { window: { BLOG_POSTS: posts, BlogUrls: { postUrl: (slug) => 'posts/' + encodeURIComponent(slug) + '.html' }, location }, location, document: { getElementById: (id) => ids[id] || null, createElement: element }, URLSearchParams };
  if (withLevels) vm.runInNewContext(read('js/levels.js'), context);
  const source = read('js/site.js');
  const start = source.lastIndexOf('  if (window.BLOG_POSTS) {');
  assert.ok(start > 0);
  vm.runInNewContext(source.slice(0, start) + '  window.ui = {home:renderHome};  window.testComment = renderComment;\n})();', context);
  return { ids, ui: context.window.ui, testComment: context.window.testComment };
}

test('精选站标：只有 featured === true 才出现，普通文章没有站标', () => {
  const L = levels();
  assert.equal(L.isFeatured({ featured: true }), true);
  for (const post of [{}, { featured: false }, { featured: 'true' }, { featured: 1 }, { treasure: true }, { tier: 'featured' }]) {
    assert.equal(L.isFeatured(post), false, JSON.stringify(post));
  }
});

test('站标 HTML 保持单层结构，带固定可访问名称', () => {
  const L = levels();
  const html = L.sealHTML();
  assert.match(html, /class="tier-seal"/);
  assert.match(html, /role="img"/);
  assert.match(html, /aria-label="拾光手记精选文章"/);
  assert.match(html, /tier-seal-mark/);
  assert.match(html, /tier-seal-label">精选</);
  assert.equal(html.includes('典藏'), false);
});

test('等级按质量与数量判定：V0–V7 逐级递增，精选是硬门槛', () => {
  const L = levels();
  assert.equal(L.LEVELS.length, 8);
  assert.equal(L.LEVELS.map((row) => row.level).join(','), '0,1,2,3,4,5,6,7');
  for (const key of ['article', 'featured', 'album', 'moment', 'comment', 'follower']) {
    const values = L.LEVELS.map((row) => row.need[key]).filter((v) => v !== undefined);
    for (let i = 1; i < values.length; i++) assert.ok(values[i] >= values[i - 1], key);
  }
  assert.equal(L.levelOf({ article: 1, moment: 1 }).level, 1);
  assert.equal(L.levelOf({ article: 1, moment: 5 }).level, 1);
  assert.equal(L.levelOf({ article: 2, moment: 5, album: 1 }).level, 2);
  // 没有精选文章，数量再多也停在 V2。
  assert.equal(L.levelOf({ article: 25, moment: 60, album: 6, comment: 80, follower: 50 }).level, 2);
  assert.equal(L.levelOf({ article: 25, moment: 60, album: 6, comment: 80, follower: 50, featured: 8 }).level, 7);
  assert.ok(L.LEVELS[7].need.article >= 25);
  assert.ok(L.LEVELS[7].need.featured >= 8);
});

test('等级卡结构：等级、分子分母、进度条与下一级要求一致', () => {
  const L = levels();
  const info = L.levelOf({ article: 4, moment: 8, album: 1, featured: 0, comment: 5, follower: 2, source: 'server' });
  assert.equal(info.level, 2);
  assert.equal(info.nextLevel, 3);
  assert.equal(info.totalRequired, 5);
  assert.equal(info.metRequired, 4);
  const card = L.profileCardHTML(info);
  assert.match(card, /class="level-card" data-level="2" data-source="server"/);
  assert.match(card, /class="level-eyebrow">拾光等级</);
  assert.match(card, /class="level-number">V2</);
  assert.match(card, /role="progressbar"/);
  assert.match(card, /aria-valuemin="0" aria-valuemax="5" aria-valuenow="4"/);
  assert.match(card, /style="width:80%"/);
  assert.match(card, /class="level-hint">距 V3 还差 1 项</);
  assert.match(card, /class="level-req-label">文章</);
  assert.match(card, /<b>4<\/b>\/4/);
  assert.equal(card.includes('典藏'), false);
  assert.equal(card.includes('MEMBER LEVEL'), false);
});

test('满级状态：不再显示分母，提示已满级', () => {
  const L = levels();
  const info = L.levelOf({ article: 25, moment: 60, album: 6, comment: 80, follower: 50, featured: 8 });
  assert.equal(info.level, 7);
  assert.equal(info.max, true);
  const card = L.profileCardHTML(info);
  assert.match(card, /data-max="true"/);
  assert.match(card, /class="level-hint">已是最高等级</);
  assert.match(card, /style="width:100%"/);
});

test('等级卡只描述公开数据，部分数据缺失时会提示补全', () => {
  const L = levels();
  const info = L.levelOf({ article: 0, moment: 0, album: 0, comment: 0, follower: 0, partial: true, source: 'server' });
  const card = L.profileCardHTML(info);
  assert.match(card, /data-source="server"/);
  assert.match(card, /部分公开数据暂时无法读取/);
  assert.doesNotMatch(card, /私信正文|dm_|service_role/);
  assert.equal(info.level, 0);
  assert.match(card, /width:0%/);
});

test('批量等级：V4 候选补查粉丝数后能正确显示 V5', async () => {
  const id = '778ac0a8-0693-4eb1-8b6e-81f1b96f697d';
  const content = [];
  for (let i = 0; i < 12; i++) content.push({ author_id: id, content_type: 'article', featured: i < 4 });
  for (let i = 0; i < 3; i++) content.push({ author_id: id, content_type: 'album', featured: false });
  for (let i = 0; i < 25; i++) content.push({ author_id: id, content_type: 'moment', featured: false });
  const comments = Array.from({ length: 30 }, () => ({ user_id: id }));
  const calls = [];
  const fake = async (url) => {
    const target = String(url);
    calls.push(target);
    if (target.includes('/rpc/follower_count')) return { ok: true, json: async () => 12 };
    if (target.includes('/rest/v1/content_items')) return { ok: true, json: async () => content };
    if (target.includes('/rest/v1/comments')) return { ok: true, json: async () => comments };
    return { ok: true, json: async () => [] };
  };
  const context = { window: {}, URL, AbortSignal, Promise, Number, Math, Error, String, Object, Array };
  context.window.window = context.window;
  context.window.fetch = fake;
  context.window.BlogConfig = { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'test-key' };
  vm.runInNewContext(read('js/levels.js'), context);
  const map = await context.window.SiteLevels.fetchMany([id]);
  assert.equal(map[id].level, 5);
  assert.equal(calls.filter((url) => url.includes('/rpc/follower_count')).length, 1);
});

test('评论等级标识：有等级才渲染，带可读名称', () => {
  const L = levels();
  const chip = L.chipHTML(L.levelOf({ article: 4, moment: 8, album: 1, featured: 0, comment: 5, follower: 2 }));
  assert.match(chip, /class="level-chip" data-level="2"/);
  assert.match(chip, />V2</);
  assert.match(chip, /aria-label="拾光等级 V2 · 距 V3 还差 1 项"/);
  assert.equal(L.chipHTML(null), '');
  assert.equal(L.chipHTML({}), '');
});

test('个人主页徽章只显示等级，不渲染进度、要求或说明', () => {
  const L = levels();
  const info = L.levelOf({ article: 4, moment: 8, album: 1, featured: 0, comment: 5, source: 'server' });
  const badge = L.profileBadgeHTML(info);
  assert.match(badge, /class="level-card is-badge"/);
  assert.match(badge, /data-level="2"/);
  assert.match(badge, /aria-label="拾光等级 V2"/);
  assert.match(badge, /class="level-badge-label">V2</);
  assert.doesNotMatch(badge, /level-reqs|level-bar|level-hint|level-ladder|level-note|level-eyebrow|level-req-label/);
});

test('评论卡片占位：有 profileId 才挂占位，旧评论与匿名不挂', () => {
  const h = siteHarness([]);
  const withId = h.testComment({ id: 'c1', nick: '路人甲', username: 'passer', profileId: '778ac0a8-0693-4eb1-8b6e-81f1b96f697d', time: '2026-11-20', content: 'hi', status: 'approved' });
  assert.match(withId, /<span class="comment-level" data-level-user="778ac0a8-0693-4eb1-8b6e-81f1b96f697d"><\/span>/);
  const legacy = h.testComment({ id: 'c2', nick: 'HSH(站长)', time: '2026-09-27', content: 'Test', status: 'approved', legacy: true });
  assert.equal(legacy.includes('comment-level'), false);
});

test('公开计数只请求已发布/已审核数据，并且不发送任何凭证', async () => {
  const calls = [];
  const fake = async (url, options) => {
    calls.push({ url: String(url), options });
    return { ok: true, headers: { get: () => '0-0/0' }, json: async () => [] };
  };
  const context = { window: {}, URL, AbortSignal, Promise, Number, Math, Error, String, Object, Array };
  context.window.window = context.window;
  context.window.fetch = fake;
  context.window.BlogConfig = { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'test-key' };
  vm.runInNewContext(read('js/levels.js'), context);
  await context.window.SiteLevels.fetchStats('778ac0a8-0693-4eb1-8b6e-81f1b96f697d');
  assert.ok(calls.length >= 4);
  for (const call of calls) {
    // 内容表只统计已发布版本；评论表只统计已审核（公开）评论。
    if (/\/rest\/v1\/comments/.test(call.url)) {
      assert.match(call.url, /status=eq\.approved/);
    } else {
      assert.match(call.url, /published_revision_id=not\.is\.null/);
    }
    assert.doesNotMatch(call.url, /service_role/);
    assert.equal(call.options.credentials, 'omit');
    assert.equal(call.options.headers.Authorization, undefined);
  }
});
