/* 界面中英文切换（2026-12-31）
 * - 菜单栏上的「EN / 中」按钮一键切换，选择保存在 localStorage（blog-lang）。
 * - 用「中文原文 → 英文」字典自动替换界面文字与 placeholder / title / aria-label / alt；
 *   文章正文、评论正文等不加翻译（见 SKIP 选择器）。
 * - MutationObserver 让之后 JS 渲染出来的评论、提示等也能跟着翻译。 */
(function () {
  'use strict';
  var STORAGE_KEY = 'blog-lang';
  var current = 'zh';
  try { if (localStorage.getItem(STORAGE_KEY) === 'en') current = 'en'; } catch (error) { /* ignore */ }

  var DICT = {
    // 顶部导航 / 页脚 / 通用按钮
    '首页': 'Home', '归档': 'Archive', '时间线': 'Timeline', '画廊': 'Gallery', '动态': 'Moments', '关于': 'About',
    '登录': 'Log in', '退出登录': 'Log out', '账号中心': 'Account', '我的资料': 'My Profile', '通知': 'Notifications',
    '私信': 'Messages', '审核中心': 'Review Center', '评论审核': 'Comment Moderation', '管理后台': 'Admin',
    '搜索': 'Search', '搜索关键词': 'Search keywords', '搜索文章、动态、评论、用户…': 'Search posts, moments, comments, users…',
    '打开菜单': 'Open menu', '关闭菜单': 'Close menu', '菜单': 'Menu', '主导航': 'Main navigation', '账号菜单': 'Account menu',
    '拾光手记首页': 'Shiguang Notes home', '切换到浅色模式': 'Switch to light mode', '切换深色模式': 'Switch to dark mode',
    '跳到主要内容': 'Skip to main content', '订阅日历': 'Subscribe to calendar', '查看友情链接页面': 'View friends page',
    '拾光手记 RSS': 'Shiguang Notes RSS', '保留所有权利': 'All rights reserved', '更多': 'More', '查看全部': 'View all',
    '查看更多': 'View more', '上一页': 'Previous', '下一页': 'Next', '取消': 'Cancel', '关闭': 'Close', '删除': 'Delete',
    '重命名': 'Rename', '上移': 'Move up', '下移': 'Move down', '上一张': 'Previous', '下一张': 'Next', '复制': 'Copy',
    '已复制': 'Copied', '保存': 'Save', '提交': 'Submit', '返回': 'Back', '加载中…': 'Loading…', '重试': 'Retry',

    // 首页
    '记录思考，也记录生活。': 'Notes on tech, books, and everyday life.',
    '这里写一些技术笔记、读书感想和日常观察。不赶热点，只写值得留下来的内容。': 'Tech notes, reading reflections and everyday observations — no chasing trends, only writing what is worth keeping.',
    '推荐文章': 'Featured', '最新发布': 'Latest posts', '最新评论': 'Latest comments',
    '不写长文的时候，在这里随手记几句。': 'Short notes for the days when a full post feels like too much.',
    '查看动态': 'View moments', '按分类浏览': 'Browse by category', '关于这个博客': 'About this blog',
    '了解更多': 'Learn more', '上一组': 'Previous', '下一组': 'Next', '推荐文章列表': 'Featured post list',
    '次浏览': 'views', '摘要': 'Summary', '标签': 'Tags', '收到的鼓励': 'Encouragements received',
    '查看更多鼓励': 'More encouragements', '返回归档': 'Back to archive', '文章分类': 'Categories',
    '上下篇文章': 'Previous / Next post', '暂无文章': 'No posts yet', '暂无精选文章': 'No featured posts yet',
    '暂无评论': 'No comments yet', '评论加载失败': 'Failed to load comments', '还没有评论。': 'No comments yet.',
    '评论加载中…': 'Loading comments…', '还没有简介。': 'No bio yet.', '项内容': 'items', '篇': 'posts', '个分类': 'categories',

    // 文章 / 关于 / 友链
    '评论': 'Comments', '评论与回复': 'Comments & replies', '重新加载评论': 'Reload comments', '提交评论': 'Post comment',
    '写下你的评论…': 'Write a comment…', '写下你的评论（友链评论区不支持图片）…': 'Write a comment (text only on this page)…',
    '登录或填写访客信息即可评论；审核通过后公开显示。': 'Log in or enter guest info to comment. Comments appear once approved.',
    '登录或访客身份均可评论；评论区不支持图片。审核通过后公开显示。': 'Log in or comment as a guest. Images are off on this page. Comments appear once approved.',
    '选择资源': 'Choose asset', '预览': 'Preview', '保存草稿': 'Save draft', '发布 / 提交审核': 'Publish / Submit for review',
    '选择年份': 'Select year', '全部公开': 'All public', '我的创作': 'My creations', '图册名称': 'Album name',
    '资源中心': 'Asset center', '返回编辑器': 'Back to editor', '搜索文件': 'Search files', '类型': 'Type', '图片': 'Images',
    '上传文件': 'Upload file', '例如：2026 夏日旅行': 'e.g. Summer trip 2026', '关于我': 'About me', '我在写什么': 'What I write',
    '联系我': 'Contact', '查看资料并关注站长': 'View profile & follow', '我的主页': 'My homepage',
    '本项目GitHub 贡献': 'GitHub contributions', '网站数据': 'Site stats', '访问量': 'Visits', '用户量': 'Users',
    '发表量': 'Posts', '查看友情链接': 'Friends links', 'GitHub 贡献热力图': 'GitHub contribution heatmap',
    '切换图表': 'Switch chart', '网站数据折线图': 'Site stats chart', '全站用户': 'All users',
    '朋友们的站点': "Friends' sites", '如何加入友链': 'How to join', '站点名称': 'Site name', '站点网址': 'Site URL',
    '一句话介绍': 'One-line intro', '图标地址': 'Icon URL', '友链评论区': 'Comments', '文章归档': 'Archive',
    '最新发表': 'Latest posts', '最新回复': 'Latest replies', '精选': 'Featured', '← 返回归档': '← Back to archive',
    '文章': 'Posts', '时间线视图': 'Timeline view',
    '按年份和月份浏览全部文章。': 'Browse all posts by year and month.',
    '用照片记录生活，按图册整理。': 'Snapshots of life, organized into albums.',
    '创建后，在画廊页面通过资源中心添加图片。': 'After creating an album, add photos from the Asset Center on the Gallery page.',
    '创建 / 编辑图册': 'Create / Edit album', '图册描述': 'Album description', '调整可见状态': 'Change visibility',
    '图册筛选': 'Album filter', '记录这一组照片的故事': 'Tell the story of these photos', '照片预览': 'Photo preview',
    '幻灯片播放': 'Slideshow', '← 全部动态': '← All moments', '一些不成文章的即时想法。': 'Quick thoughts that never became full posts.',
    '动态正文': 'Moment text', '图片和视频': 'Photos & videos', '视频': 'Video', '动态筛选': 'Moment filter',
    '有什么新鲜事？': 'What’s new?', '表情': 'Emoji', '插入表情': 'Insert emoji', '表情选择': 'Emoji picker',
    '仅看精选': 'Featured only', '公开用户': 'Public users', '查看更多用户': 'More users', '搜索结果类型': 'Result type',
    '用户': 'Users', '全部': 'All', '输入关键词开始搜索。': 'Type a keyword to start searching.',
    '没有找到相关内容。': 'No matching content found.', '暂无公开简介': 'No public bio', '文章分类': 'Categories',
    '精选文章': 'Featured posts', '创建图册': 'Create album', '通过后公开显示。': 'Appears once approved.',

    // 评论卡片 / 回复 / 访客
    '回复': 'Reply', '收起回复': 'Hide replies', '展开': 'Show', '条回复': 'replies', '待审核': 'Pending', '作者': 'Author',
    '发自': 'Sent from', '修改': 'Edit', '鼓励': 'Encourage', '加分': 'Award', '点赞这篇文章': 'Like this post',
    '取消点赞': 'Unlike', '点赞这条评论': 'Like this comment', '匿名读者': 'Anonymous', '评论于': 'Commented on',
    '今天': 'Today', '昨天': 'Yesterday', '天前': 'days ago', '分钟': 'min', '分钟阅读': 'min read', '阅读': 'Read',
    '访客': 'Visitor', '读者': 'Reader', '读者 ': 'Reader ', '站内读者': 'Member', '其他': 'Other', '主页': 'Home',
    '取消回复': 'Cancel reply', '查看这条回复': 'View this reply', '原评论暂时不可回复': 'This comment cannot be replied to right now',
    '正在查找回复对象…': 'Finding the comment…', '已恢复': 'Restored', '未发送的评论。': 'unsent comment.',
    '还没有评论，写下第一条吧。': 'No comments yet — be the first to write one.', '正在加载评论…': 'Loading comments…',
    '暂时无法加载评论，请重试。': 'Could not load comments. Please try again.', '请输入评论内容。': 'Please enter a comment.',
    '评论不能超过 2000 字。': 'Comments cannot exceed 2000 characters.',
    '这个评论区不支持上传图片，请用文字和链接。': 'Images are not supported on this page — please use text and links.',
    '访客评论不支持图片，请用文字和链接。': 'Guest comments cannot include images — please use text and links.',
    '游客评论不能超过 1000 字，登录后可发表更长评论。': 'Guest comments are limited to 1000 characters. Log in to write longer comments.',
    '暂时无法找到要回复的评论，请重试加载或取消回复。': 'Could not find the comment you are replying to. Reload or cancel the reply.',
    '请填写你的名字。': 'Please enter your name.', '名字不能超过 24 个字。': 'Name must be 24 characters or fewer.',
    '请填写正确的邮箱地址（用于接收回复提醒，不会公开）。': 'Please enter a valid email (for reply notifications, never shown publicly).',
    '请填写正确的邮箱地址。': 'Please enter a valid email address.', '正在提交…': 'Posting…', '评论已发布。': 'Comment posted.',
    '评论已提交，审核通过后公开可见。': 'Comment submitted — it will appear once approved.', '提交失败：': 'Failed to post: ',
    '回复提醒': 'reply notification', '回复你：': 'replied to you:', '新回复': 'New reply',

    // 访客输入栏 / 头像 / 网站
    '你的名字（必填）': 'Your name (required)', '邮箱（必填，不会公开）': 'Email (required, never shown)',
    '你的名字': 'Your name', '邮箱': 'Email', '你的网站': 'Your website', '你的网站（选填）': 'Your website (optional)',
    '你的网站（选填，自动用网站图标做头像）': 'Your website (optional, uses its icon as avatar)',
    '关联 GitHub 账号': 'Link GitHub account', '关联 GitHub': 'Link GitHub', '切换身份': 'Switch identity',
    '默认头像': 'Default avatar', '上传头像': 'Upload avatar', '头像': 'Avatar', '头像预览': 'Avatar preview',
    '选择一个头像': 'Choose an avatar', '使用默认头像': 'Use default avatar', 'GitHub 头像': 'GitHub avatar',
    'GitHub 访客': 'GitHub guest', '邮箱访客': 'Email guest', '邮箱访客（邮箱不会公开）': 'Email guest (email stays private)',
    '访客的网站': 'Guest’s website', '作者回复': 'Author reply', '发表这条评论的操作系统 / 浏览器': 'Device / browser used for this comment',
    '正在上传…': 'Uploading…', '头像已更新': 'Avatar updated', '头像上传失败，请稍后再试。': 'Avatar upload failed. Please try again.',
    '已使用网站图标作为头像': 'Using the site icon as avatar', '没找到网站图标，可上传自定义头像': 'No site icon found — you can upload an avatar',
    '网址格式不正确，请填域名（如 example.com）': 'Invalid URL — enter a domain like example.com',
    '未登录也可评论：填名字和邮箱（不会公开），或关联 GitHub 账号同步头像和名字。': 'You can comment without logging in: enter a name and email (email stays private), or link GitHub to sync your avatar and name.',
    '未登录也可评论：填名字和邮箱（不会公开），或关联 GitHub 账号；友链评论区不支持图片。': 'You can comment without logging in: enter a name and email (email stays private), or link GitHub. Images are off on this page.',
    '写下评论，支持 Markdown（不支持图片）…': 'Write a comment — Markdown supported (no images)…',
    '写下评论，支持 Markdown（登录后可插入图片）…': 'Write a comment — Markdown supported (log in to add images)…',
    '写下评论（支持 Markdown）…': 'Write a comment (Markdown supported)…', '写下评论，支持 Markdown…': 'Write a comment — Markdown supported…',
    '写下你的评论（支持 Markdown）…': 'Write a comment (Markdown supported)…',
    '先确认访客身份': 'Confirm your guest identity', '请填写名字和邮箱（邮箱不会公开），或关联 GitHub 账号。': 'Enter your name and email (email stays private), or link your GitHub account.',
    '正在确认…': 'Confirming…', '暂时无法确认，请稍后再试。': 'Could not confirm right now. Please try again.', '继续': 'Continue',
    'GitHub 关联还没有配置，请先用名字和邮箱评论。': 'GitHub linking is not set up yet — please comment with your name and email.',
    'GitHub 关联暂时不可用，请先用名字和邮箱评论。': 'GitHub linking is temporarily unavailable — please comment with your name and email.',
    '已取消 GitHub 授权。': 'GitHub authorization was cancelled.', 'GitHub 登录状态已过期，请再试一次。': 'GitHub session expired. Please try again.',
    'GitHub 关联失败，请稍后重试。': 'GitHub linking failed. Please try again later.', '访客身份确认失败，请稍后再试。': 'Could not confirm guest identity. Please try again.',
    '请选择图片。': 'Please choose an image.', '请选择 JPG、PNG 或 WebP 图片。': 'Please choose a JPG, PNG or WebP image.',
    '图片不能超过 4 MB。': 'Image must be 4 MB or smaller.', '上传服务不可用。': 'Upload service unavailable.',
    // 搜索 / 资料 / 其它
    '正在搜索公开用户…': 'Searching public users…', '没有找到相关公开用户。': 'No matching public users.', '重试用户搜索': 'Retry user search',
    '用户搜索请输入 2–80 个字符。': 'Enter 2–80 characters to search users.', '输入至少 2 个字符搜索公开用户。': 'Type at least 2 characters to search public users.',
    '已加载': 'Loaded', '位公开用户': 'public users', '读者': 'Reader', '当前只搜索已公开精选文章': 'Searching featured posts only',
    '· 内容': ' · Content', '的头像': '’s avatar', '保存草稿': 'Save draft', '草稿已保存': 'Draft saved',
    '全部展开': 'Expand all', '收起': 'Collapse', '查看原文': 'View original', '返回顶部': 'Back to top',
    '登录后评论': 'Log in to comment', '请先登录。': 'Please log in first.', '登录后可评论。': 'Log in to comment.',
    '文章不存在': 'Post not found', '未找到文章': 'Post not found', '未找到这篇文章': 'Post not found',
    '文章可能已被移动或删除，请返回归档页继续浏览。': 'This post may have been moved or deleted. Please go back to the Archive.',
    '上一篇文章': 'Previous post', '下一篇文章': 'Next post', '返回首页': 'Back to home',
    '暂无数据': 'No data yet', '暂无内容': 'Nothing here yet', '正在加载…': 'Loading…', '加载失败': 'Failed to load',
    '注册': 'Sign up', '密码': 'Password', '邮箱地址': 'Email address', '昵称': 'Nickname', '用户名': 'Username',
    '发送': 'Send', '发送中…': 'Sending…', '已发送': 'Sent', '保存成功': 'Saved', '操作成功': 'Done',
    '确认删除': 'Confirm delete', '确定': 'OK', '是': 'Yes', '否': 'No', '编辑': 'Edit', '搜索用户': 'Search users',
    '全部评论': 'All comments', '我的评论': 'My comments', '我的文章': 'My posts', '我的图册': 'My albums',
    '账号设置': 'Account settings', '退出': 'Sign out', '消息': 'Messages', '未读': 'Unread', '已读': 'Read'
  };

  Object.assign(DICT, {
    '这些是拾光手记的朋友们——一起玩科技、写代码、做火箭的人。': 'Friends of Shiguang Notes — people who build tech, write code and launch rockets.',
    '欢迎你的网站也加入友链：在下面留下站点名称、网址和一句介绍就行。': 'Want your site listed here? Leave your site name, URL and a one-line intro below.',
    '记录思考，也记录生活：飞控、火箭、代码与读书笔记。': 'Notes on tech and life: flight control, rockets, code and reading notes.',
    '点击卡片访问': 'Click a card to visit', '查看全部文章': 'View all posts', '查看全部动态': 'View all moments',
    '返回主页': 'Back to home', '暂无内容，敬请期待': 'Nothing here yet — stay tuned', '按时间倒序': 'Newest first',
    '按浏览量排序': 'Most viewed', '默认排序': 'Default order', '选择分类': 'Select category', '所有分类': 'All categories',
    '文章标签': 'Tags', '阅读原文': 'Read original', '分享': 'Share', '分享到': 'Share to', '复制链接': 'Copy link',
    '链接已复制': 'Link copied', '保存成功': 'Saved successfully', '提交成功': 'Submitted successfully'
  });

  /* 动态文本规则（数字/名称会变，用正则） */
  var RULES = [
    [/^展开 (\d+) 条回复$/, 'Show $1 replies'],
    [/^(\d+) 条回复$/, '$1 replies'],
    [/^(\d+) 分钟阅读$/, '$1 min read'],
    [/^第 (\d+) 页 \/ 共 (\d+) 页$/, 'Page $1 of $2'],
    [/^共 (\d+) 个站点 · 点击卡片访问$/, '$1 sites · Click a card to visit'],
    [/^(\d+) 天前$/, '$1 days ago'],
    [/^(\d+) 年前$/, '$1 years ago'],
    [/^(\d+) 个月前$/, '$1 months ago'],
    [/^评论于 (.+)$/, 'Commented on $1'],
    [/^(\d+) 条评论$/, '$1 comments'],
    [/^更新于 (.+)$/, 'Updated $1'],
    [/^(\d+) 次浏览$/, '$1 views'],
    [/^(\d+) 篇文章$/, '$1 posts'],
    [/^(\d+) 个分类$/, '$1 categories'],
    [/^(\d+) 位用户$/, '$1 users'],
    [/^「(.+)」$/, '“$1”'],
    [/^回复 @(.+)$/, 'Reply @$1']
  ];

  var ATTRS = ['placeholder', 'aria-label', 'title', 'alt'];
  var SKIP = '.prose,.post-body,.post-content,.comment-content,.comment-html,.comment-body,.moment-text,.moment-content,.moment-body,.public-text,.vditor-reset,.cm-editor,.cm-content,pre,code,script,style,noscript,textarea,[contenteditable],[data-no-i18n],.no-i18n';

  var textOrig = new WeakMap();
  var textLast = new WeakMap();
  var attrState = new WeakMap();
  var trackedText = [];
  var trackedAttrs = [];
  var observer = null;

  function has(object, key) { return Object.prototype.hasOwnProperty.call(object, key); }

  function translateCore(core) {
    if (!core) return core;
    if (has(DICT, core)) return DICT[core];
    for (var i = 0; i < RULES.length; i++) {
      if (RULES[i][0].test(core)) return core.replace(RULES[i][0], RULES[i][1]);
    }
    return core;
  }

  /* 保留原文本前后的空白，只翻译主体（中文原文 → 英文）。 */
  function translateValue(raw) {
    if (typeof raw !== 'string' || !raw) return raw;
    var match = /^(\s*)([\s\S]*?)(\s*)$/.exec(raw);
    if (!match) return raw;
    var core = match[2].replace(/\s+/g, ' ').trim();
    if (!core) return raw;
    var out = translateCore(core);
    return out === core ? raw : match[1] + out + match[3];
  }

  function inSkip(node) {
    var el = node && (node.nodeType === 1 ? node : node.parentElement);
    return !!(el && el.closest && el.closest(SKIP));
  }

  function applyTextNode(node) {
    if (!node || node.nodeType !== 3) return;
    if (inSkip(node)) return;
    var value = node.nodeValue;
    if (!textOrig.has(node)) { textOrig.set(node, value); trackedText.push(node); }
    else if (textLast.get(node) !== value) { textOrig.set(node, value); }
    var orig = textOrig.get(node);
    var out = current === 'en' ? translateValue(orig) : orig;
    if (value !== out) { textLast.set(node, out); node.nodeValue = out; }
    else if (current === 'en') { textLast.set(node, value); }
  }

  function applyAttr(el, attr) {
    if (!el || el.nodeType !== 1 || !el.hasAttribute(attr)) return;
    if (inSkip(el)) return;
    var value = el.getAttribute(attr);
    var state = attrState.get(el);
    if (!state) { state = {}; attrState.set(el, state); }
    var rec = state[attr];
    if (!rec) { rec = { orig: value, last: null }; state[attr] = rec; trackedAttrs.push([el, attr, rec]); }
    else if (rec.last !== value) { rec.orig = value; }
    var out = current === 'en' ? translateValue(rec.orig) : rec.orig;
    if (value !== out) { rec.last = out; el.setAttribute(attr, out); }
    else rec.last = value;
  }

  function collect(root) {
    if (!root || !document.createTreeWalker) return;
    if (root.nodeType === 3) { applyTextNode(root); return; }
    if (root.nodeType !== 1 && root.nodeType !== 9 && root.nodeType !== 11) return;
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    var nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (var i = 0; i < nodes.length; i++) applyTextNode(nodes[i]);
    var sel = '[' + ATTRS.join('],[') + ']';
    var elements = root.querySelectorAll ? root.querySelectorAll(sel) : [];
    for (var j = 0; j < elements.length; j++) {
      for (var k = 0; k < ATTRS.length; k++) if (elements[j].hasAttribute(ATTRS[k])) applyAttr(elements[j], ATTRS[k]);
    }
    if (root.nodeType === 1) for (var m = 0; m < ATTRS.length; m++) if (root.hasAttribute(ATTRS[m])) applyAttr(root, ATTRS[m]);
  }

  function onMutations(mutations) {
    if (current !== 'en') return;
    for (var i = 0; i < mutations.length; i++) {
      var mutation = mutations[i];
      if (mutation.type === 'childList') {
        for (var j = 0; j < mutation.addedNodes.length; j++) collect(mutation.addedNodes[j]);
      } else if (mutation.type === 'characterData') {
        applyTextNode(mutation.target);
      } else if (mutation.type === 'attributes') {
        applyAttr(mutation.target, mutation.attributeName);
      }
    }
  }

  function startObserver() {
    if (observer || !window.MutationObserver || !document.body) return;
    observer = new MutationObserver(onMutations);
    observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  }

  function restoreChinese() {
    trackedText.forEach(function (node) {
      var orig = textOrig.get(node);
      if (orig === undefined) return;
      if (node.nodeValue !== orig) { textLast.set(node, orig); node.nodeValue = orig; }
    });
    trackedAttrs.forEach(function (entry) {
      var el = entry[0], attr = entry[1], rec = entry[2];
      if (el && el.hasAttribute && rec && rec.orig !== null) {
        if (el.getAttribute(attr) !== rec.orig) el.setAttribute(attr, rec.orig);
        rec.last = rec.orig;
      }
    });
  }

  function updateButton() {
    var btn = document.getElementById('langToggle');
    if (!btn) return;
    var label = btn.querySelector('.lang-label');
    if (label) label.textContent = current === 'en' ? '中' : 'EN';
    var title = current === 'en' ? 'Switch to Chinese' : 'Switch to English';
    btn.setAttribute('aria-label', title);
    btn.setAttribute('title', title);
  }

  function setLang(next) {
    var target = next === 'en' ? 'en' : 'zh';
    if (target === current) { updateButton(); return; }
    current = target;
    try { localStorage.setItem(STORAGE_KEY, current); } catch (error) { /* ignore */ }
    document.documentElement.lang = current === 'en' ? 'en' : 'zh-CN';
    if (current === 'en') {
      collect(document.body);
      startObserver();
    } else {
      if (observer) { observer.disconnect(); observer = null; }
      restoreChinese();
    }
    updateButton();
    document.dispatchEvent(new CustomEvent('blog-lang-change', { detail: { lang: current } }));
  }

  function setup() {
    var btn = document.getElementById('langToggle');
    if (btn && !btn.__i18nBound) {
      btn.__i18nBound = true;
      btn.addEventListener('click', function () { setLang(current === 'en' ? 'zh' : 'en'); });
    }
    document.documentElement.lang = current === 'en' ? 'en' : 'zh-CN';
    if (current === 'en') { collect(document.body); startObserver(); }
    updateButton();
  }

  window.I18N = {
    getLang: function () { return current; },
    setLang: setLang,
    toggle: function () { setLang(current === 'en' ? 'zh' : 'en'); },
    t: function (text) { return current === 'en' ? translateValue(text) : text; }
  };

  if (document.body) setup();
  else if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setup);
  else setup();
})();
