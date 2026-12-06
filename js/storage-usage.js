/* 管理员账号中心「网站存储」页：读取 data/storage-usage.json（由 CI 每 5 分钟生成），
   渲染各 Supabase 项目/存储桶的占用，并按规则自动生成建议。
   纯函数（computeSuggestions/fmtBytes/pct）可离线单测；浏览器里自动初始化。 */
(function () {
  'use strict';
  var DEFAULT_LIMIT = 1073741824;
  var MB = 1048576;

  function fmtBytes(n) {
    n = Number(n) || 0;
    if (n >= 1073741824) return (n / 1073741824).toFixed(2) + ' GB';
    if (n >= MB) return (n / MB).toFixed(1) + ' MB';
    if (n >= 1024) return (n / 1024).toFixed(0) + ' KB';
    return n + ' B';
  }
  function pct(used, limit) { return limit ? Math.round(100 * (Number(used) || 0) / limit) : 0; }

  /* 建议规则（按严重度排序输出）：
     - 任一项目 ≥80%：danger，建议清理/扩容
     - 任一项目 ≥50%：warn
     - 主项目仍存有公开副本：warn（公开图片应只由媒体项目承载）
     - 单个文件 >15MB：info，视频建议外链 B 站
     - 全部健康：一条 ok */
  function computeSuggestions(usage) {
    var out = [];
    if (!usage || !Array.isArray(usage.projects) || !usage.projects.length) return out;
    var limit = usage.storage_limit_bytes || DEFAULT_LIMIT;
    var roleName = { main: '主项目', media: '媒体项目' };
    usage.projects.forEach(function (p, index) {
      var label = (roleName[p.role] || ('项目 ' + (index + 1))) + ' ' + String(p.ref || '').slice(0, 8);
      var percent = pct(p.total_bytes, limit);
      if (percent >= 80) out.push({ level: 'danger', text: label + ' 存储已用 ' + percent + '%（剩余 ' + fmtBytes(limit - (Number(p.total_bytes) || 0)) + '），建议清理大文件或升级套餐。' });
      else if (percent >= 50) out.push({ level: 'warn', text: label + ' 存储已用 ' + percent + '%（' + fmtBytes(p.total_bytes) + '），请留意增长。' });
      var pub = (p.buckets || []).filter(function (b) { return b.name === 'published-media'; })[0];
      if (p.role === 'main' && pub && pub.bytes > 0) out.push({ level: 'warn', text: '主项目仍存有公开副本（' + fmtBytes(pub.bytes) + '）。公开图片应只由媒体项目承载，建议清理主项目 published-media。' });
      (p.largest || []).forEach(function (f) {
        if (f.bytes > 15 * MB) out.push({ level: 'info', text: label + ' 发现大文件 ' + String(f.name).split('/').pop() + '（' + fmtBytes(f.bytes) + '）。视频建议上传到 B 站后嵌入，可大幅节省存储。' });
      });
    });
    if (!out.length) out.push({ level: 'ok', text: '存储健康，各项目占用均在安全范围。' });
    var order = { danger: 0, warn: 1, info: 2, ok: 3 };
    out.sort(function (a, b) { return (order[a.level] || 9) - (order[b.level] || 9); });
    return out;
  }

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; }

  function render(usage) {
    var limit = usage.storage_limit_bytes || DEFAULT_LIMIT;
    var projects = usage.projects || [];
    var summary = $('storageSummary');
    if (summary) {
      summary.replaceChildren();
      var totalBytes = projects.reduce(function (s, p) { return s + (Number(p.total_bytes) || 0); }, 0);
      var totalLimit = limit * projects.length;
      summary.appendChild(el('p', '', '总计 ' + fmtBytes(totalBytes) + ' / ' + fmtBytes(totalLimit) + '（' + pct(totalBytes, totalLimit) + '%）· 覆盖 ' + projects.length + ' 个 Supabase 项目 · 数据每 5 分钟自动更新'));
    }
    var sug = $('storageSuggestions');
    if (sug) {
      sug.replaceChildren();
      computeSuggestions(usage).forEach(function (s) {
        var cls = s.level === 'danger' || s.level === 'warn' ? 'err' : s.level === 'ok' ? 'ok' : '';
        var prefix = s.level === 'danger' ? '⚠ ' : s.level === 'warn' ? '• ' : s.level === 'info' ? '💡 ' : '✓ ';
        sug.appendChild(el('p', 'status-line ' + cls, prefix + s.text));
      });
    }
    var box = $('storageProjects');
    if (box) {
      box.replaceChildren();
      projects.forEach(function (p) {
        var percent = pct(p.total_bytes, limit);
        var card = el('div', 'admin-card storage-project');
        card.appendChild(el('h3', '', (p.role === 'main' ? '主项目 ' : '媒体项目 ') + String(p.ref || '').slice(0, 16) + ' · ' + fmtBytes(p.total_bytes) + ' / ' + fmtBytes(limit) + '（' + percent + '%）· ' + (p.object_count || 0) + ' 个对象'));
        (p.buckets || []).forEach(function (b) {
          card.appendChild(el('p', 'muted', ' ' + b.name + '：' + (b.error ? '读取失败（' + b.error + '）' : fmtBytes(b.bytes) + ' · ' + b.objects + ' 个')));
        });
        box.appendChild(card);
      });
    }
    var upd = $('storageUpdated');
    if (upd) upd.textContent = usage.generated_at ? '报告生成于 ' + new Date(usage.generated_at).toLocaleString('zh-CN') : '';
  }

  async function load() {
    var status = $('storageStatus');
    try {
      var res = await fetch('data/storage-usage.json?ts=' + Date.now(), { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      render(await res.json());
      if (status) { status.textContent = ''; status.className = 'status-line'; }
    } catch (error) {
      if (status) { status.textContent = '存储报告暂不可用：' + error.message + '（报告由 CI 每 5 分钟生成，稍后重试）'; status.className = 'status-line err'; }
    }
  }

  function init() {
    if (!$('storage')) return;
    var btn = $('storageRefresh');
    if (btn) btn.addEventListener('click', function () { load(); });
    load();
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = { computeSuggestions: computeSuggestions, fmtBytes: fmtBytes, pct: pct, render: render, load: load };
  } else if (typeof document !== 'undefined') {
    window.StorageUsage = { load: load, render: render, computeSuggestions: computeSuggestions };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
  }
})();
