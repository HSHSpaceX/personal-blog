/* 友情链接页 + 页脚滚动。
 * 数据来自 js/friends-data.js 的 window.SITE_FRIENDS（离线快照，保证可用）。
 * 页面打开后用公开的抓取接口（api.microlink.io，免密钥、支持 CORS）自动抓取
 * 每个站点的标题描述与图标，补充或修正本地快照；抓不到就保留快照，不报错。
 * 无后端、无鉴权。 */
(function () {
  'use strict';

  var FRIENDS = Array.isArray(window.SITE_FRIENDS) ? window.SITE_FRIENDS : [];
  var FETCH_TIMEOUT = 8000;

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function hostOf(url) {
    try { return new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return ''; }
  }
  function normalize(url) {
    try { return new URL(url).href; } catch (e) { return url; }
  }
  function cleanText(value) {
    return String(value || '').replace(/\s+/g, ' ').trim().slice(0, 140);
  }
  function withTimeout(promise, ms) {
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () { reject(new Error('timeout')); }, ms || FETCH_TIMEOUT);
      Promise.resolve(promise).then(function (v) { clearTimeout(timer); resolve(v); }, function (e) { clearTimeout(timer); reject(e); });
    });
  }
  function fetchJSON(url) {
    return withTimeout(fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    }));
  }

  // 自动抓取：标题描述与 logo 来自 meta 解析；logo 可能是 .ico，浏览器也能显示。
  function fetchMeta(url) {
    return fetchJSON('https://api.microlink.io/?url=' + encodeURIComponent(url) + '&meta=true').then(function (payload) {
      var d = payload && payload.data;
      if (!d || payload.status !== 'success') return {};
      return {
        title: d.title ? cleanText(d.title) : '',
        description: d.description ? cleanText(d.description) : '',
        icon: (d.logo && d.logo.url) || (d.image && d.image.url) || ''
      };
    }).catch(function () { return {}; });
  }

  function enrich(friend) {
    if (friend.__enriching) return friend.__enriching;
    var url = normalize(friend.url);
    friend.__enriching = fetchMeta(url).then(function (meta) {
      if (meta.description) friend.description = meta.description;
      if (meta.title && !friend.name) friend.name = meta.title;
      // 自动抓到的图标只在本地没有时补上；本地图标是裁好的圆角图，优先。
      if (meta.icon && !friend.icon) friend.icon = meta.icon;
    });
    return friend.__enriching;
  }

  function iconHTML(friend) {
    if (friend.icon) return '<img src="' + esc(friend.icon) + '" alt="' + esc(friend.name) + ' 图标" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.closest(\'.friend-icon\').classList.add(\'icon-failed\')">';
    return '<span class="friend-icon-fallback" aria-hidden="true">' + esc(String(friend.name || hostOf(friend.url) || '?').trim().charAt(0).toUpperCase()) + '</span>';
  }
  function descHTML(friend) {
    return esc(friend.description || ('访问 ' + hostOf(friend.url) + ' 了解更多'));
  }
  function cardHTML(friend, index) {
    return '<article class="friend-card" data-friend-index="' + index + '">' +
      '<a class="friend-card-link" href="' + esc(normalize(friend.url)) + '" target="_blank" rel="noopener">' +
        '<span class="friend-icon">' + iconHTML(friend) + '</span>' +
        '<span class="friend-body">' +
          '<strong class="friend-name">' + esc(friend.name) + '</strong>' +
          '<span class="friend-desc">' + descHTML(friend) + '</span>' +
          '<span class="friend-url">' + esc(hostOf(friend.url)) + '</span>' +
        '</span>' +
      '</a>' +
    '</article>';
  }
  function refreshCard(grid, friend, index) {
    var card = grid.querySelector('[data-friend-index="' + index + '"]');
    if (!card) return;
    var iconBox = card.querySelector('.friend-icon');
    if (iconBox && !iconBox.querySelector('img') && friend.icon) iconBox.innerHTML = iconHTML(friend);
    var nameEl = card.querySelector('.friend-name');
    if (nameEl) nameEl.textContent = friend.name;
    var descEl = card.querySelector('.friend-desc');
    if (descEl) descEl.textContent = friend.description || ('访问 ' + hostOf(friend.url) + ' 了解更多');
  }
  function mountCards(grid) {
    if (!grid || grid.dataset.friendsReady) return;
    grid.dataset.friendsReady = '1';
    grid.innerHTML = FRIENDS.map(cardHTML).join('');
    FRIENDS.forEach(function (friend, index) {
      enrich(friend).then(function () { refreshCard(grid, friend, index); });
    });
  }

  /* ---------- 页脚：由 SITE_FRIENDS 渲染友链；超过 3 个时横向滚动（自动，悬停/聚焦暂停） ---------- */
  /* 每个名字后面都带一个分隔符：滚动时 track 会被复制一份，末尾若没有「|」，
     接缝处（最后一个友链 → 第一个「科创」）就会缺分隔符。 */
  /* 英文页脚里的友链用短名，避免英文名变长后页脚换行；完整名字仍在友链页卡片上显示。 */
  var FOOTER_SHORT_EN = {
    '科创': 'KeChuang',
    'Varen-AI-CAD': 'Varen-AI-CAD',
    '星尘实验室': 'Stardust',
    'Casear的技术栈': 'Casear',
    'Vei Blog': 'Vei Blog',
    '魏文超\'s Blog': 'Wei Wenchao',
    '思迈时光': 'SDSML',
    'Davidの3号基地': 'David 03'
  };
  function footerLinksHTML() {
    return FRIENDS.map(function (friend) {
      var shortEn = FOOTER_SHORT_EN[friend.name] || '';
      return '<a class="footer-friend" data-friend data-en-short="' + esc(shortEn) + '" href="' + esc(normalize(friend.url)) + '" target="_blank" rel="noopener">' + esc(friend.name) + '</a>' +
        '<span class="footer-sep" aria-hidden="true"> | </span>';
    }).join('');
  }
  function setupFooter() {
    document.querySelectorAll('.footer-links[data-footer-friends]').forEach(function (box) {
      var track = box.querySelector('.footer-links-track');
      // 静态 HTML 里保留 3 个兜底链接（无 JS 也能用）；有 JS 时以数据为准重新渲染。
      if (track && FRIENDS.length && !track.dataset.rendered) {
        track.innerHTML = footerLinksHTML();
        track.dataset.rendered = '1';
      }
      var count = FRIENDS.length || (track ? track.querySelectorAll('a.footer-friend').length : box.querySelectorAll('a.footer-friend').length);
      if (count <= 3) return;
      box.classList.add('is-marquee');
      if (!track || track.dataset.marqueeReady) return;
      track.dataset.marqueeReady = '1';
      // 复制一份内容做无缝循环；副本对读屏和 Tab 不可见。
      Array.prototype.slice.call(track.children).forEach(function (node) {
        var clone = node.cloneNode(true);
        clone.setAttribute('aria-hidden', 'true');
        clone.querySelectorAll('a').forEach(function (a) { a.tabIndex = -1; });
        track.appendChild(clone);
      });
      var paused = false, offset = 0, last = 0, raf = 0;
      var viewport = box.querySelector('.footer-links-marquee') || box;
      var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
      var canHover = window.matchMedia && window.matchMedia('(hover: hover)');
      function frame(time) {
        raf = requestAnimationFrame(frame);
        if (paused || document.hidden || !last) { last = time; return; }
        var delta = Math.min(64, time - last); last = time;
        var half = track.scrollWidth / 2;
        if (half > 0) {
          offset = (offset + delta * 0.03) % half;
          track.style.transform = 'translate3d(' + (-offset) + 'px,0,0)';
        }
      }
      function canScroll() {
        var half = track.scrollWidth / 2;
        return half > 0 && half > viewport.clientWidth + 1;
      }
      function start() {
        if (raf) return;
        if (!canScroll()) return;
        if (reduced && reduced.matches) return;
        last = 0;
        raf = requestAnimationFrame(frame);
      }
      function restart() {
        cancelAnimationFrame(raf); raf = 0; last = 0;
        start();
      }
      // 只有真正支持悬停的设备才因悬停暂停；触屏点击/聚焦后不会把滚动锁死。
      box.addEventListener('mouseenter', function () { if (!canHover || canHover.matches) paused = true; });
      box.addEventListener('mouseleave', function () { paused = false; });
      box.addEventListener('focusin', function () { if (!canHover || canHover.matches) paused = true; });
      box.addEventListener('focusout', function () { paused = false; });
      window.addEventListener('resize', function () {
        cancelAnimationFrame(raf); raf = 0; last = 0; offset = 0; track.style.transform = '';
        start();
      });
      // 页面切走再回来 / 从 bfcache 恢复时重置时间基准并续上动画。
      document.addEventListener('visibilitychange', function () {
        if (document.hidden) { last = 0; } else { restart(); }
      });
      window.addEventListener('pageshow', function () { restart(); });
      start();
    });
  }

  function setupFriendsPage() {
    var grid = document.getElementById('friendsGrid');
    if (grid) {
      mountCards(grid);
      var meta = document.getElementById('friendsMeta');
      if (meta) meta.textContent = '共 ' + FRIENDS.length + ' 个站点 · 点击卡片访问';
    }
  }

  window.BlogFriends = { list: FRIENDS };

  function ready() { setupFriendsPage(); setupFooter(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready);
  else ready();
})();
