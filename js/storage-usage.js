(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var generation = 0, latestRead = 0, owner = '', loading = false, submitting = false, registryReady = false;
  var kinds = {'community-assets': '个人素材', 'published-media': '发布副本'};

  function Storage_FormatBytes(bytes) {
    if (!Number.isSafeInteger(bytes) || bytes < 0) return '用量未知';
    if (bytes >= 1000000000) return (bytes / 1000000000).toFixed(2) + ' GB';
    if (bytes >= 1000000) return (bytes / 1000000).toFixed(2) + ' MB';
    if (bytes >= 1000) return (bytes / 1000).toFixed(1) + ' KB';
    return bytes + ' B';
  }
  function Storage_Element(tag, text, css) {
    var node = document.createElement(tag);
    node.textContent = text;
    if (css) node.className = css;
    return node;
  }
  function Storage_Status(id, text, kind) {
    var node = $(id);
    node.textContent = text;
    node.className = 'status-line' + (kind ? ' ' + kind : '');
  }
  function Storage_Identity() {
    var auth = window.BlogAuth;
    return !$('storage').hidden && auth && auth.isAdmin() ? auth.user()?.id || '' : '';
  }
  function Storage_Current(ticket) { return ticket === generation && owner && owner === Storage_Identity(); }
  function Storage_Canonical() { return new URL(window.BlogConfig.SITE_BASE_URL).origin === location.origin; }
  function Storage_Controls() {
    $('storageProjectFields').disabled = !owner || !registryReady || loading || submitting || !Storage_Canonical();
    $('storageRefresh').disabled = !owner || loading || submitting || !Storage_Canonical();
  }

  function Storage_RenderLive(rows) {
    var list = $('storageLive');
    list.replaceChildren();
    Object.keys(kinds).forEach(function (kind) {
      var card = Storage_Element('article', '', 'admin-card storage-project');
      card.appendChild(Storage_Element('h3', kinds[kind] + ' · ' + kind));
      var projects = rows.filter(function (project) { return project.kind === kind; })
        .sort(function (a, b) { return Number(b.active) - Number(a.active); });
      projects.forEach(function (project) {
        var valid = !project.error && Number.isSafeInteger(project.usedBytes) && Number.isSafeInteger(project.objectCount);
        if (project.legacyRoute) card.appendChild(Storage_Element('p', '当前发布目的地沿用发布工作流配置。', 'muted'));
        var label = project.legacyRoute ? '主项目存储桶' : project.active ? '当前写入' : '历史项目';
        var title = label + ' · ' + project.projectRef;
        card.appendChild(Storage_Element('h4', title));
        var measured = valid ? Storage_FormatBytes(project.usedBytes) + ' · ' + project.usedBytes.toLocaleString('zh-CN') + ' 字节 · ' + project.objectCount + ' 个文件' : '暂未读到此桶用量，请刷新重试。';
        if (project.error === 'provider_restricted') measured = 'Supabase 已限制此项目的请求，请查看组织用量和账单通知。';
        card.appendChild(Storage_Element('p', measured));
        if (valid && project.checkedAt) card.appendChild(Storage_Element('p', '读取于 ' + new Date(project.checkedAt).toLocaleString('zh-CN'), 'muted'));
      });
      if (!projects.length) card.appendChild(Storage_Element('p', '暂无项目。', 'muted'));
      list.appendChild(card);
    });
  }

  async function Storage_Load(force) {
    if ((loading && force !== true) || !Storage_Current(generation) || !Storage_Canonical()) return;
    var ticket = generation, read = ++latestRead;
    loading = true;
    Storage_Controls();
    Storage_Status('storageStatus', '正在读取各存储桶用量…');
    try {
      var report = await window.CommunityStorage.request({action:'projects'});
      if (!Storage_Current(ticket) || read !== latestRead) return;
      if (!Array.isArray(report.projects) || !report.projects.length) throw Error('Invalid report');
      Storage_RenderLive(report.projects);
      registryReady = true;
      if (report.projects.some(function (row) { return row.error; })) {
        Storage_Status('storageStatus', '部分存储桶无法读取，可参考下方带日期的每日快照。', 'err');
        $('storageSnapshot').open = true;
        return;
      }
      Storage_Status('storageStatus', '用量按存储桶统计。套餐额度与本月流量可在 Supabase 组织的 Usage 页面查看。');
    } catch (error) {
      if (!Storage_Current(ticket) || read !== latestRead) return;
      registryReady = false;
      $('storageProjectSecret').value = '';
      $('storageLive').replaceChildren();
      var reason = window.CommunityStorage.adminMessage?.(error) || '暂未读到最新用量，请稍后刷新。';
      Storage_Status('storageStatus', reason + '下方每日快照仅供参考。刷新用量并读到项目清单后，才可添加项目。', 'err');
      $('storageSnapshot').open = true;
    } finally {
      if (Storage_Current(ticket) && read === latestRead) { loading = false; Storage_Controls(); }
    }
  }

  async function Storage_Register(event) {
    event.preventDefault();
    if (submitting || loading || !registryReady || !Storage_Current(generation) || !Storage_Canonical()) {
      $('storageProjectSecret').value = '';
      return;
    }
    var ref = $('storageProjectRef').value.trim(), kind = $('storageProjectKind').value;
    if (!Object.hasOwn(kinds, kind) || !/^[a-z0-9]{20}$/.test(ref) || !$('storageProjectSecret').value.trim()) {
      Storage_Status('storageRegisterStatus', '请填写项目编号及该项目的服务端密钥。', 'err');
      return;
    }
    var ticket = generation, payload = {action:'register', kind:kind, projectRef:ref, secret:$('storageProjectSecret').value.trim()};
    $('storageProjectSecret').value = '';
    submitting = true;
    Storage_Controls();
    Storage_Status('storageRegisterStatus', '正在验证项目和存储桶…');
    try {
      await window.CommunityStorage.request(payload);
      if (!Storage_Current(ticket)) return;
      $('storageProjectRef').value = '';
      Storage_Status('storageRegisterStatus', kinds[kind] + '已启用项目 ' + ref + '。', 'ok');
      await Storage_Load(true);
    } catch (error) {
      if (!Storage_Current(ticket)) return;
      var reason = window.CommunityStorage.adminMessage?.(error) || '请先刷新用量，确认当前写入项目后再重试。';
      Storage_Status('storageRegisterStatus', '未确认启用。' + reason, 'err');
    } finally {
      payload.secret = '';
      if (Storage_Current(ticket)) { submitting = false; Storage_Controls(); }
    }
  }

  async function Storage_LoadSnapshot() {
    if (!$('storageSnapshot').open || !Storage_Current(generation)) return;
    var ticket = generation;
    try {
      var res = await fetch('data/storage-usage.json', {cache:'no-store', credentials:'omit'});
      if (!res.ok) throw Error('Snapshot unavailable');
      var report = await res.json();
      if (!Storage_Current(ticket)) return;
      var projects = report.projects;
      $('storageUpdated').textContent = '快照生成于 ' + new Date(report.generated_at).toLocaleString('zh-CN');
      $('storageProjects').replaceChildren();
      projects.forEach(function (p) {
        var card = Storage_Element('article', '', 'admin-card storage-project');
        card.appendChild(Storage_Element('h3', (p.role === 'main' ? '主项目 ' : '媒体项目 ') + p.ref));
        p.buckets.forEach(function (b) {
          var note = b.error ? '读取失败' : Storage_FormatBytes(b.bytes) + ' · ' + b.objects + ' 个文件' +
            (b.unknown_size ? '（' + b.unknown_size + ' 个文件大小未知）' : '');
          card.appendChild(Storage_Element('p', b.name + ' · ' + note, 'muted'));
        });
        $('storageProjects').appendChild(card);
      });
      $('storageSummary').textContent = '已统计文件 ' + Storage_FormatBytes(report.totals.bytes) + '，覆盖 ' + projects.length + ' 个项目。';
      if (report.registry_read !== true) $('storageSummary').append(' 这份快照仅包含工作流已配置的项目。');
    } catch (error) {
      if (Storage_Current(ticket)) $('storageUpdated').textContent = '每日快照暂不可用。';
    }
  }

  function Storage_UpdateSession() {
    var next = Storage_Identity();
    if (next === owner) return;
    generation++;
    owner = next;
    loading = false;
    submitting = false;
    registryReady = false;
    $('storageProjectForm').reset();
    $('storageProjectSecret').value = '';
    $('storageSnapshot').open = false;
    ['storageLive','storageProjects','storageUpdated','storageSummary','storageStatus','storageRegisterStatus','storageOriginHint']
      .forEach(function (id) { $(id).replaceChildren(); });
    Storage_Controls();
    if (!owner) return;
    var hint = $('storageOriginHint');
    hint.hidden = Storage_Canonical();
    if (!hint.hidden) {
      var link = Storage_Element('a', '前往正式站点管理存储');
      link.href = new URL('account.html#storage', window.BlogConfig.SITE_BASE_URL).href;
      hint.appendChild(link);
    } else {
      Storage_Load();
    }
  }

  function Storage_Init() {
    if (!$('storageProjectForm')) return;
    $('storageProjectForm').addEventListener('submit', Storage_Register);
    $('storageRefresh').addEventListener('click', Storage_Load);
    $('storageSnapshot').addEventListener('toggle', Storage_LoadSnapshot);
    document.addEventListener('blog-auth-change', Storage_UpdateSession);
    window.addEventListener('workspace-route-change', Storage_UpdateSession);
    window.addEventListener('pagehide', function () { $('storageProjectSecret').value = ''; });
    Storage_UpdateSession();
  }

  if (typeof module === 'object' && module.exports) module.exports = {fmtBytes:Storage_FormatBytes};
  else if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', Storage_Init);
  else Storage_Init();
})();
