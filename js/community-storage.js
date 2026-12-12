(function () {
  'use strict';

  var auth = window.BlogAuth;
  var routeCheck = null;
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
    if (session.error || !session.data?.session?.access_token || session.data.session.user?.id !== userId || auth.user()?.id !== userId) throw Error('请重新登录。');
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
      if (code.includes('quota') || (file && response.status === 413)) throw Error('个人空间上限为 30 MB，请删除一些图片或其他素材后再上传。');
      if (code.includes('referenc') || code.includes('archive') || code.includes('publish') || response.status === 409) throw Error('素材仍被引用或发布副本尚未就绪，请查看引用后重试。');
      if (response.status === 408) throw Error('上传超时，请重新选择文件后重试。');
      if (response.status === 401) throw Error('登录已过期，请重新登录。');
      if (response.status === 403) throw Error('当前账号无权执行此操作。');
      if (payload.action === 'register') throw Error('项目添加失败，请检查项目编号、服务端密钥和存储桶设置。');
      throw Error('存储服务暂不可用，请稍后刷新重试。');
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
    request:Storage_Request, sign:Storage_SignAsset });
})();
