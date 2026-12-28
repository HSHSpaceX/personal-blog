(function () {
  'use strict';
  var auth = window.BlogAuth;
  function db() { return auth.client(); }
  function Backend_FormatError(error) { return error && (['PGRST202','PGRST205','42883','42P01'].includes(error.code) || /Could not find (?:the function|the table).*schema cache/i.test(error.message||'')) ? '当前 Supabase 环境缺少所需表或 RPC，请站长核对项目配置、执行 migrations 并刷新 schema cache。操作未完成。' : error.message; }
  function value(result) { if (result.error) {var error=new Error(Backend_FormatError(result.error));error.code=result.error.code;throw error;} return result.data; }
  function requireLogin() { return auth.requireUser().id; }
  /* 从 User-Agent 解析操作系统 / 浏览器（评论卡片左下角「发自 OS · 浏览器」）。
   * iPadOS 默认请求桌面版网站时 UA 与 macOS 相同，用触摸点数补充识别 iPad。 */
  function DetectClient(ua) {
    var useNavigator = ua == null && typeof navigator !== 'undefined';
    var text = String(ua != null ? ua : (useNavigator ? navigator.userAgent : '') || '');
    var touch = useNavigator && Number(navigator.maxTouchPoints) > 1;
    var os = '其他';
    if (/HarmonyOS|OpenHarmony/i.test(text)) os = '鸿蒙';
    else if (/iPad/i.test(text) || (/Macintosh|Mac OS X/i.test(text) && touch)) os = 'iPadOS';
    else if (/iPhone|iPod/i.test(text)) os = 'iOS';
    else if (/Android/i.test(text)) os = 'Android';
    else if (/Windows NT|Windows/i.test(text)) os = 'Windows';
    else if (/CrOS/i.test(text)) os = 'ChromeOS';
    else if (/Macintosh|Mac OS X/i.test(text)) os = 'macOS';
    else if (/Linux/i.test(text)) os = 'Linux';
    var browser = '其他';
    if (/Edg(e|A|iOS)?\//.test(text) || /Edge\//.test(text)) browser = 'Edge';
    else if (/SamsungBrowser\//i.test(text)) browser = 'Samsung';
    else if (/OPR\/|Opera[ /]/i.test(text)) browser = 'Opera';
    else if (/Firefox\/|FxiOS\//i.test(text)) browser = 'Firefox';
    else if (/MicroMessenger\//i.test(text)) browser = '微信';
    else if (/MQQBrowser/i.test(text)) browser = 'QQ浏览器';
    else if (/Chrome\/|CriOS\//.test(text)) browser = 'Chrome';
    else if (/Safari\//.test(text) && /Version\//.test(text)) browser = 'Safari';
    return { os: os.slice(0, 24), browser: browser.slice(0, 24) };
  }
  /* 评论日期统一按北京时间（Asia/Shanghai）展示，避免 UTC 零点前后显示成昨天。 */
  var Comment_DateFormat = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' });
  function Comment_LocalDate(value) {
    if (value instanceof Date) return Comment_DateFormat.format(value);
    var text = String(value || '');
    if (!text) return '';
    var date = new Date(text);
    return Number.isFinite(date.getTime()) ? Comment_DateFormat.format(date) : text.slice(0, 10);
  }
  function normalizeComment(row, profiles, guests) {
    var profile = row.user_id && profiles[row.user_id];
    var author = row.guest_author_id && guests && guests[row.guest_author_id];
    var guest = author ? {
      id: author.id, provider: author.provider, name: author.display_name || '',
      githubLogin: author.github_login || '', avatarUrl: author.avatar_url || '', emailHint: author.email_hint || '',
      website: author.website || ''
    } : (!row.user_id ? { id: null, provider: 'legacy', name: row.legacy_author_name || '游客', githubLogin: '', avatarUrl: '', emailHint: '' } : null);
    return {
      id: row.id, slug: row.post_slug, parentId: row.parent_id,
      nick: (author && author.display_name) || row.legacy_author_name || (profile && (profile.display_name || profile.username)) || (row.user_id ? '站内读者' : '已注销用户'),
      username: profile && profile.username,
      profileId: row.user_id,
      avatar: author && author.avatar_url ? author.avatar_url : (profile && (window.CommunityPublic?.imageURL?.(profile.avatar_url) || profile.avatar_url)),
      time: Comment_LocalDate(row.created_at), content: row.content, status: row.status,
      own: !!(auth.user() && row.user_id === auth.user().id),
      guest: guest, guestId: author ? author.id : null,
      clientOs: row.client_os || '', clientBrowser: row.client_browser || ''
    };
  }
  /* 访客作者资料（公开列：不含邮箱/token）。旧库或测试桩没有该表时静默为空。 */
  async function Comment_Guests(client, rows) {
    var ids = [...new Set(rows.map(function (row) { return row.guest_author_id; }).filter(Boolean))];
    var guests = Object.create(null);
    for (var start = 0; start < ids.length; start += 80) {
      try {
        var query = client.from('guest_authors').select('id,provider,display_name,github_login,avatar_url,email_hint,website').in('id', ids.slice(start, start + 80));
        if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) query.abortSignal(AbortSignal.timeout(4000));
        var result = await query;
        if (result && result.error) continue;
        (result && result.data || []).forEach(function (author) { guests[author.id] = author; });
      } catch (error) { /* 访客资料是可选的展示增强。 */ }
    }
    return guests;
  }
  async function Comment_Profiles(client, rows) {
    var ids = [...new Set(rows.map(function (row) { return row.user_id; }).filter(Boolean))];
    var profiles = Object.create(null);
    for (var start = 0; start < ids.length; start += 80) {
      try {
        var query = client.from('profiles').select('id,username,display_name,avatar_url').in('id', ids.slice(start, start + 80));
        if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) query.abortSignal(AbortSignal.timeout(4000));
        value(await query).forEach(function (profile) { profiles[profile.id] = profile; });
      } catch (error) { /* Avatar and display name are optional. */ }
    }
    return profiles;
  }
  async function listComments(slug) {
    if (!auth.configured()) return ((window.SITE_COMMENTS || {})[slug] || []).map(function (item) {
      return { id: item.id, slug: slug, parentId: item.parentId, nick: item.nick, time: item.time, content: item.content, status: 'approved', legacy: true };
    });
    var client, onlyApproved = false;
    try {
      await auth.ready();
      client = db();
    } catch (error) {
      if (!auth.publicClient) throw error;
      client = auth.publicClient();
      onlyApproved = true;
    }
    var rows = [], size = 200, page;
    do {
      var query = client.from('comments').select('id,post_slug,parent_id,user_id,legacy_author_name,guest_author_id,created_at,content,status,client_os,client_browser')
        .eq('post_slug', slug).in('status', onlyApproved ? ['approved'] : ['approved', 'pending'])
        .order('created_at', { ascending: true }).order('id', { ascending: true });
      page = value(await query.range(rows.length, rows.length + size - 1));
      rows = rows.concat(page);
    } while (page.length === size);
    var profiles = await Comment_Profiles(client, rows);
    var guests = await Comment_Guests(client, rows);
    return rows.map(function (row) { return normalizeComment(row, profiles, guests); });
  }
  async function addComment(slug, content, parentId) {
    var actor = auth.user();
    await auth.ready();
    var id = requireLogin();
    if (actor && actor.id !== id) throw new Error('登录账号已变化，请重新提交。');
    var status = typeof auth.isAdmin === 'function' && auth.isAdmin() ? 'approved' : 'pending';
    var client = DetectClient();
    return value(await db().from('comments').insert({ post_slug: slug, content: content, parent_id: parentId || null, user_id: id, status: status, client_os: client.os, client_browser: client.browser }).select().single());
  }
  /* 访客评论（全站开放，无需登录）：走同源 Pages Function（/api/guest-comment）。
   * 访客要么提供名字 + 邮箱（不设置头像），要么带着 GitHub 关联拿到的访客 token；
   * 只接受纯文字（≤1000 字）；图片只能由登录用户通过资源中心上传。 */
  async function addGuestComment(slug, content, options) {
    var opts = options || {};
    var client = DetectClient();
    var body = { slug: slug, content: content, nick: opts.name || opts.nick || '', email: opts.email || '', token: opts.token || '', parentId: opts.parentId || null, clientOs: client.os, clientBrowser: client.browser };
    if (opts.avatar !== undefined) body.avatar = opts.avatar;
    if (opts.website !== undefined) body.website = opts.website;
    var response = await fetch('/api/guest-comment', {
      method: 'POST', credentials: 'omit', redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    var payload = null;
    try { payload = await response.json(); } catch (error) { payload = null; }
    if (!response.ok) {
      var messages = { images_not_allowed: '访客评论不能包含图片，请用文字和链接。', content_too_long: '游客评论不能超过 1000 字，登录后可发表更长评论。', empty_content: '请输入评论内容。', slug_not_allowed: '这个页面暂时不能评论。', invalid_parent: '原评论不可回复。', name_required: '请填写你的名字。', email_invalid: '请填写正确的邮箱地址。' };
      throw new Error((payload && messages[payload.code]) || '访客评论暂时不可用，请稍后再试。');
    }
    var comment = payload && payload.comment;
    if (!comment || !comment.id) throw new Error('访客评论暂时不可用，请稍后再试。');
    return {
      id: comment.id, slug: slug, parentId: opts.parentId || null, nick: comment.nick, time: comment.time || Comment_LocalDate(new Date()),
      content: comment.content, status: 'pending', guest: true, token: comment.token || '', provider: comment.provider || 'email',
      githubLogin: comment.github_login || '', avatarUrl: comment.avatar_url || '', emailHint: comment.email_hint || '',
      website: comment.website || ''
    };
  }
  async function listModeration() {
    await auth.ready(); auth.requireAdmin();
    return value(await db().from('comments').select('*').order('created_at', { ascending: false }));
  }

  async function Comment_CountBySlug(slugs) {
    var counts = Object.create(null);
    slugs.forEach(function (slug) { counts[slug] = 0; });
    await auth.ready();
    if (!auth.configured()) {
      slugs.forEach(function (slug) { counts[slug] = (window.SITE_COMMENTS?.[slug] || []).length; });
      return counts;
    }
    // Use the viewer's existing comment policies, including their own pending replies.
    for (var start = 0; start < slugs.length; start += 30) {
      var batch = slugs.slice(start, start + 30);
      var offset = 0;
      for (;;) {
        var rows = value(await db().from('comments').select('post_slug')
          .in('post_slug', batch).in('status', ['approved', 'pending'])
          .order('id').range(offset, offset + 499));
        rows.forEach(function (row) { counts[row.post_slug]++; });
        if (rows.length < 500) break;
        offset += rows.length;
      }
    }
    return counts;
  }
  async function listLatestComments(limit) {
    await auth.ready();
    if (!auth.configured()) return [];
    var size = Number(limit) || 9;
    var rows = value(await db().from('comments')
      .select('id,post_slug,user_id,legacy_author_name,guest_author_id,created_at,content,status,client_os,client_browser').eq('status', 'approved')
      .order('created_at', { ascending: false }).limit(size));
    var profiles = await Comment_Profiles(db(), rows);
    var guests = await Comment_Guests(db(), rows);
    return rows.filter(function (row) { return row.status === 'approved'; })
      .map(function (row) { return normalizeComment(row, profiles, guests); });
  }

  var personalGeneration = 0;
  if (typeof document !== 'undefined') document.addEventListener('blog-auth-change', function () { personalGeneration++; });
  async function personalRpc(name, args) {
    var actor = auth.user(), token = personalGeneration;
    await auth.ready();
    if (actor && (!auth.user() || actor.id !== auth.user().id || token !== personalGeneration)) throw Error('账号已变化。');
    actor = auth.requireUser(); token = personalGeneration;
    var result = value(await db().rpc(name, args));
    if (!auth.user() || auth.user().id !== actor.id || token !== personalGeneration) throw Error('账号已变化。');
    return result;
  }
  async function listNotifications(offset, limit) {
    await auth.ready(); if (!auth.user()) return [];
    return personalRpc('notifications_page', { p_limit: limit || 20, p_offset: offset || 0 });
  }
  async function notificationCount(includeDM) {
    await auth.ready(); if (!auth.user()) return 0;
    return Number(await personalRpc('notification_unread_count', { p_include_dm: includeDM === true }));
  }
  async function markNotificationsRead(id) {
    await auth.ready(); if (!auth.user()) return;
    await personalRpc('notification_mark_read', { p_id: id || null });
  }
  async function dmUnreadCount() {
    await auth.ready(); if (!auth.user()) return 0;
    return Number(await personalRpc('dm_unread_count', {}));
  }
  async function Coin_ListEncouragements(slug, before) {
    await auth.ready();
    if (!auth.configured()) return {available:false,entries:[]};
    return value(await db().rpc('community_article_encouragements', {
      p_slug:slug, p_before:before?.created_at||null, p_before_id:before?.id||null
    }));
  }
  function Coin_Balance() {
    return personalRpc('community_coin_balance');
  }
  function Coin_Statement(direction,before) {
    return personalRpc('community_coin_statement', {
      p_direction:direction, p_before:before?.created_at||null, p_before_id:before?.id||null
    });
  }
  function Coin_SendEncouragement(slug,amount,reason,requestId) {
    return personalRpc('community_send_encouragement', {
      p_slug:slug, p_amount:amount, p_reason:reason, p_request_id:requestId
    });
  }
  async function Coin_TargetEncouragements(kind,id,before) {
    await auth.ready();
    if(!auth.configured()) return {available:false,entries:[]};
    return value(await db().rpc('community_target_encouragements', {
      p_target_kind:kind, p_target_id:id, p_before:before?.created_at||null, p_before_id:before?.id||null
    }));
  }
  function Coin_SendTargetEncouragement(kind,id,amount,reason,requestId) {
    return personalRpc('community_send_target_encouragement', {
      p_target_kind:kind, p_target_id:id, p_amount:amount, p_reason:reason, p_request_id:requestId
    });
  }
  async function Points_ReadPublic(name,args) {
    await auth.ready();
    var client=auth.publicClient?auth.publicClient():db();
    return value(await client.rpc(name,args));
  }
  function Points_TargetPage(kind,id,before) {
    return Points_ReadPublic('community_target_points',{
      p_target_kind:kind,p_target_id:id,p_before:before?.created_at||null,p_before_id:before?.id||null
    });
  }
  function Points_CommentPages(ids) {
    return Points_ReadPublic('community_comment_points',{p_comment_ids:ids});
  }
  function Points_SentPage(before) {
    auth.requireAdmin();
    return personalRpc('community_points_sent',{p_before:before?.created_at||null,p_before_id:before?.id||null});
  }
  function Points_Grant(kind,id,amount,reason,requestId) {
    auth.requireAdmin();
    return personalRpc('community_grant_points',{
      p_target_kind:kind,p_target_id:id,p_amount:amount,p_reason:reason,p_request_id:requestId
    });
  }
  function Points_SearchRecipients(query) {
    auth.requireAdmin();
    return Points_ReadPublic('profile_search',{p_query:query,p_limit:12,p_offset:0});
  }
  async function messageUnreadCount() {
    var values = await Promise.all([notificationCount(false), dmUnreadCount()]);
    return values[0] + values[1];
  }
  async function moderateComment(id, status, reason, expectedContent) {
    await auth.ready(); auth.requireAdmin();
    if (!['approved', 'rejected'].includes(status)) throw new Error('无效审核状态。');
    value(await db().rpc('community_moderate_comment',{p_comment_id:id,p_decision:status,p_rejection_reason:reason||null,p_expected_content:expectedContent===undefined?null:expectedContent}));
  }
  async function deleteComment(id) {
    await auth.ready(); auth.requireAdmin();
    value(await db().from('comments').delete().eq('id', id));
  }
  async function likes(type, ids) {
    await auth.ready();
    if (!auth.configured() || !ids.length) return {};
    if (!['post', 'comment', 'moment', 'album', 'content'].includes(type)) throw new Error('无效点赞类型。');
    var out = {};
    var uniqueIds = Array.from(new Set(ids.map(String)));
    for (var start = 0; start < uniqueIds.length; start += 100) {
      var batch = uniqueIds.slice(start, start + 100);
      batch.forEach(function (id) { out[id] = { count: 0, liked: false }; });
      var counts = value(await db().rpc('like_counts', { p_target_type: type, p_target_ids: batch }));
      (Array.isArray(counts) ? counts : []).forEach(function (row) { if (out[row.target_id]) out[row.target_id].count = Number(row.like_count) || 0; });
      if (auth.user()) {
        var mine = value(await db().from('likes').select('target_id')
          .eq('user_id', auth.user().id).eq('target_type', type).in('target_id', batch));
        mine.forEach(function (row) { out[row.target_id].liked = true; });
      } else {
        var guestToken = window.GuestIdentity && window.GuestIdentity.token ? window.GuestIdentity.token() : '';
        if (guestToken) {
          try {
            var liked = value(await auth.publicClient().rpc('community_guest_liked', { p_token: guestToken, p_target_type: type, p_target_ids: batch }));
            (Array.isArray(liked) ? liked : []).forEach(function (id) { if (out[id]) out[id].liked = true; });
          } catch (error) { /* 访客点赞状态读取失败时按未点赞显示 */ }
        }
      }
    }
    return out;
  }
  async function followerCount(targetId) {
    await auth.ready();
    if (!auth.configured()) return 0;
    return Number(value(await db().rpc('follower_count', { p_target_id: targetId })));
  }
  async function userLikeCount(userId) {
    await auth.ready();
    if (!auth.configured()) return 0;
    return Number(value(await db().rpc('user_like_count', { p_user_id: userId })));
  }
  async function toggleLike(type, id) {
    await auth.ready();
    if (!auth.configured()) throw new Error('Supabase 尚未配置。');
    if (!auth.user()) {
      /* 访客点赞：需要访客身份（名字+邮箱或 GitHub），由 community_guest_like 切换。 */
      var guest = window.GuestIdentity;
      if (!guest || !guest.ensure) throw new Error('访客需要先填写名字和邮箱。');
      var token = await guest.ensure();
      if (!token) { var cancelled = new Error('需要先确认访客身份才能点赞。'); cancelled.cancelled = true; throw cancelled; }
      var result = value(await auth.publicClient().rpc('community_guest_like', { p_token: token, p_target_type: type, p_target_id: id }));
      return !!(result && result.liked);
    }
    var userId = requireLogin();
    var existing = value(await db().from('likes').select('user_id').eq('user_id', userId).eq('target_type', type).eq('target_id', id));
    if (existing.length) value(await db().from('likes').delete().eq('user_id', userId).eq('target_type', type).eq('target_id', id));
    else value(await db().from('likes').insert({ user_id: userId, target_type: type, target_id: id }));
    return !existing.length;
  }
  async function getProfile(id) {
    await auth.ready();
    if (!auth.configured()) return null;
    return value(await db().from('profiles').select('id,username,display_name,avatar_url,bio').eq('id', id).maybeSingle());
  }
  async function saveProfile(changes, expectedActor) {
    await auth.ready();
    var id = requireLogin();
    if(expectedActor && id!==expectedActor)throw Error('账号已变化。');
    return value(await db().from('profiles').update(changes).eq('id', id).select().single());
  }
  async function uploadAvatar(file, expectedActor) {
    await auth.ready();
    var id = requireLogin();
    if(expectedActor && id!==expectedActor)throw Error('账号已变化。');
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 2 * 1024 * 1024) throw new Error('头像须为 2 MB 内的 JPG、PNG 或 WebP。');
    var ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[file.type];
    var path = id + '/avatar-' + Date.now() + '.' + ext;
    value(await db().storage.from('avatars').upload(path, file, { contentType: file.type, upsert: false }));
    var url = db().storage.from('avatars').getPublicUrl(path).data.publicUrl;
    await saveProfile({ avatar_url: url }, id);
    return url;
  }
  async function following(targetId) {
    await auth.ready();
    if (!auth.user()) return false;
    return value(await db().from('follows').select('follower_id').eq('follower_id', auth.user().id).eq('target_id', targetId)).length > 0;
  }
  async function toggleFollow(targetId) {
    await auth.ready();
    var id = requireLogin();
    if (id === targetId) throw new Error('不能关注自己。');
    var has = await following(targetId);
    if (has) value(await db().from('follows').delete().eq('follower_id', id).eq('target_id', targetId));
    else value(await db().from('follows').insert({ follower_id: id, target_id: targetId }));
    return !has;
  }
  async function Review_Count(){await auth.ready();auth.requireAdmin();return Number(value(await db().rpc('community_review_count')));}
  window.BlogData = {reviewCount:Review_Count, errorMessage:Backend_FormatError, listComments: listComments, addComment: addComment, addGuestComment: addGuestComment, listModeration: listModeration,
    coinBalance:Coin_Balance, coinStatement:Coin_Statement, articleEncouragements:Coin_ListEncouragements, sendEncouragement:Coin_SendEncouragement,
    targetEncouragements:Coin_TargetEncouragements, sendTargetEncouragement:Coin_SendTargetEncouragement,
    targetPoints:Points_TargetPage, commentPoints:Points_CommentPages, pointsSent:Points_SentPage,
    grantPoints:Points_Grant, pointsRecipients:Points_SearchRecipients,
    listLatestComments: listLatestComments, commentCounts: Comment_CountBySlug,
    listNotifications: listNotifications, notificationCount: notificationCount, markNotificationsRead: markNotificationsRead, dmUnreadCount: dmUnreadCount, messageUnreadCount: messageUnreadCount,
    moderateComment: moderateComment, deleteComment: deleteComment, likes: likes, toggleLike: toggleLike,
    followerCount: followerCount, userLikeCount: userLikeCount,
    getProfile: getProfile, saveProfile: saveProfile, uploadAvatar: uploadAvatar, following: following, toggleFollow: toggleFollow };
})();
