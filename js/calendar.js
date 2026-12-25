/*
 * 订阅日历（RSS → 设备日历）
 * 页脚的「订阅日历」按钮打开弹层，点一下即可把 feed.ics 加入系统日历：
 * Apple 设备走 webcal:// 一键订阅（日历自动刷新），其它设备复制 https 链接后在
 * Google / Outlook / 其它日历应用里「通过网址添加」。纯静态站，无需后端。
 */
(function () {
  'use strict';

  var SITE_URL = (window.BlogConfig && window.BlogConfig.SITE_BASE_URL) || (location.origin + '/');
  var FEED_PATH = 'feed.ics';
  var ICS_URL = new URL(FEED_PATH, SITE_URL).href;
  var WEBCAL_URL = ICS_URL.replace(/^https?:/, 'webcal:');
  var GOOGLE_URL = 'https://calendar.google.com/calendar/r?cid=' + encodeURIComponent(WEBCAL_URL);

  var ua = navigator.userAgent || '';
  var isIOS = /iPad|iPhone|iPod/.test(ua) || (ua.indexOf('Mac') > -1 && navigator.maxTouchPoints > 1);
  var isMac = /Macintosh/.test(ua) && !isIOS;
  var isAndroid = /Android/.test(ua);
  var isApple = isIOS || isMac;

  var overlay = null;

  function icon(kind) {
    var icons = {
      calendar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>',
      copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
      rss: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 11a9 9 0 0 1 9 9"/><path d="M4 4a16 16 0 0 1 16 16"/><circle cx="5" cy="19" r="1"/></svg>',
      close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>'
    };
    return icons[kind] || '';
  }

  function build() {
    if (overlay) return;
    overlay = document.createElement('div');
    overlay.className = 'calendar-sheet';
    overlay.hidden = true;
    overlay.innerHTML =
      '<div class="calendar-dialog" role="dialog" aria-modal="true" aria-labelledby="calendarSheetTitle">' +
        '<button class="calendar-close" type="button" aria-label="关闭">' + icon('close') + '</button>' +
        '<h2 class="calendar-title" id="calendarSheetTitle">' + icon('calendar') + '订阅新文章日历</h2>' +
        '<p class="calendar-desc">订阅后，拾光手记每发布一篇新文章，你的设备日历里就会在当天出现一个全天提醒。日历应用会自动刷新，无需重复操作。</p>' +
        '<a class="btn calendar-primary" id="calendarSubscribe" href="' + WEBCAL_URL + '">' + icon('calendar') + '<span>加入我的日历</span></a>' +
        '<p class="calendar-hint" id="calendarHint" hidden></p>' +
        '<div class="calendar-actions">' +
          '<button class="btn calendar-ghost" type="button" id="calendarCopy">' + icon('copy') + '<span>复制订阅链接</span></button>' +
          '<a class="btn calendar-ghost" href="' + GOOGLE_URL + '" target="_blank" rel="noopener">' + icon('calendar') + '<span>Google 日历</span></a>' +
        '</div>' +
        '<p class="calendar-tip">' + (isApple
          ? 'iPhone / Mac：点「加入我的日历」后在系统日历里确认即可；也可以在日历 App 里「添加日历 → 添加订阅日历」粘贴链接。'
          : 'Android / Windows / 其它：点「加入我的日历」会下载 .ics，用日历应用打开并导入；或在日历应用的「通过网址添加」里粘贴订阅链接。') + '</p>' +
        '<p class="calendar-url" id="calendarUrl"></p>' +
        '<a class="calendar-rss" href="feed.xml" target="_blank" rel="noopener">' + icon('rss') + '<span>使用 RSS 阅读器订阅</span></a>' +
      '</div>';
    document.body.appendChild(overlay);

    overlay.querySelector('.calendar-close').addEventListener('click', close);
    overlay.addEventListener('click', function (event) { if (event.target === overlay) close(); });
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && !overlay.hidden) close();
    });

    var primary = overlay.querySelector('#calendarSubscribe');
    var copy = overlay.querySelector('#calendarCopy');
    var hint = overlay.querySelector('#calendarHint');
    var urlEl = overlay.querySelector('#calendarUrl');
    urlEl.textContent = ICS_URL;

    copy.addEventListener('click', function () {
      copyText(ICS_URL).then(function () {
        hint.hidden = false;
        hint.textContent = '已复制订阅链接，粘贴到日历应用「添加日历 → 订阅日历 → 通过网址」里即可。';
        var label = copy.querySelector('span');
        label.textContent = '已复制';
        window.setTimeout(function () { label.textContent = '复制订阅链接'; }, 1800);
      }, function () {
        hint.hidden = false;
        hint.textContent = '复制失败，请长按下方链接手动复制。';
      });
    });

    // Apple 设备用 webcal:// 直接唤起系统日历「添加订阅日历」。
    if (isApple) {
      primary.setAttribute('href', WEBCAL_URL);
    } else if (isAndroid) {
      // Android 浏览器通常不认识 webcal，优先对齐 Google 日历。
      primary.setAttribute('href', GOOGLE_URL);
      primary.setAttribute('target', '_blank');
      primary.setAttribute('rel', 'noopener');
      primary.querySelector('span').textContent = '在 Google 日历中订阅';
    } else {
      // 桌面浏览器：下载 .ics，双击用日历应用导入。
      primary.setAttribute('href', ICS_URL);
      primary.setAttribute('download', 'shiguang-calendar.ics');
    }
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).catch(function () { return fallbackCopy(text); });
    }
    return fallbackCopy(text);
  }

  function fallbackCopy(text) {
    return new Promise(function (resolve, reject) {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (error) { ok = false; }
      document.body.removeChild(ta);
      if (ok) resolve(); else reject(new Error('copy failed'));
    });
  }

  function open() {
    build();
    overlay.hidden = false;
    document.documentElement.classList.add('calendar-open');
    var first = overlay.querySelector('.calendar-primary');
    if (first) first.focus({ preventScroll: true });
  }

  function close() {
    if (!overlay) return;
    overlay.hidden = true;
    document.documentElement.classList.remove('calendar-open');
  }

  function bind() {
    document.querySelectorAll('a.footer-link[href*="feed.ics"], button.footer-link[data-calendar-subscribe], a.footer-link[href$="feed.xml"]').forEach(function (link) {
      // 只需要页脚的订阅入口，正文里其它 feed 链接保持原样。
      if (!link.closest('.footer-right')) return;
      if (link.tagName.toLowerCase() === 'a') link.setAttribute('href', '#');
      link.addEventListener('click', function (event) {
        event.preventDefault();
        open();
      });
      link.setAttribute('title', '订阅日历');
      link.setAttribute('aria-label', '订阅日历');
      link.setAttribute('role', 'button');
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bind);
  } else {
    bind();
  }

  window.BlogCalendar = { open: open, close: close, url: ICS_URL, webcal: WEBCAL_URL };
})();
