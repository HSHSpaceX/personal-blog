/* 页面访问量：归档/分类/文章/动态/画廊页自动上报并展示。
   动态页按每条动态单独计数（监听 moments-feed-render 事件）。
   后端未就绪（迁移未执行）时静默隐藏数字，不影响页面其余部分。 */
(function (root) {
  'use strict';
  function pageKey() {
    var path = root.location.pathname;
    var params = new URLSearchParams(root.location.search);
    if (/\/archive(?:\.html)?$/.test(path)) {
      var category = params.get('category');
      var tag = params.get('tag');
      if (category) return 'archive:category:' + category;
      if (tag) return 'archive:tag:' + tag;
      return 'archive';
    }
    var post = /\/posts\/([^/]+)\.html$/.exec(path);
    if (post) return 'post:' + post[1];
    if (/\/gallery(?:\.html)?$/.test(path)) return 'gallery';
    return null;
  }
  function hit(key) {
    var config = root.BlogConfig;
    if (!config || !config.SUPABASE_URL || !root.fetch) return Promise.resolve(null);
    return root.fetch(config.SUPABASE_URL + '/rest/v1/rpc/page_view_hit', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: config.SUPABASE_PUBLISHABLE_KEY,
        Authorization: 'Bearer ' + config.SUPABASE_PUBLISHABLE_KEY
      },
      body: JSON.stringify({ p_key: key })
    }).then(function (res) { return res.ok ? res.json() : null; })
      .then(function (value) { return typeof value === 'number' ? value : null; })
      .catch(function () { return null; });
  }
  function showPageCount(count) {
    root.document.querySelectorAll('[data-page-views]').forEach(function (el) {
      el.textContent = String(count);
      el.hidden = false;
    });
    root.document.querySelectorAll('[data-page-views-chip]').forEach(function (el) {
      el.hidden = false;
    });
  }
  /* 动态页：每条动态一个计数芯片。 */
  function reportMoments() {
    root.document.querySelectorAll('[data-moment-views]').forEach(function (el) {
      if (el.dataset.momentViewReported) return;
      el.dataset.momentViewReported = '1';
      hit('moment:' + el.getAttribute('data-moment-views')).then(function (n) {
        if (typeof n !== 'number') return;
        var count = el.querySelector('[data-moment-view-count]');
        if (count) count.textContent = String(n);
        el.hidden = false;
      });
    });
  }
  function init() {
    root.document.addEventListener('moments-feed-render', reportMoments);
    reportMoments();
    var key = pageKey();
    if (!key) return;
    hit(key).then(function (n) { if (typeof n === 'number') showPageCount(n); });
  }
  root.PageViews = { hit: hit, reportMoments: reportMoments };
  if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', init);
  else init();
})(typeof window === 'object' ? window : globalThis);