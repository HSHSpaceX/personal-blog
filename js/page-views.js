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
    var post = /\/posts\/([^/]+?)(?:\.html)?$/.exec(path);
    if (post) return 'post:' + post[1];
    return null;
  }
  function hit(key) {
    var config = root.BlogConfig;
    if (!config || !config.SUPABASE_URL || !root.fetch) return Promise.resolve(null);
    return root.fetch(config.SUPABASE_URL + '/rest/v1/rpc/page_view_hit', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: config.SUPABASE_PUBLISHABLE_KEY
      },
      body: JSON.stringify({ p_key: key })
    }).then(function (res) { return res.ok ? res.json() : null; })
      .then(function (value) { return typeof value === 'number' ? value : null; })
      .catch(function () { return null; });
  }
  /* 只读当前计数（不累加）：无行返回 0，后端不可用返回 null。 */
  function count(key) {
    var config = root.BlogConfig;
    if (!config || !config.SUPABASE_URL || !root.fetch) return Promise.resolve(null);
    var url = config.SUPABASE_URL + '/rest/v1/page_views?select=views&page_key=eq.' + encodeURIComponent(key) + '&limit=1';
    return root.fetch(url, {
      headers: {
        apikey: config.SUPABASE_PUBLISHABLE_KEY
      }
    }).then(function (res) { return res.ok ? res.json() : null; })
      .then(function (rows) {
        if (rows === null) return null;
        return Array.isArray(rows) && rows.length ? Number(rows[0].views) : 0;
      })
      .catch(function () { return null; });
  }
  async function Views_ReadCounts(keys) {
    var config=root.BlogConfig, result=new Map();
    if(!config?.SUPABASE_URL)throw Error('未配置访问计数。');
    var valid=keys.filter(function(key){return /^moment:[a-zA-Z0-9_-]+$/.test(key);});
    for(var start=0;start<valid.length;start+=40){
      var filter='in.('+valid.slice(start,start+40).join(',')+')';
      var response=await root.fetch(config.SUPABASE_URL+'/rest/v1/page_views?select=page_key,views&page_key='+encodeURIComponent(filter),
        {headers:{apikey:config.SUPABASE_PUBLISHABLE_KEY}});
      if(!response.ok)throw Error('浏览量暂不可用。');
      (await response.json()).forEach(function(row){result.set(row.page_key,Number(row.views));});
    }
    return result;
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
  /* 动态/画册的逐条计数由各自页面在「点开」时调用 PageViews.hit 上报。 */
  function init() {
    var key = pageKey();
    if (!key) return;
    hit(key).then(function (n) { if (typeof n === 'number') showPageCount(n); });
  }
  root.PageViews = { hit: hit, count: count, counts: Views_ReadCounts };
  if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', init);
  else init();
})(typeof window === 'object' ? window : globalThis);