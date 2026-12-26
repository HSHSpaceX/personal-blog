import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const read = (name) => readFile(new URL(name, root), 'utf8');

test('friends data: every friend has name, https url, description and a local rounded icon', async () => {
  const source = await read('js/friends-data.js');
  const context = { window: {} };
  // The data file is a plain assignment; evaluate it without a DOM.
  new Function('window', source)(context.window);
  const friends = context.window.SITE_FRIENDS;
  assert.ok(Array.isArray(friends) && friends.length >= 3, 'at least the three original friends');
  for (const friend of friends) {
    assert.ok(friend.name && friend.name.trim(), 'name required');
    assert.match(friend.url, /^https:\/\//, `https url: ${friend.name}`);
    assert.ok(friend.description && friend.description.trim().length >= 8, `description: ${friend.name}`);
    assert.match(friend.icon, /^assets\/friends\/[a-z0-9-]+\.png$/, `local icon: ${friend.name}`);
    const icon = await readFile(new URL(friend.icon, root));
    assert.equal(icon.subarray(0, 4).toString('hex'), '89504e47', `png header: ${friend.icon}`);
  }
});

test('footer: every page has the marquee structure and a link to friends.html', async () => {
  const pages = ['index.html', 'about.html', 'archive.html', 'featured.html', 'gallery.html', 'moments.html', 'timeline.html', 'search.html', 'post.html', 'friends.html'];
  for (const page of pages) {
    const html = await read(page);
    assert.ok(html.includes('data-footer-friends'), `footer marker: ${page}`);
    assert.ok(html.includes('class="footer-links-marquee"'), `marquee wrapper: ${page}`);
    assert.ok(html.includes('class="footer-links-track"'), `marquee track: ${page}`);
    assert.ok(html.includes('href="friends.html" title="查看友情链接页面"'), `friends page entry: ${page}`);
    assert.ok(html.includes('src="js/friends-data.js'), `friends data script: ${page}`);
    assert.ok(html.includes('src="js/friends.js'), `friends script: ${page}`);
  }
});

test('friends page: cards grid, exchange instructions and public guest comment form', async () => {
  const html = await read('friends.html');
  assert.ok(html.includes('id="friendsGrid"'), 'cards grid');
  assert.ok(html.includes('id="friendsMeta"'), 'meta line');
  assert.ok(html.includes('如何加入友链'), 'exchange instructions');
  assert.ok(html.includes('https://hsh-personal-blog.pages.dev/'), 'our site url to exchange');
  assert.ok(html.includes('记录思考，也记录生活：飞控、火箭、代码与读书笔记。'), 'our description to exchange');
  assert.ok(!html.includes('山野'), 'description does not mention 山野');
  assert.ok(html.includes('assets/icon.jpg'), 'our icon url to exchange');
  assert.ok(html.includes('id="commentsSection" data-slug="friends" data-allow-guest="true"'), 'public comments section');
  assert.ok(html.includes('id="commentNick"'), 'guest nickname input');
  assert.ok(html.includes('不支持上传图片'), 'friends comment section has no image upload for anyone');
  assert.ok(!html.includes('登录用户可上传图片'), 'no old per-role image wording');
  assert.ok(html.includes('name="robots" content="noindex,follow"') === false, 'friends page is indexable');
  assert.ok(html.includes('<link rel="canonical" href="https://hsh-personal-blog.pages.dev/friends">'), 'canonical');
});

test('about page: the friends button navigates straight to friends.html', async () => {
  const html = await read('about.html');
  assert.ok(html.includes('class="btn friends-link" href="friends.html"'), 'direct link to friends page');
  assert.ok(!html.includes('data-friends-open'), 'no modal interception');
  assert.ok(html.includes('>友情链接'), 'button label');
  const script = await read('js/friends.js');
  assert.ok(!script.includes('friends-sheet'), 'friends script does not build a modal');
  assert.ok(!script.includes('friends-open'), 'no modal state');
});

test('guest comments: only the whitelisted page, text only, no images, always pending', async () => {
  const fn = await read('functions/api/guest-comment.js');
  assert.match(fn, /ALLOWED_SLUGS = \['friends'\]/);
  assert.ok(fn.includes("status: 'pending'"), 'guest comments always need review');
  assert.ok(fn.includes('legacy_author_name: nick'));
  assert.ok(fn.includes("code: 'images_not_allowed'"));
  assert.ok(fn.includes('rpc/community_guest_comment'), 'falls back to the anon RPC when no server key');
  const sql = await read('supabase/migrations/202612260001_guest_friend_comments.sql');
  assert.ok(sql.includes('create or replace function public.community_guest_comment('));
  assert.ok(sql.includes("p_slug is distinct from 'friends'"), 'whitelist in database too');
  assert.ok(sql.includes("'pending')"), 'guest comments always pending in database');
  assert.ok(sql.includes('Images are not allowed in guest comments'));
  assert.ok(sql.includes('grant execute on function public.community_guest_comment(text, text, text, uuid) to anon, authenticated'));
  assert.ok(fn.includes('messages_not_allowed') === false);
  const routes = JSON.parse(await read('_routes.json'));
  assert.ok(routes.include.includes('/api/guest-comment'), 'route registered');
  const data = await read('js/blog-data.js');
  assert.ok(data.includes('addGuestComment'), 'client method exists');
  const site = await read('js/site.js');
  assert.ok(site.includes("section.dataset.allowGuest === 'true'"));
  assert.ok(site.includes('这个评论区不支持上传图片'), 'image check applies to every commenter on that page');
  assert.ok(site.includes('allowImages: !allowGuest'), 'editor image tool disabled on the friends page');
  const editor = await read('js/editor-comment.js');
  assert.ok(editor.includes('allowImages'), 'editor can hide the image button');
  assert.ok(editor.includes("if (opts.allowImages === false)"), 'image picker refused regardless of login');
});
