(function () {
  'use strict';
  var config = window.BlogConfig || {};
  /* 并存规则：账号重定向跟随当前域名。规范域与配置声明的镜像基址都有效，
     在任一域名下访问，登录/重置密码都在当前域名内完成回跳。 */
  function Auth_RedirectBase() {
    var base = config.SITE_BASE_URL;
    var here = location.origin + location.pathname;
    (config.SITE_MIRROR_BASE_URLS || []).forEach(function (mirror) {
      if (mirror && here.indexOf(mirror) === 0) base = mirror;
    });
    return base;
  }
  var client = null;
  var publicClient = null;
  var user = null;
  var role = 'guest';
  var loading = null;
  var refreshing = null;
  var refreshingToken = null;
  var verifiedToken = null;
  var verifiedAt = 0;
  var identityAnnounced = false;
  var verificationFailure = null;
  var revision = 0;
  var signedOut = false;
  var verifiedVisitor = null;
  var visitAttempt = null;
  var incomingAuthType = new URLSearchParams(location.hash.slice(1)).get('type');
  try { localStorage.removeItem('blog-auth'); } catch (e) { /* old local-only login */ }
  function configured() { return !!(config.SUPABASE_URL && config.SUPABASE_PUBLISHABLE_KEY); }
  function notify() {
    identityAnnounced = true;
    document.dispatchEvent(new CustomEvent('blog-auth-change', { detail: { user: user, role: role } }));
  }
  function check(result) { if (result.error) throw result.error; return result.data; }
  function requireClient() { if (!client) throw new Error('Supabase 尚未配置或 SDK 不可用。'); return client; }
  function Auth_PublicClient() {
    requireClient();
    if (!publicClient) {
      publicClient = window.supabase.createClient(config.SUPABASE_URL, config.SUPABASE_PUBLISHABLE_KEY, {
        accessToken: async function () { return null; }
      });
    }
    return publicClient;
  }
  function requireUser() { if (!user) throw new Error('请先登录。'); return user; }

  function Auth_ClearSiteVisitor() {
    verifiedVisitor = null;
    visitAttempt = null;
    verifiedToken = null;
  }

  function Auth_DiscardIdentity() {
    revision++;
    verificationFailure = null;
    user = null; role = 'guest';
    refreshing = null; refreshingToken = null;
    Auth_ClearSiteVisitor();
    notify();
  }

  async function Auth_RecordSiteVisit(retrying) {
    if (!verifiedVisitor || !client || document.visibilityState === 'hidden' || document.prerendering) return;
    var minute = Math.floor(Date.now() / 60000);
    if (visitAttempt?.userId === verifiedVisitor && visitAttempt.minute === minute) return;
    var attempt = { userId: verifiedVisitor, minute: minute };
    visitAttempt = attempt;
    try {
      check(await client.rpc('community_record_site_visit'));
      if (visitAttempt === attempt && verifiedVisitor === attempt.userId) {
        document.dispatchEvent(new CustomEvent('blog-visit-recorded', { detail: { userId: attempt.userId } }));
      }
    } catch (error) {
      if (visitAttempt !== attempt) return;
      if (retrying === true) { visitAttempt = null; return; }
      // A failed request may have reached the server. Recording is idempotent within the minute.
      setTimeout(function () {
        if (visitAttempt !== attempt || verifiedVisitor !== attempt.userId) return;
        visitAttempt = null;
        Auth_RecordSiteVisit(true);
      }, 1500);
    }
  }

  async function refresh(force) {
    if (!client || signedOut) return;
    var generation = revision;
    var token;
    try {
      // A locally stored token only identifies the verification request. The Auth
      // server supplies the user and the role comes from the protected database.
      token = check(await client.auth.getSession()).session?.access_token;
    } catch (error) {
      if (generation === revision) Auth_DiscardIdentity();
      throw error;
    }
    if (signedOut) return;
    if (generation !== revision) return refreshing;
    if (!token) {
      if (user || refreshing || !identityAnnounced) Auth_DiscardIdentity();
      return;
    }
    if (refreshing && refreshingToken === token) return refreshing;
    if (!force && verifiedToken === token && Date.now() - verifiedAt < 60000) return;
    // A failed verification may wake multiple panels and SDK focus listeners.
    // Reject their repeat attempts without accepting the failed identity.
    if (!force && verificationFailure?.token === token && Date.now() < verificationFailure.retryAt) {
      throw verificationFailure.error;
    }
    var attempt = ++revision;
    refreshingToken = token;
    var pending = refreshIdentity(token, attempt, force).finally(function () {
      if (refreshing === pending) { refreshing = null; refreshingToken = null; }
    });
    refreshing = pending;
    return pending;
  }
  async function refreshIdentity(token, attempt, force) {
    var result;
    try { result = await client.auth.getUser(token); }
    catch (error) { result = { error: error }; }
    if (attempt !== revision || signedOut) return;
    // A configured public page has no session until an invited user logs in.
    if (result.error && result.error.name !== 'AuthSessionMissingError') {
      verificationFailure = { token: token, retryAt: Date.now() + 30000, error: result.error };
      var shouldNotify = !!user || !identityAnnounced;
      user = null; role = 'guest'; Auth_ClearSiteVisitor();
      if (shouldNotify) notify();
      throw result.error;
    }
    verificationFailure = null;
    var nextUser = result.error ? null : result.data.user;
    var visitor = nextUser?.id || null;
    if (visitor !== verifiedVisitor) {
      verifiedVisitor = visitor;
      visitAttempt = null;
      Auth_RecordSiteVisit();
    }
    var nextRole = nextUser ? 'user' : 'guest';
    if (nextUser) {
      try {
        var row = await client.from('user_roles').select('role').eq('user_id', nextUser.id).maybeSingle();
        if (!row.error && row.data?.role === 'admin') nextRole = 'admin';
      } catch (error) { /* Keep a verified identity and fail closed for admin access. */ }
    }
    if (attempt !== revision || signedOut) return;
    // A focus check still verifies identity and role. Only a real change
    // requires reloading personal panels and resetting open editors.
    var changed = !identityAnnounced || force || role !== nextRole ||
      user?.id !== nextUser?.id || user?.updated_at !== nextUser?.updated_at;
    user = nextUser; role = nextRole;
    verifiedToken = nextUser ? token : null;
    verifiedAt = Date.now();
    if (changed) notify();
  }
  function ready() {
    if (loading) return loading;
    loading = (async function () {
      if (!configured()) { notify(); return null; }
      if (!/^https:\/\//.test(config.SUPABASE_URL)) throw new Error('Supabase URL 必须使用 HTTPS。');
      if (!window.supabase) {
        await new Promise(function (resolve, reject) {
          var script = document.createElement('script');
          script.src = new URL('assets/vendor/supabase-js-2.117.2/supabase.js', document.baseURI).href;
          script.onload = resolve;
          script.onerror = function () { reject(new Error('Supabase SDK 加载失败。')); };
          document.head.appendChild(script);
        });
      }
      if (!client) {
        client = window.supabase.createClient(config.SUPABASE_URL, config.SUPABASE_PUBLISHABLE_KEY, {
          auth: { autoRefreshToken: true, persistSession: true, detectSessionInUrl: true }
        });
        client.auth.onAuthStateChange(function (event, session) {
          if (event === 'SIGNED_OUT') { Auth_DiscardIdentity(); return; }
          // Invalidate private UI immediately when another tab changes accounts.
          if (session?.user?.id && ((user && user.id !== session.user.id) ||
              (refreshing && refreshingToken !== session.access_token))) {
            Auth_DiscardIdentity();
          }
          setTimeout(function () { refresh(event === 'USER_UPDATED' || event === 'MFA_CHALLENGE_VERIFIED').catch(function () { /* invalid identity is cleared */ }); }, 0);
        });
      }
      await refresh();
      if ((incomingAuthType === 'invite' || incomingAuthType === 'recovery') &&
          !new URLSearchParams(location.search).has('reset')) {
        location.replace(new URL('login.html?reset=1', Auth_RedirectBase()).href);
      }
      return client;
    })().catch(function (error) {
      var shouldNotify = !!user || !identityAnnounced;
      user = null; role = 'guest'; Auth_ClearSiteVisitor();
      // Keep the pending promise during notification so listeners cannot
      // recursively restart SDK initialization when the service is offline.
      if (shouldNotify) notify();
      loading = null;
      throw error;
    });
    return loading;
  }
  window.BlogAuth = {
    ready: ready, configured: configured, client: requireClient, publicClient: Auth_PublicClient, user: function () { return user; },
    role: function () { return role; }, isAdmin: function () { return !!user && role === 'admin'; },
    requireUser: requireUser,
    requireAdmin: function () { requireUser(); if (role !== 'admin') throw new Error('仅管理员可执行此操作。'); },
    signIn: async function (email, password) {
      if (!client || loading) await ready();
      check(await requireClient().auth.signInWithPassword({ email: email, password: password }));
      signedOut = false;
      verificationFailure = null;
      await refresh();
    },
    signOut: async function () {
      signedOut = true; Auth_DiscardIdentity();
      if (client) check(await client.auth.signOut({ scope: 'local' }));
    },
    resetPassword: async function (email) { await ready(); check(await requireClient().auth.resetPasswordForEmail(email, { redirectTo: new URL('login.html?reset=1', Auth_RedirectBase()).href })); },
    updatePassword: async function (password) { await ready(); check(await requireClient().auth.updateUser({ password: password })); }
  };
  document.addEventListener('visibilitychange', Auth_RecordSiteVisit);
  document.addEventListener('prerenderingchange', Auth_RecordSiteVisit);
  window.addEventListener('pageshow', function (event) { if (event.persisted) Auth_RecordSiteVisit(); });
  ready().catch(function (error) { console.warn('Auth unavailable:', error.message); });
})();
