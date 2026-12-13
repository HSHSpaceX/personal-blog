(function () {
  'use strict';

  var auth = window.BlogAuth;
  var routeCheck = null;
  // Only fixed messages can reach the admin panel. Never echo a provider
  // response, which could contain credentials or private object names.
  var adminErrors = Object.freeze({
    provider_restricted: 'Supabase 已限制这个项目的请求，请查看组织用量和账单通知。',
    storage_not_configured: '站点尚未配置主项目的服务端密钥，请在 Cloudflare 检查正式环境配置。',
    storage_unavailable: '暂时无法连接存储服务，请稍后刷新用量。',
    invalid_request: '存储请求格式无效，请重新加载账号中心。',
    admin_check_unavailable: '暂时无法核实管理员权限，请稍后刷新。',
    registry_access_denied: '主项目拒绝读取存储项目清单。请核对 Cloudflare 正式环境中的 SUPABASE_SERVICE_ROLE_KEY 是否与发布工作流使用的主项目密钥一致。',
    registry_not_found: '主项目未找到存储项目表，请检查数据库迁移。',
    storage_registry_unavailable: '暂时无法读取主项目的存储项目清单，请稍后刷新。',
    registry_key_unavailable: '无法解密已登记的项目密钥。请先核对主项目原有的服务端密钥，避免重复添加。',
    session_required: '登录已过期，请重新登录。',
    admin_required: '仅管理员可以管理存储项目。',
    origin_forbidden: '请从正式站点的账号中心管理存储项目。',
    invalid_project: '项目编号或服务端密钥格式不正确，请核对后重试。',
    primary_already_registered: '主项目已登记，无需重复添加。',
    project_key_rejected: '目标项目未通过验证，请核对项目编号及其服务端密钥。',
    bucket_visibility: '存储桶配置不匹配。个人素材桶应为私有且关闭版本控制，发布副本桶应为公开。',
    bucket_unavailable: '无法创建或读取目标存储桶，请检查该项目的存储权限。'
  });
  function Storage_AdminError(code) {
    var error = new Error(adminErrors[code]);
    error.storageCode = code;
    return error;
  }
  document.addEventListener('blog-auth-change', function () { routeCheck = null; });

  async function Storage_ReadQuota() {
    var userId = auth.requireUser().id;
    var result = await auth.client().rpc('community_storage_quota');
    if (auth.user()?.id !== userId) throw Error('账号已切换，请重试。');
    if (result.error) {
      if (['PGRST202', '42883'].includes(result.error.code)) return { enabled: false };
      throw Error('暂时无法读取个人空间用量，请稍后重试。');
    }
    if (typeof result.data?.enabled !== 'boolean') throw Error('个人空间配置无效。');
    return result.data;
  }

  async function Storage_UsesGateway() {
    var now = Date.now(), userId = auth.requireUser().id;
    if (!routeCheck || routeCheck.userId !== userId || routeCheck.until < now) {
      var pending = auth.client().rpc('community_storage_gateway_enabled').then(function(result) {
        if (auth.user()?.id !== userId) throw Error('账号已切换，请重试。');
        if (['PGRST202','42883'].includes(result.error?.code)) return false;
        if (result.error || typeof result.data !== 'boolean') throw Error('暂时无法读取存储配置，请稍后再试。');
        return result.data;
      });
      routeCheck = { userId: userId, until: now + 15000, pending: pending };
    }
    return routeCheck.pending;
  }

  async function Storage_Request(payload, file, name) {
    var userId = auth.requireUser().id;
    var endpoint = new URL('/api/community-storage', window.BlogConfig.SITE_BASE_URL);
    if (endpoint.protocol !== 'https:' || (payload.action === 'register' && location.origin !== endpoint.origin)) {
      throw Error('请从正式站点的账号中心管理存储项目。');
    }
    var session = await auth.client().auth.getSession();
    if (session.error || !session.data?.session?.access_token || session.data.session.user?.id !== userId || auth.user()?.id !== userId) throw Storage_AdminError('session_required');
    if (file) {
      endpoint.searchParams.set('action', 'upload');
      endpoint.searchParams.set('name', name);
    }
    var response;
    try {
      response = await fetch(endpoint.href, {method:'POST', headers:{
        Authorization:'Bearer ' + session.data.session.access_token,
        'Content-Type': file ? file.type : 'application/json',
        ...(file ? {'X-Upload-Size':String(file.size)} : {})
      }, body: file || JSON.stringify(payload), redirect:'error', credentials:'omit', cache:'no-store'});
    } catch (error) {
      throw Error('存储请求未确认，请先刷新资源列表再重试。');
    }
    if (auth.user()?.id !== userId) throw Error('账号已切换，请重试。');
    var result = await response.json().catch(function () { return {}; });
    if (!response.ok) {
      var code = String(result.code || result.error || '').toLowerCase();
      if (response.status === 402) throw Storage_AdminError('provider_restricted');
      if (payload.action === 'projects' || payload.action === 'register') {
        if (Object.hasOwn(adminErrors, code)) throw Storage_AdminError(code);
        if (response.status === 401) throw Storage_AdminError('session_required');
        if (response.status === 403) throw Storage_AdminError('admin_required');
        throw Storage_AdminError('storage_unavailable');
      }
      if (code.includes('quota') || (file && response.status === 413)) throw Error('个人空间上限为 30 MB，请删除一些图片或其他素材后再上传。');
      if (code.includes('referenc') || code.includes('archive') || code.includes('publish') || response.status === 409) throw Error('素材仍被引用或发布副本尚未就绪，请查看引用后重试。');
      if (response.status === 408) throw Error('上传超时，请重新选择文件后重试。');
      if (response.status === 401) throw Error('登录已过期，请重新登录。');
      if (response.status === 403) throw Error('当前账号无权执行此操作。');
      throw Error('存储服务暂不可用，请稍后刷新重试。');
    }
    if (payload.action === 'register' && (result.active !== true || result.kind !== payload.kind || result.projectRef !== payload.projectRef)) {
      throw Storage_AdminError('storage_unavailable');
    }
    return result;
  }

  async function Storage_SignAsset(id) {
    var result = await Storage_Request({action:'sign', id:id});
    var url = new URL(result.url);
    if (url.protocol !== 'https:' || !/^[a-z0-9]{20}\.supabase\.co$/.test(url.hostname) ||
        url.port || url.username || url.password || !url.pathname.startsWith('/storage/v1/object/sign/')) throw Error('无效的资源预览地址。');
    var expiresAt = Number(result.expiresAt);
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) throw Error('预览已过期，请刷新。');
    return {asset:result.asset, url:url.href, expiresAt:expiresAt};
  }

  window.CommunityStorage = Object.freeze({ quota:Storage_ReadQuota, enabled:Storage_UsesGateway,
    adminMessage:function (error) { return Object.hasOwn(adminErrors, error?.storageCode) ? adminErrors[error.storageCode] : ''; },
    request:Storage_Request, sign:Storage_SignAsset });
})();
