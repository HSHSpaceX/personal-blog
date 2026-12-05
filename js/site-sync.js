(function () {
  'use strict';

  var auth = window.BlogAuth;
  var button = document.getElementById('siteSyncTrigger');
  var status = document.getElementById('siteSyncStatus');
  var link = document.getElementById('siteSyncRuns');
  var canonicalLink = document.getElementById('siteSyncCanonical');
  if (!auth || !button || !status || !link || !canonicalLink) return;
  if (location.origin !== new URL(canonicalLink.href).origin) {
    status.textContent = '站内同步请从正式站点发起。';
    canonicalLink.hidden = false;
    return;
  }

  var workflowUrl = link.href;
  var runsUrl = workflowUrl.slice(0, workflowUrl.indexOf('/workflows/')) + '/runs/';
  var idleLabel = button.textContent;
  var pending = false;
  var generation = 0;
  var administrator = SiteSync_AdminId();
  var errors = {
    session_required: '请重新登录管理员账号后再试。',
    admin_required: '此账号没有发起同步的权限。',
    origin_forbidden: '请从正式站点发起同步。',
    authorization_unavailable: '暂时无法核对管理员权限，请稍后再试。',
    sync_not_configured: '同步服务尚未配置，请检查站点部署的同步凭据。',
    dispatch_rejected: 'GitHub 未接受同步请求，请检查同步配置或稍后再试。',
    dispatch_unconfirmed: '暂时无法确认 GitHub 是否收到请求。请先查看工作流记录。'
  };

  function SiteSync_AdminId() {
    return auth.isAdmin() ? auth.user()?.id : undefined;
  }

  function SiteSync_SetPending(value) {
    pending = value;
    button.disabled = value || !SiteSync_AdminId();
    button.textContent = value ? '正在触发同步…' : idleLabel;
    button.setAttribute('aria-busy', String(value));
  }

  function SiteSync_UpdateAccount() {
    var next = SiteSync_AdminId();
    if (next !== administrator) {
      administrator = next;
      generation++;
      SiteSync_SetPending(false);
      status.textContent = '';
      link.href = workflowUrl;
      link.hidden = true;
    }
    button.disabled = pending || !next;
  }

  async function SiteSync_Send() {
    if (!SiteSync_AdminId() || pending) return;
    var request = ++generation;
    var current = function () { return request === generation && !!SiteSync_AdminId(); };
    SiteSync_SetPending(true);
    status.textContent = '正在请求同步…';
    link.hidden = true;
    link.href = workflowUrl;

    try {
      var sessionResult = await auth.client().auth.getSession();
      if (!current()) return;
      var session = sessionResult.data?.session;
      if (sessionResult.error || session?.user?.id !== SiteSync_AdminId() || !session.access_token) {
        status.textContent = errors.session_required;
        return;
      }
      var response = await window.fetch('/api/community-sync', {
        method: 'POST', headers: { Authorization: 'Bearer ' + session.access_token }, redirect: 'error', signal: AbortSignal.timeout(25000)
      });
      if (!current()) return;
      var result = await response.json().catch(function () { return {}; });
      if (!current()) return;
      if (response.status !== 202) {
        status.textContent = errors[result.code] || '同步服务暂不可用，请稍后再试。';
        link.hidden = result.code !== 'dispatch_unconfirmed';
        return;
      }
      var runId = result.runId;
      if (typeof runId === 'string' && /^[1-9][0-9]{0,19}$/.test(runId)) link.href = runsUrl + runId;
      link.hidden = false;
      status.textContent = 'GitHub 已接受同步请求。任务可能排队，发布进度可在工作流中查看。';
    } catch (error) {
      if (current()) {
        status.textContent = errors.dispatch_unconfirmed;
        link.hidden = false;
      }
    } finally {
      if (current()) {
        SiteSync_SetPending(false);
      }
    }
  }

  document.addEventListener('blog-auth-change', SiteSync_UpdateAccount);
  button.addEventListener('click', SiteSync_Send);
  SiteSync_UpdateAccount();
})();
