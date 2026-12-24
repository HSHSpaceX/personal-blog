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
  const start = source.lastIndexOf('  if (window.BlogStaticReady) {');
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

test('等级按「任意 N 项」判定：V0–V7 逐级递增，数量门槛跨度大', () => {
  const L = levels();
  assert.equal(L.LEVELS.length, 8);
  assert.equal(L.LEVELS.map((row) => row.level).join(','), '0,1,2,3,4,5,6,7');
  // 动态与粉丝不参与等级判定，等级门槛里不应再出现这两项。
  for (const key of ['moment', 'follower']) {
    for (const row of L.LEVELS) assert.equal(row.need[key], undefined, key);
  }
  // 四类可选项逐级递增。
  for (const key of ['article', 'featured', 'album', 'comment']) {
    const values = L.LEVELS.map((row) => row.need[key]).filter((v) => v !== undefined);
    for (let i = 1; i < values.length; i++) assert.ok(values[i] >= values[i - 1], key);
  }
  // N（任意几项）：V1/V2/V4=1，V3/V5/V6=2，V7=3。
  assert.equal(L.LEVELS[1].need.count, 1);
  assert.equal(L.LEVELS[2].need.count, 1);
  assert.equal(L.LEVELS[3].need.count, 2);
  assert.equal(L.LEVELS[4].need.count, 1);
  assert.equal(L.LEVELS[5].need.count, 2);
  assert.equal(L.LEVELS[6].need.count, 2);
  assert.equal(L.LEVELS[7].need.count, 3);

  assert.equal(L.levelOf({ article: 0 }).level, 0);
  assert.equal(L.levelOf({ article: 1 }).level, 1);
  // V2 任意 1 项（文章3 / 精选1 / 画册2）：1 篇文章不达标。
  assert.equal(L.levelOf({ article: 2 }).level, 1);
  assert.equal(L.levelOf({ article: 3 }).level, 2);
  assert.equal(L.levelOf({ album: 2 }).level, 2);
  // featured 1 即达 V2（1 篇精选可升 V2）。
  assert.equal(L.levelOf({ featured: 1 }).level, 2);
  // V3 任意 2 项（文章8 / 精选1 / 画册3 / 评论10）；只 1 项不达标。
  assert.equal(L.levelOf({ featured: 1, article: 8 }).level, 3);
  assert.equal(L.levelOf({ album: 3, comment: 10 }).level, 3);
  assert.equal(L.levelOf({ article: 8, album: 3 }).level, 3);
  // V4 任意 1 项。
  assert.equal(L.levelOf({ comment: 25 }).level, 4);
  // V5 任意 2 项；只 1 项（30 篇文章）停在 V4。
  assert.equal(L.levelOf({ article: 30 }).level, 4);
  assert.equal(L.levelOf({ article: 30, featured: 6 }).level, 5);
  // V6 任意 2 项。
  assert.equal(L.levelOf({ article: 50, comment: 120 }).level, 6);
  // V7 任意 3 项；只 2 项停在 V6。
  assert.equal(L.levelOf({ article: 80, featured: 15 }).level, 6);
  assert.equal(L.levelOf({ article: 80, featured: 15, album: 18 }).level, 7);
  assert.ok(L.LEVELS[7].need.article >= 80);
  assert.ok(L.LEVELS[7].need.featured >= 15);

  // 等级统一按数量判定，不再有管理员保底：无内容就是 V0。
  assert.equal(L.levelOf({ article: 0 }).level, 0);
});

test('等级卡恢复完整版：钻石 V 卡头 + 要求列表 + 进度条 + 提示 + 级别表', () => {
  const L = levels();
  const info = L.levelOf({ article: 3, album: 2, source: 'server' });
  assert.equal(info.level, 2);
  assert.equal(info.nextCount, 2); // V3 count=2
  const card = L.profileCardHTML(info);
  assert.match(card, /class="level-card" data-level="2" data-source="server"/);
  assert.match(card, /class="level-tile" aria-hidden="true">/);
  assert.match(card, /class="level-tile-v">V2</);
  assert.match(card, /class="level-name">表达者</);
  assert.match(card, /class="level-eyebrow">拾光等级</);
  // 完整卡片：要求列表、进度条、还差提示、级别表都在。
  assert.match(card, /class="level-reqs"/);
  assert.match(card, /class="level-req-label">文章/);
  assert.match(card, /<b>3<\/b>\/8/);
  assert.match(card, /role="progressbar"/);
  assert.match(card, /class="level-hint">距 V3（创作者）还差 2 项/);
  assert.match(card, /class="level-ladder"/);
});

test('拾光分可直升 V4–V7，并保留公开贡献达到的更高等级', () => {
  const L = levels();
  assert.deepEqual([0,1,2,3,4,5,100].map(points => L.levelOf({ points }).level), [0,4,5,6,6,7,7]);
  assert.equal(L.levelOf({ points: 1, article: 80, featured: 15, album: 18 }).level, 7);
  assert.equal(L.levelOf({ points: 4 }).nextPoints, 5);
  assert.match(L.profileCardHTML(L.levelOf({ points: 4 })), /再获 1 拾光分也可达到 V7/);
});

test('满级状态：卡片带 is-max / data-max', () => {
  const L = levels();
  const info = L.levelOf({ article: 80, featured: 15, album: 18, comment: 200 });
  assert.equal(info.level, 7);
  assert.equal(info.max, true);
  const card = L.profileCardHTML(info);
  assert.match(card, /class="level-card is-max"/);
  assert.match(card, /data-max="true"/);
  assert.match(card, /class="level-name">拾光殿堂/);
  assert.match(card, /class="level-hint">已是最高等级/);
});

test('批量等级：按文章/精选/画册/评论四类计算，不发粉丝 RPC', async () => {
  const id = '778ac0a8-0693-4eb1-8b6e-81f1b96f697d';
  const content = [];
  for (let i = 0; i < 30; i++) content.push({ author_id: id, content_type: 'article', featured: i < 6 });
  for (let i = 0; i < 8; i++) content.push({ author_id: id, content_type: 'album', featured: false });
  const comments = Array.from({ length: 60 }, () => ({ user_id: id }));
  const calls = [];
  const fake = async (url) => {
    const target = String(url);
    calls.push(target);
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
  // 四类全达标（文章30、精选6、画册8、评论60）→ V5。
  assert.equal(map[id].level, 5);
  // 粉丝不参与等级，不再发 follower_count RPC。
  assert.equal(calls.filter((url) => url.includes('/rpc/follower_count')).length, 0);
});

test('批量等级：无内容时读取公开拾光分并保留 V0 回退', async () => {
  const id = '778ac0a8-0693-4eb1-8b6e-81f1b96f697d';
  const calls = [];
  let points = 0;
  const fake = async (url, options) => {
    calls.push(String(url));
    if (url.includes('/rest/v1/content_items')) return { ok: true, json: async () => [] };
    if (url.includes('/rest/v1/comments')) return { ok: true, json: async () => [] };
    if (url.endsWith('/rpc/community_point_totals')) {
      assert.equal(options.method, 'POST');
      assert.deepEqual(JSON.parse(options.body), { p_user_ids: [id] });
      return { ok: true, json: async () => [{ user_id: id, points }] };
    }
    return { ok: true, json: async () => [] };
  };
  const context = { window: {}, URL, AbortSignal, Promise, Number, Math, Error, String, Object, Array };
  context.window.window = context.window;
  context.window.fetch = fake;
  context.window.BlogConfig = { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'test-key' };
  vm.runInNewContext(read('js/levels.js'), context);
  const map = await context.window.SiteLevels.fetchMany([id]);
  assert.equal(map[id].level, 0);
  points = 3;
  const rewarded = await context.window.SiteLevels.fetchMany([id]);
  assert.equal(rewarded[id].level, 6);
  assert.equal(rewarded[id].points, 3);
});

test('评论等级标识：有等级才渲染，带 V 字与等级名', () => {
  const L = levels();
  const chip = L.chipHTML(L.levelOf({ article: 15, featured: 3, album: 5, comment: 25 }));
  assert.match(chip, /class="level-chip" data-level="4"/);
  assert.match(chip, /class="level-chip-v">V4</);
  assert.match(chip, /class="level-chip-name">优质作者/);
  assert.match(chip, /aria-label="拾光等级 V4 · 优质作者/);
  assert.equal(L.chipHTML(null), '');
  assert.equal(L.chipHTML({}), '');
});

test('会员卡用玻璃 V 数字票牌做主视觉，不再用方块徽记', () => {
  const L = levels();
  const info = L.levelOf({ article: 3, album: 2, source: 'server' });
  const card = L.profileCardHTML(info, { compact: true });
  assert.match(card, /class="level-card(?: is-compact)?" data-level="2" data-source="server"/);
  assert.match(card, /class="level-tile-v">V2</);
  assert.match(card, /class="level-name">表达者</);
  // 圆形徽章已移除，profileBadgeHTML 不再导出。
  assert.equal(L.profileBadgeHTML, undefined);
  assert.doesNotMatch(card, /level-crest|level-badge/);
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
    } else if (call.url.endsWith('/rpc/community_point_totals')) {
      assert.equal(call.options.method, 'POST');
      assert.deepEqual(JSON.parse(call.options.body).p_user_ids, ['778ac0a8-0693-4eb1-8b6e-81f1b96f697d']);
    } else {
      assert.match(call.url, /published_revision_id=not\.is\.null/);
    }
    assert.doesNotMatch(call.url, /service_role/);
    assert.equal(call.options.credentials, 'omit');
    assert.equal(call.options.headers.Authorization, undefined);
  }
});
