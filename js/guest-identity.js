/* 访客身份（2026-12-27）
 * 未登录访客可以用「名字 + 邮箱」或 GitHub 关联来评论 / 点赞：
 *  - localStorage 记住上次的名字、邮箱和访客 token，下次访问自动填好；
 *  - GitHub 关联回跳后 token 放在 #guest_github=… fragment，这里接收并清理地址栏；
 *  - 访客点赞前若还没有身份，ensure() 会弹出小窗口收集名字和邮箱。
 * 对外暴露 window.GuestIdentity。 */
(function () {
  'use strict';
  var KEYS = { name: 'blog-guest-name', email: 'blog-guest-email', token: 'blog-guest-token', profile: 'blog-guest-profile', avatar: 'blog-guest-avatar', website: 'blog-guest-website' };
  var TOKEN = /^[a-f0-9]{32,128}$/i;
  var AVATARS = ['assets/guest-avatars/avatar-1.png', 'assets/guest-avatars/avatar-2.png', 'assets/guest-avatars/avatar-3.png', 'assets/guest-avatars/avatar-4.png',
    'assets/guest-avatars/avatar-5.png', 'assets/guest-avatars/avatar-6.png', 'assets/guest-avatars/avatar-7.png', 'assets/guest-avatars/avatar-8.png'];
  var AVATAR_RE = /^assets\/guest-avatars\/avatar-[1-8]\.png$/;
  var AVATAR_UPLOAD_RE = /^https:\/\/[a-z0-9-]+\.supabase\.co\/storage\/v1\/object\/public\/guest-avatars\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpe?g|webp)$/i;
  var FAVICON_BASE = 'https://hsh-personal-blog.pages.dev/api/guest-favicon?host=';
  var AVATAR_FAVICON_RE = /^https:\/\/hsh-personal-blog\.pages\.dev\/api\/guest-favicon\?host=([a-z0-9.-]{4,120})$/;
  var state = { name: '', email: '', token: '', profile: null, avatar: '', avatarTouched: false, website: '', websiteTouched: false, nameAuto: false, lastError: '' };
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
  function CleanAvatar(value) {
    var avatar = String(value == null ? '' : value).trim();
    return AVATAR_RE.test(avatar) || AVATAR_UPLOAD_RE.test(avatar) || AVATAR_FAVICON_RE.test(avatar) ? avatar : '';
  }
  function ValidHost(host) {
    if (!host || host.length < 4 || host.length > 120) return false;
    var labels = host.split('.');
    if (labels.length < 2) return false;
    if (/^\d+(\.\d+)+$/.test(host)) return false;
    for (var i = 0; i < labels.length; i++) if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(labels[i])) return false;
    return true;
  }
  /* 选填的「自己的网站」只保留域名（example.com），用于图标代理与展示。 */
  function CleanWebsite(value) {
    var text = String(value == null ? '' : value).trim();
    if (!text) return '';
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = 'https://' + text;
    try {
      var parsed = new URL(text);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
      var host = parsed.hostname.toLowerCase().replace(/^www\./, '');
      return ValidHost(host) ? host : '';
    } catch (error) { return ''; }
  }
  function FaviconURL(host) { return FAVICON_BASE + host; }
  function WebsiteHostFromAvatar(url) {
    var match = AVATAR_FAVICON_RE.exec(String(url || ''));
    return match ? match[1] : '';
  }
  function NewUuid() {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = Math.random() * 16 | 0, v = c === 'x' ? r : (r & 0x3 | 0x8);
      return v.toString(16);
    });
  }
  /* 访客上传头像：居中裁成方形并压到 160×160（WebP/JPEG），再匿名上传到 guest-avatars 公开桶。 */
  async function ShrinkAvatar(file) {
    try {
      var source = null;
      if (typeof createImageBitmap === 'function') { try { source = await createImageBitmap(file); } catch (error) { source = null; } }
      if (!source && typeof Image === 'function' && typeof URL !== 'undefined' && URL.createObjectURL) {
        var objectUrl = URL.createObjectURL(file);
        try {
          source = await new Promise(function (resolve, reject) { var img = new Image(); img.onload = function () { resolve(img); }; img.onerror = reject; img.src = objectUrl; });
        } finally { URL.revokeObjectURL(objectUrl); }
      }
      var width = source && (source.width || source.naturalWidth || 0), height = source && (source.height || source.naturalHeight || 0);
      if (!width || !height) return file;
      var size = 160, canvas = document.createElement('canvas');
      canvas.width = size; canvas.height = size;
      var ctx = canvas.getContext('2d');
      if (!ctx) return file;
      var side = Math.min(width, height);
      ctx.drawImage(source, (width - side) / 2, (height - side) / 2, side, side, 0, 0, size, size);
      if (source.close) source.close();
      var attempts = [['image/webp', 0.86], ['image/jpeg', 0.86]];
      for (var i = 0; i < attempts.length; i++) {
        var blob = await new Promise(function (resolve) { try { canvas.toBlob(resolve, attempts[i][0], attempts[i][1]); } catch (error) { resolve(null); } });
        if (blob && blob.type === attempts[i][0] && blob.size > 0) return new File([blob], 'guest-avatar.' + (blob.type === 'image/webp' ? 'webp' : 'jpg'), { type: blob.type });
      }
      var png = await new Promise(function (resolve) { try { canvas.toBlob(resolve, 'image/png'); } catch (error) { resolve(null); } });
      if (png && png.type === 'image/png') return new File([png], 'guest-avatar.png', { type: 'image/png' });
    } catch (error) { /* fall through to the original file */ }
    return file;
  }
  async function UploadAvatar(file) {
    var auth = Auth();
    if (!auth) throw new Error('上传服务不可用。');
    if (!file) throw new Error('请选择图片。');
    if (!/^image\/(jpeg|png|webp|gif)$/i.test(file.type || '')) throw new Error('请选择 JPG、PNG 或 WebP 图片。');
    if (file.size > 4 * 1024 * 1024) throw new Error('图片不能超过 4 MB。');
    await auth.ready();
    var blob = await ShrinkAvatar(file);
    var type = blob.type || 'image/jpeg';
    if (['image/jpeg', 'image/png', 'image/webp'].indexOf(type) < 0) throw new Error('请选择 JPG、PNG 或 WebP 图片。');
    var ext = type === 'image/webp' ? 'webp' : (type === 'image/png' ? 'png' : 'jpg');
    var path = NewUuid() + '.' + ext;
    var client = auth.client && auth.client();
    if (!client || !client.storage) throw new Error('上传服务不可用。');
    var result = await client.storage.from('guest-avatars').upload(path, blob, { contentType: type, upsert: false, cacheControl: '31536000' });
    if (result && result.error) throw new Error('头像上传失败：' + (result.error.message || '请稍后再试'));
    var pub = client.storage.from('guest-avatars').getPublicUrl(path);
    var url = pub && pub.data && pub.data.publicUrl;
    if (!url) throw new Error('头像上传失败，请稍后再试。');
    await SetAvatar(url);
    return url;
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
    Write(KEYS.profile, state.profile ? JSON.stringify(state.profile) : ''); Write(KEYS.avatar, state.avatar); Write(KEYS.website, state.website);
  }
  function Emit() {
    if (typeof document === 'undefined' || !document.dispatchEvent) return;
    try { document.dispatchEvent(new CustomEvent('guest-identity-change', { detail: { token: state.token, provider: state.profile ? state.profile.provider : '' } })); } catch (error) { /* 忽略 */ }
  }
  function Load() {
    state.name = CleanName(Read(KEYS.name) || Read('blog-comment-nick'));
    state.email = CleanEmail(Read(KEYS.email));
    state.token = Read(KEYS.token);
    state.avatar = CleanAvatar(Read(KEYS.avatar));
    state.website = CleanWebsite(Read(KEYS.website));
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
          if (state.profile && state.profile.provider === 'email') {
            var serverAvatar = CleanAvatar(me.avatar_url);
            if (serverAvatar) state.avatar = serverAvatar;
            var iconHost = WebsiteHostFromAvatar(state.avatar);
            if (iconHost) state.website = iconHost;
            state.profile.avatarUrl = state.avatar;
          }
        }
      } catch (error) { /* 离线时保留本地缓存的身份 */ }
      Persist();
      Emit();
    })();
    return readyPromise;
  }

  function AvatarSend() {
    /* 没选过头像时不带 avatar 字段（不改动服务端已存的头像）；显式点「默认」才传空串清除。 */
    return state.avatar ? state.avatar : (state.avatarTouched ? '' : undefined);
  }
  function WebsiteSend() {
    return state.website ? state.website : (state.websiteTouched ? '' : undefined);
  }
  function Get() {
    return {
      name: state.name, email: state.email, token: state.token, avatar: state.avatar, avatarSend: AvatarSend(),
      website: state.website, websiteSend: WebsiteSend(), nameAuto: state.nameAuto,
      profile: state.profile ? Object.assign({}, state.profile) : null
    };
  }
  function Absorb(data) {
    if (!data || !data.token || !TOKEN.test(String(data.token))) return;
    state.token = String(data.token);
    if (data.nick) state.name = CleanName(data.nick);
    var provider = data.provider === 'github' ? 'github' : 'email';
    if (provider === 'email') {
      var savedAvatar = CleanAvatar(data.avatarUrl || data.avatar_url);
      if (savedAvatar) state.avatar = savedAvatar;
      if (data.website !== undefined) {
        state.website = CleanWebsite(data.website) || WebsiteHostFromAvatar(state.avatar);
        state.websiteTouched = false;
      } else {
        var savedHost = WebsiteHostFromAvatar(state.avatar);
        if (savedHost) state.website = savedHost;
      }
    }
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
    var result = await PublicRpc('community_guest_identify', {
      p_name: cleanName, p_email: cleanEmail,
      p_avatar: state.avatar || (state.avatarTouched ? '' : null),
      p_website: state.website || (state.websiteTouched ? '' : null)
    });
    if (!result || !result.token) throw new Error('访客身份确认失败，请稍后再试。');
    state.name = CleanName(result.display_name) || cleanName;
    state.email = CleanEmail(result.email) || cleanEmail;
    state.token = result.token;
    state.avatar = CleanAvatar(result.avatar_url) || state.avatar;
    if (result.website !== undefined) { state.website = CleanWebsite(result.website) || WebsiteHostFromAvatar(state.avatar) || state.website; state.websiteTouched = false; }
    state.nameAuto = false;
    state.profile = ParseProfile(result);
    if (state.profile) state.profile.avatarUrl = state.avatar;
    state.lastError = '';
    Persist(); Emit();
    return state.token;
  }
  function Remember(values) {
    if (values && values.name !== undefined) { state.name = CleanName(values.name); state.nameAuto = false; }
    if (values && values.email !== undefined) state.email = CleanEmail(values.email);
    if (values && values.avatar !== undefined) state.avatar = CleanAvatar(values.avatar);
    if (values && values.website !== undefined) { state.website = CleanWebsite(values.website); state.websiteTouched = true; }
    Persist();
  }
  function ProbeImage(src) {
    return new Promise(function (resolve) {
      if (typeof Image !== 'function') { resolve(false); return; }
      var done = false, img = new Image();
      var timer = setTimeout(function () { if (!done) { done = true; resolve(false); } }, 8000);
      img.onload = function () { if (!done) { done = true; clearTimeout(timer); resolve(true); } };
      img.onerror = function () { if (!done) { done = true; clearTimeout(timer); resolve(false); } };
      img.src = src;
    });
  }
  async function FetchSiteName(host) {
    try {
      var res = await fetch('https://hsh-personal-blog.pages.dev/api/guest-site?host=' + encodeURIComponent(host));
      if (!res.ok) return '';
      var data = await res.json();
      return CleanName(data && data.name || '');
    } catch (error) { return ''; }
  }
  /* 填了网站 →
   *  1) 自动抓取网站名称填入名字（如果名字还没填过或之前也是自动填的）；
   *  2) 自动抓取网站图标当头像（探测成功才替换）；
   * 清空网站时若头像是网站图标则恢复默认。 */
  async function SetWebsite(value) {
    var host = CleanWebsite(value);
    state.website = host;
    state.websiteTouched = true;
    Persist(); Emit();
    if (!host) {
      var cleared = false;
      if (WebsiteHostFromAvatar(state.avatar)) { await SetAvatar(''); cleared = true; }
      if (state.token && state.profile && state.profile.provider === 'email') {
        try { await PublicRpc('community_guest_set_website', { p_token: state.token, p_website: '' }); } catch (error) { /* ignore */ }
      }
      return { host: '', icon: false, cleared: cleared, name: '' };
    }
    var fetched = await Promise.all([ProbeImage(FaviconURL(host)), FetchSiteName(host)]);
    var ok = fetched[0], siteName = fetched[1], iconResult = false;
    if (ok) { await SetAvatar(FaviconURL(host)); iconResult = true; }
    else if (WebsiteHostFromAvatar(state.avatar)) { await SetAvatar(''); }
    var autoName = '';
    if (siteName && (!state.name || state.nameAuto)) {
      state.name = CleanName(siteName);
      state.nameAuto = true;
      autoName = state.name;
    }
    if (state.token && state.profile && state.profile.provider === 'email') {
      try {
        var saved = await PublicRpc('community_guest_set_website', { p_token: state.token, p_website: host });
        if (saved && saved.id && saved.website !== undefined) state.website = CleanWebsite(saved.website) || host;
      } catch (error) { /* 离线时本地保留，下次评论再带上 */ }
    }
    Persist(); Emit();
    return { host: host, icon: iconResult, cleared: false, name: autoName || siteName };
  }
  /* 选择预设头像（'' = 用回默认头像）。已有关联邮箱身份时同步写入数据库。 */
  async function SetAvatar(value) {
    var clean = CleanAvatar(value);
    state.avatar = clean;
    state.avatarTouched = true;
    if (state.profile && state.profile.provider === 'email') state.profile.avatarUrl = clean;
    Persist(); Emit();
    if (state.token && state.profile && state.profile.provider === 'email') {
      try {
        var result = await PublicRpc('community_guest_set_avatar', { p_token: state.token, p_avatar: clean });
        if (result && result.id) {
          state.avatar = CleanAvatar(result.avatar_url);
          if (state.profile) state.profile.avatarUrl = state.avatar;
          Persist(); Emit();
        }
      } catch (error) { /* 离线时本地保留选择，下次评论会带上头像 */ }
    }
    return state.avatar;
  }
  function AvatarPickerHTML() {
    return '<div class="guest-avatar-row" data-guest-avatars>' +
      '<span class="guest-avatar-label">头像</span>' +
      '<img class="guest-avatar-preview" data-guest-avatar-preview src="assets/avatar-default.jpg" alt="头像预览" width="36" height="36" loading="lazy">' +
      '<label class="guest-avatar-upload"><input type="file" accept="image/jpeg,image/png,image/webp,image/gif" data-guest-avatar-file><span>上传头像</span></label>' +
      '<button type="button" class="guest-avatar-reset" data-guest-avatar-reset hidden>默认头像</button>' +
      '<span class="guest-avatar-status" data-guest-avatar-status role="status"></span>' +
      '</div>';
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
      var card = '<span class="guest-card guest-card-email" title="邮箱访客（邮箱不会公开）">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3.5 7l8.5 6 8.5-6"/></svg>' +
        '<span>' + Esc(guest.emailHint || '邮箱访客') + '</span></span>';
      var site = CleanWebsite(guest.website || '') || WebsiteHostFromAvatar(guest.avatarUrl);
      if (site) card += '<a class="guest-card guest-card-site" href="https://' + Esc(site) + '" target="_blank" rel="noopener nofollow" title="访客的网站">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14.5 14.5 0 0 1 0 18M12 3a14.5 14.5 0 0 0 0 18"/></svg>' +
        '<span>' + Esc(site) + '</span></a>';
      return card;
    }
    return '';
  }
  function LevelHTML() {
    return '<span class="level-chip guest-level" data-level="0" title="拾光等级 V0 · 访客"><span class="level-chip-v">V0</span><span class="level-chip-name">访客</span></span>';
  }

  var GH_ICON = '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.4 7.4 0 0 1 2-.27c.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg>';

  /* 「回复 @某人」提示条（带原评论摘要）——评论列表 / 动态 / 图册 / 留言板共用同一套样式。 */
  function ReplyBannerHTML(nick, quote) {
    return '<span class="crb-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 17l-5-5 5-5"/><path d="M4 12h11a5 5 0 0 1 5 5v1"/></svg></span>' +
      '<span class="crb-text">回复 <strong>@' + Esc(nick || '读者') + '</strong>' +
      (quote ? '<span class="crb-quote"> · ' + Esc(quote) + '</span>' : '') + '</span>' +
      '<button type="button" class="comment-reply-cancel" aria-label="取消回复">×</button>';
  }

  /* 动态 / 图册讨论区 / 个人主页留言板 的评论表单复用同一个访客输入栏：
   * 名字 + 邮箱 或 「关联 GitHub 账号」；登录后自动隐藏。返回 { root, sync, values }。 */
  function MountFields(form, anchor, options) {
    if (!form) return null;
    var old = form.querySelector('[data-guest-fields]');
    if (old) old.remove();
    var hintText = (options && options.hint) || '未登录也可评论：填名字和邮箱（不会公开），或关联 GitHub 账号同步头像和名字。';
    var wrap = document.createElement('div');
    wrap.className = 'guest-fields';
    wrap.setAttribute('data-guest-fields', '');
    wrap.innerHTML =
      '<div class="guest-inputs" data-guest-inputs>' +
        '<input class="guest-input" data-guest-nick type="text" maxlength="24" autocomplete="name" placeholder="你的名字（必填）" aria-label="你的名字">' +
        '<input class="guest-input" data-guest-email type="email" maxlength="120" autocomplete="email" inputmode="email" placeholder="邮箱（必填，不会公开）" aria-label="邮箱">' +
        '<input class="guest-input" data-guest-website type="text" maxlength="120" autocomplete="url" inputmode="url" placeholder="你的网站（选填，自动用网站图标做头像）" aria-label="你的网站（选填）">' +
        '<button type="button" class="guest-github-btn" data-guest-github aria-label="关联 GitHub 账号评论">' + GH_ICON + '<span>关联 GitHub 账号</span></button>' +
      '</div>' +
      AvatarPickerHTML() +
      '<p class="guest-hint">' + Esc(hintText) + '</p>' +
      '<div class="guest-linked" data-guest-linked hidden>' +
        '<img class="guest-linked-avatar" alt="GitHub 头像" width="32" height="32" loading="lazy">' +
        '<span class="guest-linked-who"><strong data-guest-linked-name></strong><span class="guest-card guest-card-github" data-guest-linked-login></span></span>' +
        '<button type="button" class="guest-switch-btn" data-guest-switch>切换身份</button>' +
      '</div>';
    if (anchor && anchor.parentNode === form) form.insertBefore(wrap, anchor);
    else form.insertBefore(wrap, form.firstChild);
    var nick = wrap.querySelector('[data-guest-nick]');
    var email = wrap.querySelector('[data-guest-email]');
    var website = wrap.querySelector('[data-guest-website]');
    var inputs = wrap.querySelector('[data-guest-inputs]');
    var avatarRow = wrap.querySelector('[data-guest-avatars]');
    var hint = wrap.querySelector('.guest-hint');
    var linked = wrap.querySelector('[data-guest-linked]');
    var avatar = wrap.querySelector('.guest-linked-avatar');
    var linkedName = wrap.querySelector('[data-guest-linked-name]');
    var linkedLogin = wrap.querySelector('[data-guest-linked-login]');
    nick.addEventListener('change', function () { Remember({ name: nick.value }); });
    email.addEventListener('change', function () { Remember({ email: email.value }); });
    if (website) website.addEventListener('change', async function () {
      if (!website.value.trim()) { Remember({ website: '' }); await SetWebsite(''); if (avatarStatus) { avatarStatus.textContent = ''; avatarStatus.className = 'guest-avatar-status'; } return; }
      var result = await SetWebsite(website.value);
      if (result.host) website.value = result.host;
      if (avatarStatus) {
        if (result.icon) { avatarStatus.textContent = '已使用网站图标作为头像'; avatarStatus.className = 'guest-avatar-status ok'; }
        else if (result.host) { avatarStatus.textContent = '没找到网站图标，可上传自定义头像'; avatarStatus.className = 'guest-avatar-status err'; }
        else { avatarStatus.textContent = '网址格式不正确，请填域名（如 example.com）'; avatarStatus.className = 'guest-avatar-status err'; }
      }
    });
    wrap.querySelector('[data-guest-github]').addEventListener('click', UseGithub);
    wrap.querySelector('[data-guest-switch]').addEventListener('click', function () { Disconnect(); sync(); nick.focus(); });
    if (avatarRow) {
      var avatarFile = avatarRow.querySelector('[data-guest-avatar-file]');
      var avatarStatus = avatarRow.querySelector('[data-guest-avatar-status]');
      var avatarReset = avatarRow.querySelector('[data-guest-avatar-reset]');
      if (avatarFile) avatarFile.addEventListener('change', async function () {
        var file = avatarFile.files && avatarFile.files[0];
        if (!file) return;
        avatarStatus.textContent = '正在上传…'; avatarStatus.className = 'guest-avatar-status';
        try { await UploadAvatar(file); avatarStatus.textContent = '头像已更新'; avatarStatus.className = 'guest-avatar-status ok'; }
        catch (error) { avatarStatus.textContent = error.message || '头像上传失败，请稍后再试。'; avatarStatus.className = 'guest-avatar-status err'; }
        finally { avatarFile.value = ''; }
      });
      if (avatarReset) avatarReset.addEventListener('click', function () {
        SetAvatar(''); avatarStatus.textContent = ''; avatarStatus.className = 'guest-avatar-status';
      });
    }
    function sync() {
      var auth = Auth();
      var logged = !!(auth && auth.user && auth.user());
      wrap.hidden = logged;
      if (logged) return;
      var githubLinked = !!(state.token && state.profile && state.profile.provider === 'github');
      if (state.name && (!nick.value || state.nameAuto)) nick.value = state.name;
      if (!email.value && state.email) email.value = state.email;
      if (website && !website.value && state.website) website.value = state.website;
      if (website && state.website && website.value !== state.website && state.websiteTouched) website.value = state.website;
      if (inputs) inputs.hidden = githubLinked;
      if (hint) hint.hidden = githubLinked;
      if (avatarRow) {
        avatarRow.hidden = githubLinked;
        var preview = avatarRow.querySelector('[data-guest-avatar-preview]');
        if (preview) preview.src = state.avatar || 'assets/avatar-default.jpg';
        var resetBtn = avatarRow.querySelector('[data-guest-avatar-reset]');
        if (resetBtn) resetBtn.hidden = !state.avatar;
      }
      if (linked) {
        linked.hidden = !githubLinked;
        if (githubLinked) {
          var profile = state.profile || {};
          if (profile.avatarUrl) avatar.src = profile.avatarUrl; else avatar.removeAttribute('src');
          linkedName.textContent = profile.displayName || state.name || 'GitHub 访客';
          linkedLogin.innerHTML = '<span>' + Esc(profile.githubLogin ? '@' + profile.githubLogin : 'GitHub 访客') + '</span>';
        }
      }
    }
    function values() {
      var githubLinked = !!(state.token && state.profile && state.profile.provider === 'github');
      return { name: CleanName(nick.value), email: CleanEmail(email.value), githubLinked: githubLinked, token: state.token, avatar: githubLinked ? '' : state.avatar, avatarSend: githubLinked ? undefined : AvatarSend(), websiteSend: githubLinked ? undefined : WebsiteSend() };
    }
    document.addEventListener('guest-identity-change', function () { if (wrap.isConnected) sync(); });
    document.addEventListener('blog-auth-change', function () { if (wrap.isConnected) sync(); });
    sync();
    var api = { root: wrap, sync: sync, values: values };
    form._guestFields = api;
    return api;
  }

  /* 「作者」徽标：当评论者是该内容的作者时，显示在等级标识右侧（纯色色块 + 作者二字）。 */
  function AuthorBadgeHTML(item, author) {
    if (!item || !author || item.guest) return '';
    var same = false;
    if (item.username && author.username) same = String(item.username).toLowerCase() === String(author.username).toLowerCase();
    else if (item.nick && author.displayName) same = item.nick === author.displayName;
    if (!same && author.username === 'hshspacex' && (item.username === 'hshspacex' || item.nick === 'HSH(站长)')) same = true;
    if (!same) return '';
    return '<span class="author-badge" title="作者回复" style="padding:0 8px;border:0;border-radius:5px;background:var(--accent);color:#fff">作者</span>';
  }
  function ClientText(item) {
    var os = item && (item.clientOs || ''), browser = item && (item.clientBrowser || '');
    if (!os && !browser) return '';
    return '发自 ' + (os || browser) + (os && browser ? ' · ' + browser : '');
  }
  function ClientLabelHTML(item) {
    var text = ClientText(item);
    if (!text) return '';
    return '<span class="comment-client" title="发表这条评论的操作系统 / 浏览器">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>' +
      '<span>' + Esc(text) + '</span></span>';
  }

  /* 右上角「更多」三点菜单：把修改 / 鼓励 / 加分收进按钮，点击展开。评论、图册、动态共用。 */
  function CommentMenuHTML(options) {
    options = options || {};
    var encourageKind = options.encourageKind || 'comment';
    var pointsKind = options.pointsKind || 'comment';
    var kindLabels = { article: '文章', album: '图册', moment: '动态', comment: '评论' };
    var items = '';
    if (options.editHref) items += '<a class="comment-more-item" role="menuitem" rel="nofollow" href="' + Esc(options.editHref) + '">修改</a>';
    if (options.encourageId) items += '<button type="button" class="comment-more-item" role="menuitem" data-encourage-kind="' + Esc(encourageKind) + '" data-encourage-id="' + Esc(options.encourageId) + '">鼓励</button>';
    if (options.pointsId) items += '<button type="button" class="comment-more-item" role="menuitem" data-points-grant="' + Esc(pointsKind) + '" data-points-id="' + Esc(options.pointsId) + '" data-points-label="' + Esc(options.pointsLabel || '') + '" aria-haspopup="dialog" aria-label="' + Esc(options.pointsAriaLabel || ('为' + (kindLabels[pointsKind] || '内容') + '发放拾光分')) + '"' + (options.pointsHidden ? ' hidden' : '') + '>加分</button>';
    if (!items) return '';
    return '<span class="comment-more content-more">' +
      '<button type="button" class="comment-more-btn" aria-label="更多操作" title="更多操作" aria-haspopup="menu" aria-expanded="false">' +
        '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>' +
      '</button>' +
      '<span class="comment-more-menu" role="menu" hidden>' + items + '</span>' +
    '</span>';
  }
  function CloseCommentMenus(except) {
    if (typeof document === 'undefined') return;
    var menus = document.querySelectorAll('.comment-more-menu:not([hidden])');
    for (var i = 0; i < menus.length; i++) {
      var menu = menus[i];
      if (except && menu.parentNode === except) continue;
      menu.hidden = true;
      var button = menu.parentNode && menu.parentNode.querySelector('.comment-more-btn');
      if (button) button.setAttribute('aria-expanded', 'false');
    }
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('click', function (event) {
      var target = event.target;
      if (!target || !target.closest) return;
      var toggle = target.closest('.comment-more-btn');
      if (toggle) {
        var wrap = toggle.closest('.comment-more');
        var menu = wrap && wrap.querySelector('.comment-more-menu');
        if (!menu) return;
        var open = menu.hidden;
        CloseCommentMenus(wrap);
        menu.hidden = !open;
        toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
        return;
      }
      if (target.closest('.comment-more-item')) { CloseCommentMenus(); return; }
      if (!target.closest('.comment-more')) CloseCommentMenus();
    });
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') CloseCommentMenus();
    });
  }

  window.GuestIdentity = {
    get: Get, ready: function () { return readyPromise || Promise.resolve(); }, identify: Identify, remember: Remember,
    useGithub: UseGithub, disconnect: Disconnect, absorb: Absorb, ensure: Ensure, flushMail: FlushMail,
    consumeError: ConsumeError, token: function () { return state.token; }, cardHTML: CardHTML, levelHTML: LevelHTML,
    mountFields: MountFields, replyBannerHTML: ReplyBannerHTML, setAvatar: SetAvatar, uploadAvatar: UploadAvatar,
    setWebsite: SetWebsite, websiteOfAvatar: WebsiteHostFromAvatar,
    authorBadge: AuthorBadgeHTML, clientText: ClientText, clientLabel: ClientLabelHTML,
    commentMenu: CommentMenuHTML, avatarPickerHTML: AvatarPickerHTML, avatars: AVATARS.slice()
  };
  if (typeof window !== 'undefined' && window.location) Bootstrap();
})();
