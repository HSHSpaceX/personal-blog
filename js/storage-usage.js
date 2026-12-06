/* 管理员账号中心「网站存储」页：
   - 默认渲染 CI 每数小时生成的 data/storage-usage.json（含进度条可视化 + 自动建议）。
   - 「刷新」按钮尝试经 /api/storage-usage（Cloudflare Function）直查 Supabase 得到实时数据；
     未在 Cloudflare 配置密钥或调用失败时，自动回退到已提交报告并提示。
   纯函数（computeSuggestions/fmtBytes/pct/barPercent）可离线单测；浏览器里自动初始化。 */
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
  function barPercent(used, limit) { return Math.max(0, Math.min(100, pct(used, limit))); }

  /* 建议规则（按严重度排序）：≥80% danger、≥50% warn、主项目存公开副本 warn、>15MB 大文件 info、否则 ok。 */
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

  /* 进度条：绿 <50%、黄 50–79%、红 ≥80%。 */
  function bar(percent) {
    var wrap = el('div', 'storage-bar');
    wrap.setAttribute('role', 'progressbar');
    wrap.setAttribute('aria-valuemin', '0'); wrap.setAttribute('aria-valuemax', '100'); wrap.setAttribute('aria-valuenow', String(percent));
    var fill = el('div', 'storage-bar-fill' + (percent >= 80 ? ' danger' : percent >= 50 ? ' warn' : ''));
    fill.style.width = barPercent(percent, 100) + '%';
    wrap.appendChild(fill);
    return wrap;
  }

  function render(usage) {
    var limit = usage.storage_limit_bytes || DEFAULT_LIMIT;
    var projects = usage.projects || [];
    var totalBytes = projects.reduce(function (s, p) { return s + (Number(p.total_bytes) || 0); }, 0);
    var totalLimit = limit * projects.length;
    var totalPct = pct(totalBytes, totalLimit);

    var summary = $('storageSummary');
    if (summary) {
      summary.replaceChildren();
      summary.appendChild(el('p', '', '总计 ' + fmtBytes(totalBytes) + ' / ' + fmtBytes(totalLimit) + '（' + totalPct + '%）· 覆盖 ' + projects.length + ' 个 Supabase 项目'));
      summary.appendChild(bar(totalPct));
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
        card.appendChild(bar(percent));
        (p.buckets || []).forEach(function (b) {
          card.appendChild(el('p', 'muted', ' ' + b.name + '：' + (b.error ? '读取失败（' + b.error + '）' : fmtBytes(b.bytes) + ' · ' + b.objects + ' 个')));
        });
        box.appendChild(card);
      });
    }
    var upd = $('storageUpdated');
    if (upd) upd.textContent = (usage.live ? '实时数据 · ' : '报告生成于 ') + (usage.generated_at ? new Date(usage.generated_at).toLocaleString('zh-CN') : '');
  }

  function setStatus(text, kind) { var s = $('storageStatus'); if (s) { s.textContent = text || ''; s.className = 'status-line' + (kind ? ' ' + kind : ''); } }

  /* 已提交报告（CI 生成，静态、无需登录）。 */
  async function loadCommitted() {
    try {
      var res = await fetch('data/storage-usage.json?ts=' + Date.now(), { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      render(await res.json());
      return true;
    } catch (error) {
      setStatus('存储报告暂不可用：' + error.message + '（报告由 CI 定期生成，稍后重试）', 'err');
      return false;
    }
  }

  /* 实时查询（Cloudflare Function 直查 Supabase）。需要管理员会话；失败回退已提交报告。 */
  async function loadLive() {
    var auth = window.BlogAuth;
    if (!auth || !auth.user() || !auth.isAdmin()) { setStatus('请管理员登录后刷新实时数据。', 'err'); return loadCommitted(); }
    setStatus('正在查询实时存储…');
    try {
      var sessionResult = await auth.client().auth.getSession();
      var session = sessionResult && sessionResult.data ? sessionResult.data.session : null;
      if (!session || !session.access_token) { setStatus('登录已过期，请重新登录后刷新。', 'err'); return loadCommitted(); }
      var res = await fetch('/api/storage-usage', {
        method: 'POST', headers: { Authorization: 'Bearer ' + session.access_token }, redirect: 'error', signal: AbortSignal.timeout(25000)
      });
      if (res.ok) {
        var usage = await res.json();
        if (usage && Array.isArray(usage.projects) && usage.projects.length) { render(usage); setStatus(''); return; }
      }
      var body = await res.json().catch(function () { return {}; });
      if (body && body.code === 'storage_not_configured') { setStatus('实时刷新尚未在 Cloudflare 配置密钥，当前显示最近一次 CI 报告。', 'err'); }
      else if (body && body.code === 'admin_required') { setStatus('此账号没有查看存储的权限。', 'err'); }
      else { setStatus('实时刷新失败（' + (body && body.code ? body.code : 'HTTP ' + res.status) + '），显示最近一次 CI 报告。', 'err'); }
    } catch (error) {
      setStatus('实时刷新未完成（' + error.message + '），显示最近一次 CI 报告。', 'err');
    }
    return loadCommitted();
  }

  function init() {
    if (!$('storage')) return;
    var btn = $('storageRefresh');
    if (btn) btn.addEventListener('click', function () { btn.disabled = true; loadLive().finally(function () { btn.disabled = false; }); });
    loadCommitted();
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = { computeSuggestions: computeSuggestions, fmtBytes: fmtBytes, pct: pct, barPercent: barPercent, render: render };
  } else if (typeof document !== 'undefined') {
    window.StorageUsage = { load: loadCommitted, loadLive: loadLive, render: render, computeSuggestions: computeSuggestions };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
  }
})();
