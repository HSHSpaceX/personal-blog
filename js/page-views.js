/* 页面访问量：归档/分类/文章/动态/画廊页自动上报并展示。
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
    if (/\/moments(?:\.html)?$/.test(path)) return 'moments';
    if (/\/gallery(?:\.html)?$/.test(path)) return 'gallery';
    return null;
  }
  function show(count) {
    root.document.querySelectorAll('[data-page-views]').forEach(function (el) {
      el.textContent = String(count);
      el.hidden = false;
    });
    root.document.querySelectorAll('[data-page-views-chip]').forEach(function (el) {
      el.hidden = false;
    });
  }
  function init() {
    var key = pageKey();
    var config = root.BlogConfig;
    if (!key || !config || !config.SUPABASE_URL || !root.fetch) return;
    root.fetch(config.SUPABASE_URL + '/rest/v1/rpc/page_view_hit', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: config.SUPABASE_PUBLISHABLE_KEY,
        Authorization: 'Bearer ' + config.SUPABASE_PUBLISHABLE_KEY
      },
      body: JSON.stringify({ p_key: key })
    }).then(function (res) { return res.ok ? res.json() : null; })
      .then(function (value) { if (typeof value === 'number') show(value); })
      .catch(function () { /* 迁移未执行或网络异常时保持隐藏 */ });
  }
  if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', init);
  else init();
})(typeof window === 'object' ? window : globalThis);