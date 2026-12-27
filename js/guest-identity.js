/* 访客身份（2026-12-27）
 * 未登录访客可以用「名字 + 邮箱」或 GitHub 关联来评论 / 点赞：
 *  - localStorage 记住上次的名字、邮箱和访客 token，下次访问自动填好；
 *  - GitHub 关联回跳后 token 放在 #guest_github=… fragment，这里接收并清理地址栏；
 *  - 访客点赞前若还没有身份，ensure() 会弹出小窗口收集名字和邮箱。
 * 对外暴露 window.GuestIdentity。 */
(function () {
  'use strict';
  var KEYS = { name: 'blog-guest-name', email: 'blog-guest-email', token: 'blog-guest-token', profile: 'blog-guest-profile' };
  var TOKEN = /^[a-f0-9]{32,128}$/i;
  var state = { name: '', email: '', token: '', profile: null, lastError: '' };
  var readyPromise = null;
  var dialog = null;

  function Read(key) { try { return window.localStorage.getItem(key) || ''; } catch (error) { return ''; } }
  function Write(key, value) { try { if (value) window.localStorage.setItem(key, value); else window.localStorage.removeItem(key); } catch (error) { /* 忽略 */ } }
  function Auth() { return window.BlogAuth; }
  function CleanName(value) { return String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, 24); }
  function CleanEmail(value) {
    var email = String(value == null ? '' : value).trim().toLowerCase().slice(0, 120);
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : '';
  }
  function ParseProfile(data) {
    if (!data || (data.provider !== 'email' && data.provider !== 'github')) return null;
    return {
      id: data.id || '', provider: data.provider, displayName: data.display_name || '',
      githubLogin: data.github_login || '', avatarUrl: data.avatar_url || '', emailHint: data.email_hint || ''
    };
  }
  function Persist() {
    Write(KEYS.name, state.name); Write(KEYS.email, state.email); Write(KEYS.token, state.token);
    Write(KEYS.profile, state.profile ? JSON.stringify(state.profile) : '');
  }
  function Emit() {
    if (typeof document === 'undefined' || !document.dispatchEvent) return;
    try { document.dispatchEvent(new CustomEvent('guest-identity-change', { detail: { token: state.token, provider: state.profile ? state.profile.provider : '' } })); } catch (error) { /* 忽略 */ }
  }
  function Load() {
    state.name = CleanName(Read(KEYS.name) || Read('blog-comment-nick'));
    state.email = CleanEmail(Read(KEYS.email));
    state.token = Read(KEYS.token);
    try { state.profile = ParseProfile(JSON.parse(Read(KEYS.profile) || 'null')); } catch (error) { state.profile = null; }
  }
  async function PublicRpc(name, args) {
    var auth = Auth();
    if (!auth) throw new Error('auth unavailable');
    await auth.ready();
    var client = auth.publicClient ? auth.publicClient() : (auth.client ? auth.client() : null);
    if (!client) throw new Error('auth unavailable');
    var result = await client.rpc(name, args);
    if (result && result.error) throw result.error;
    return result ? result.data : null;
  }
  function GithubErrorText(code) {
    return ({
      github_not_configured: 'GitHub 关联还没有配置，请先用名字和邮箱评论。',
      github_unavailable: 'GitHub 关联暂时不可用，请先用名字和邮箱评论。',
      github_denied: '已取消 GitHub 授权。',
      github_state: 'GitHub 登录状态已过期，请再试一次。'
    })[code] || 'GitHub 关联失败，请稍后重试。';
  }
  function CaptureHash() {
    var hash = String(location.hash || '');
    if (hash.indexOf('guest_github') === -1) return '';
    var params = hash.slice(1).split('&').filter(Boolean);
    var kept = [], token = '', error = '';
    params.forEach(function (pair) {
      var index = pair.indexOf('=');
      var key = index === -1 ? pair : pair.slice(0, index);
      var value = index === -1 ? '' : pair.slice(index + 1);
      if (key === 'guest_github') { try { token = decodeURIComponent(value); } catch (e) { token = value; } }
      else if (key === 'guest_github_error') { try { error = decodeURIComponent(value); } catch (e) { error = value; } }
      else kept.push(pair);
    });
    try { window.history.replaceState(null, '', location.pathname + location.search + (kept.length ? '#' + kept.join('&') : '')); } catch (error) { /* 忽略 */ }
    if (token && TOKEN.test(token)) { state.token = token; state.profile = null; Persist(); }
    return error;
  }
  function Bootstrap() {
    Load();
    var hashError = CaptureHash();
    if (hashError) state.lastError = hashError;
    readyPromise = (async function () {
      if (!state.token) return;
      try {
        var me = await PublicRpc('community_guest_me', { p_token: state.token });
        if (!me || !me.provider) { state.token = ''; state.profile = null; }
        else {
          state.profile = ParseProfile(me);
          if (state.profile && state.profile.provider === 'github' && state.profile.displayName && !state.name) state.name = CleanName(state.profile.displayName);
          if (state.profile && state.profile.provider === 'email' && !state.email && me.email) state.email = CleanEmail(me.email);
        }
      } catch (error) { /* 离线时保留本地缓存的身份 */ }
      Persist();
      Emit();
    })();
    return readyPromise;
  }

  function Get() {
    return {
      name: state.name, email: state.email, token: state.token,
      profile: state.profile ? Object.assign({}, state.profile) : null
    };
  }
  function Absorb(data) {
    if (!data || !data.token || !TOKEN.test(String(data.token))) return;
    state.token = String(data.token);
    if (data.nick) state.name = CleanName(data.nick);
    var provider = data.provider === 'github' ? 'github' : 'email';
    if (provider === 'email' && state.email) { /* 保留已记住的邮箱 */ }
    state.profile = ParseProfile({
      id: data.id || data.guest_id || '', provider: provider, display_name: data.nick || state.name,
      github_login: data.githubLogin || data.github_login || '', avatar_url: data.avatarUrl || data.avatar_url || '',
      email_hint: data.emailHint || data.email_hint || ''
    });
    Persist(); Emit();
  }
  async function Identify(name, email) {
    var cleanName = CleanName(name), cleanEmail = CleanEmail(email);
    if (!cleanName) throw new Error('请填写你的名字。');
    if (!cleanEmail) throw new Error('请填写正确的邮箱地址。');
    var result = await PublicRpc('community_guest_identify', { p_name: cleanName, p_email: cleanEmail });
    if (!result || !result.token) throw new Error('访客身份确认失败，请稍后再试。');
    state.name = CleanName(result.display_name) || cleanName;
    state.email = CleanEmail(result.email) || cleanEmail;
    state.token = result.token;
    state.profile = ParseProfile(result);
    state.lastError = '';
    Persist(); Emit();
    return state.token;
  }
  function Remember(values) {
    if (values && values.name !== undefined) state.name = CleanName(values.name);
    if (values && values.email !== undefined) state.email = CleanEmail(values.email);
    Persist();
  }
  function UseGithub() {
    var next = location.pathname + location.search;
    location.href = '/api/guest-auth/github-start?next=' + encodeURIComponent(next);
  }
  function Disconnect() {
    state.token = ''; state.profile = null; state.lastError = '';
    Persist(); Emit();
  }
  function ConsumeError() {
    var code = state.lastError; state.lastError = '';
    return code ? GithubErrorText(code) : '';
  }
  function OpenDialog() {
    if (dialog) return dialog.promise;
    dialog = {};
    dialog.promise = new Promise(function (resolve) {
      var back = document.createElement('div');
      back.className = 'guest-dialog-backdrop';
      back.innerHTML = '<div class="guest-dialog" role="dialog" aria-modal="true" aria-labelledby="guestDialogTitle">' +
        '<h3 id="guestDialogTitle">先确认访客身份</h3>' +
        '<p class="guest-dialog-lead">请填写名字和邮箱（邮箱不会公开），或关联 GitHub 账号。</p>' +
        '<form class="guest-dialog-form">' +
          '<input type="text" name="name" maxlength="24" autocomplete="name" placeholder="你的名字" aria-label="你的名字">' +
          '<input type="email" name="email" maxlength="120" autocomplete="email" inputmode="email" placeholder="邮箱（必填，不会公开）" aria-label="邮箱">' +
          '<p class="guest-dialog-status" role="status"></p>' +
          '<div class="guest-dialog-actions">' +
            '<button type="button" class="guest-switch-btn" data-guest-cancel>取消</button>' +
            '<button type="button" class="guest-github-btn" data-guest-dialog-github>关联 GitHub</button>' +
            '<button type="submit" class="comment-submit">继续</button>' +
          '</div>' +
        '</form></div>';
      document.body.appendChild(back);
      var form = back.querySelector('form');
      var nameInput = form.querySelector('[name="name"]');
      var emailInput = form.querySelector('[name="email"]');
      var status = form.querySelector('.guest-dialog-status');
      nameInput.value = state.name || ''; emailInput.value = state.email || '';
      function close(token) {
        document.removeEventListener('keydown', onKey);
        back.remove(); dialog = null; resolve(token);
      }
      function onKey(event) { if (event.key === 'Escape') close(null); }
      document.addEventListener('keydown', onKey);
      back.addEventListener('click', function (event) { if (event.target === back) close(null); });
      back.querySelector('[data-guest-cancel]').addEventListener('click', function () { close(null); });
      back.querySelector('[data-guest-dialog-github]').addEventListener('click', UseGithub);
      form.addEventListener('submit', async function (event) {
        event.preventDefault();
        var name = CleanName(nameInput.value), email = CleanEmail(emailInput.value);
        if (!name) { status.textContent = '请填写你的名字。'; status.className = 'guest-dialog-status err'; return; }
        if (!email) { status.textContent = '请填写正确的邮箱地址。'; status.className = 'guest-dialog-status err'; return; }
        var submit = form.querySelector('button[type="submit"]');
        submit.disabled = true; status.textContent = '正在确认…'; status.className = 'guest-dialog-status';
        try { close(await Identify(name, email)); }
        catch (error) { status.textContent = error.message || '暂时无法确认，请稍后再试。'; status.className = 'guest-dialog-status err'; submit.disabled = false; }
      });
      setTimeout(function () { try { (nameInput.value ? emailInput : nameInput).focus(); } catch (error) { /* 忽略 */ } }, 30);
    });
    return dialog.promise;
  }
  async function Ensure() {
    await (readyPromise || Promise.resolve());
    if (state.token) return state.token;
    if (state.name && state.email) { try { return await Identify(state.name, state.email); } catch (error) { /* 继续弹窗 */ } }
    return OpenDialog();
  }
  async function FlushMail() {
    try {
      var auth = Auth();
      if (!auth || !auth.user || !auth.user()) return { skipped: true };
      if (typeof auth.isAdmin === 'function' && !auth.isAdmin()) return { skipped: true };
      await auth.ready();
      var client = auth.client();
      if (!client || !client.auth || !client.auth.getSession) return { skipped: true };
      var session = await client.auth.getSession();
      var token = session && session.data && session.data.session && session.data.session.access_token;
      if (!token) return { skipped: true };
      var response = await fetch('/api/guest-mail', {
        method: 'POST', credentials: 'omit', redirect: 'error',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: '{}'
      });
      return response.ok ? await response.json().catch(function () { return { skipped: true }; }) : { skipped: true };
    } catch (error) { return { skipped: true }; }
  }

  function Esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  /* 评论里的访客身份卡片（邮箱/ GitHub）与 V0 访客等级；供动态 / 图册讨论区 / 个人主页留言板复用。 */
  function CardHTML(guest) {
    if (!guest) return '';
    if (guest.provider === 'github') {
      var login = guest.githubLogin || '';
      var icon = '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.4 7.4 0 0 1 2-.27c.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg>';
      if (login) return '<a class="guest-card guest-card-github" href="https://github.com/' + encodeURIComponent(login) + '" target="_blank" rel="noopener nofollow" title="GitHub 访客">' + icon + '<span>@' + Esc(login) + '</span></a>';
      return '<span class="guest-card guest-card-github" title="GitHub 访客">' + icon + '<span>GitHub 访客</span></span>';
    }
    if (guest.provider === 'email') {
      return '<span class="guest-card guest-card-email" title="邮箱访客（邮箱不会公开）">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3.5 7l8.5 6 8.5-6"/></svg>' +
        '<span>' + Esc(guest.emailHint || '邮箱访客') + '</span></span>';
    }
    return '';
  }
  function LevelHTML() {
    return '<span class="level-chip guest-level" data-level="0" title="拾光等级 V0 · 访客"><span class="level-chip-v">V0</span><span class="level-chip-name">访客</span></span>';
  }

  window.GuestIdentity = {
    get: Get, ready: function () { return readyPromise || Promise.resolve(); }, identify: Identify, remember: Remember,
    useGithub: UseGithub, disconnect: Disconnect, absorb: Absorb, ensure: Ensure, flushMail: FlushMail,
    consumeError: ConsumeError, token: function () { return state.token; }, cardHTML: CardHTML, levelHTML: LevelHTML
  };
  if (typeof window !== 'undefined' && window.location) Bootstrap();
})();
