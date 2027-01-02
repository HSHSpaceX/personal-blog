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

  /* ---------- 页脚：友链按竖列分组（每列 6 个）；一列展示完后每 5 秒向左动画滚动到下一列 ---------- */
  /* 英文页脚里的友链用短名，避免英文名变长后换行；完整名字仍在友链页卡片上显示。 */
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
  var FOOTER_COLUMN_ROWS = 6;
  var FOOTER_SCROLL_INTERVAL = 5000;

  function footerLinkHTML(friend) {
    var shortEn = FOOTER_SHORT_EN[friend.name] || '';
    return '<a class="footer-friend" data-friend data-en-short="' + esc(shortEn) + '" href="' + esc(normalize(friend.url)) + '" target="_blank" rel="noopener">' + esc(friend.name) + '</a>';
  }

  function footerColumnsHTML(list) {
    var html = '';
    for (var start = 0; start < list.length; start += FOOTER_COLUMN_ROWS) {
      html += '<div class="footer-friends-col">' + list.slice(start, start + FOOTER_COLUMN_ROWS).map(footerLinkHTML).join('') + '</div>';
    }
    return html;
  }

  function setupFooter() {
    document.querySelectorAll('.footer-friends-ticker[data-footer-friends]').forEach(function (box) {
      var track = box.querySelector('.footer-friends-track');
      if (!track) return;
      // 静态 HTML 里保留分列兜底；有 JS 时按数据重新渲染（每列 6 个）。
      if (FRIENDS.length && !track.dataset.rendered) {
        track.innerHTML = footerColumnsHTML(FRIENDS);
        track.dataset.rendered = '1';
      }
      var columns = Array.prototype.slice.call(track.children);
      var total = columns.length;
      if (!total) return;
      var firstColLinks = columns[0].querySelectorAll('.footer-friend').length;
      box.style.setProperty('--footer-friend-rows', String(Math.min(FOOTER_COLUMN_ROWS, Math.max(1, firstColLinks))));
      if (total <= 1) return;

      var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
      if (reduced && reduced.matches) {
        box.classList.add('is-expanded');
        return;
      }
      if (track.dataset.tickerReady) return;
      track.dataset.tickerReady = '1';
      box.classList.add('is-ticker');

      // 复制首列放在末尾，向左滚完最后一列后回到首列时无缝衔接。
      var clone = columns[0].cloneNode(true);
      clone.setAttribute('aria-hidden', 'true');
      Array.prototype.forEach.call(clone.querySelectorAll('a'), function (a) { a.setAttribute('tabindex', '-1'); });
      track.appendChild(clone);

      var index = 0;
      var timer = 0;
      var resetTimer = 0;
      var paused = false;
      var canHover = window.matchMedia && window.matchMedia('(hover: hover)');
      function columnWidth() {
        return box.clientWidth;
      }
      function reset(instant) {
        index = 0;
        if (instant) {
          track.style.transition = 'none';
          track.style.transform = 'translate3d(0,0,0)';
          void track.offsetWidth;
        }
      }
      function advance() {
        if (paused || document.hidden) return;
        var w = columnWidth();
        if (!w) return;
        index += 1;
        track.style.transition = 'transform .6s cubic-bezier(.4, 0, .2, 1)';
        track.style.transform = 'translate3d(' + (-(index * w)) + 'px,0,0)';
        if (index >= total) {
          window.clearTimeout(resetTimer);
          resetTimer = window.setTimeout(function () { reset(true); }, 640);
        }
      }
      function start() {
        if (timer) return;
        timer = window.setInterval(advance, FOOTER_SCROLL_INTERVAL);
      }
      function stop() {
        if (timer) { window.clearInterval(timer); timer = 0; }
        window.clearTimeout(resetTimer);
      }
      // 只有真正支持悬停的设备才因悬停暂停；触屏点击/聚焦后不会把滚动锁死。
      box.addEventListener('mouseenter', function () { if (!canHover || canHover.matches) paused = true; });
      box.addEventListener('mouseleave', function () { paused = false; });
      box.addEventListener('focusin', function () { if (!canHover || canHover.matches) paused = true; });
      box.addEventListener('focusout', function () { paused = false; });
      window.addEventListener('resize', function () {
        stop();
        reset(true);
        if (!(reduced && reduced.matches)) start();
      });
      document.addEventListener('visibilitychange', function () {
        if (document.hidden) { stop(); }
        else if (!(reduced && reduced.matches)) { stop(); reset(true); start(); }
      });
      window.addEventListener('pageshow', function (event) {
        if (!event.persisted) return;
        stop(); reset(true);
        if (!(reduced && reduced.matches)) start();
      });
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
