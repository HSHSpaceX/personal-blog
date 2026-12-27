(function () {
  'use strict';

  var moments = [];
  function allMoments(){return window.CommunityPublic?window.CommunityPublic.mergeMoments(moments):moments;}
  function isCommunity(id){return allMoments().some(function(m){return m.id===id&&m.community;});}
  var pendingMedia = [];
  var booted = false;
  var viewedKey='',viewCount=null,likeGeneration=0;
  function Moment_Key(item){return (item.community?'community-':'moment-')+item.id;}
  function Moment_Link(item){return 'moments.html?moment='+encodeURIComponent(Moment_Key(item));}
  function Moment_Selected(){
    var query=new URLSearchParams(location.search);
    if(query.has('moment'))return query.get('moment')||'unknown';
    return /^#(?:community|moment)-[A-Za-z0-9_-]+$/.test(location.hash)?location.hash.slice(1):'';
  }
  function Moment_Visible(){
    var key=Moment_Selected();
    return key?allMoments().filter(function(item){return Moment_Key(item)===key;}):allMoments();
  }
  function Moment_Open(card,edit,comments){
    if(!Moment_Selected()){
      history.pushState({fromFeed:true},'',card.querySelector('.moment-time').href);
      renderFeed(comments);
      window.scrollTo({top:0,behavior:'instant'});
    }else if(comments){
      card.querySelector('.moment-comments')?.scrollIntoView({block:'start'});
    }
    if(edit)$('composer').hidden=false;
  }

  function $(id) {
    return document.getElementById(id);
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, function (char) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char];
    });
  }

  function isAuthed() { return !!window.BlogAuth.user(); }

  function setStatus(el, message, kind) {
    if (!el) return;
    el.textContent = message || '';
    el.className = 'status-line' + (kind ? ' ' + kind : '');
  }

  function pad(value) {
    return String(value).padStart(2, '0');
  }

  function uid(prefix) {
    var now = new Date();
    return (prefix || 'm') + now.getFullYear() + pad(now.getMonth() + 1) + pad(now.getDate()) +
      '-' + pad(now.getHours()) + pad(now.getMinutes()) + pad(now.getSeconds()) +
      '-' + Math.random().toString(36).slice(2, 6);
  }

  /* Supabase 缩图变换：feed 图按显示宽度取图，加载失败回退原图。 */
  function optImg(url, w) {
    if (!url || url.indexOf('/storage/v1/object/public/') < 0) return url;
    return url.replace('/storage/v1/object/public/', '/storage/v1/render/image/public/') +
      '?width=' + w + '&quality=78&resize=contain';
  }
  document.addEventListener('error', function (e) {
    var t = e.target;
    if (t && t.tagName === 'IMG' && t.dataset && t.dataset.orig) {
      t.src = t.dataset.orig;
      delete t.dataset.orig;
    }
  }, true);

  function nowText() {
    var now = new Date();
    return now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate()) +
      ' ' + pad(now.getHours()) + ':' + pad(now.getMinutes());
  }

  function timeAgo(time) {
    var date = new Date(String(time || '').replace(' ', 'T'));
    if (isNaN(date.getTime())) return time || '';
    var minutes = Math.floor((Date.now() - date.getTime()) / 60000);
    if (minutes < 1) return '刚刚';
    if (minutes < 60) return minutes + ' 分钟前';
    var hours = Math.floor(minutes / 60);
    if (hours < 24) return hours + ' 小时前';
    var days = Math.floor(hours / 24);
    if (days < 7) return days + ' 天前';
    return String(time).slice(0, 10);
  }

  var likeState = {};
  function getLiked(id) { return !!(likeState[id] && likeState[id].liked); }
  function getCachedCount(id) { return (likeState[id] && likeState[id].count) || 0; }
  function updateLikeUI(id, row) {
    var btn = document.querySelector('[data-like="' + id + '"]');
    if (!btn) return;
    btn.classList.toggle('liked', row.liked);
    btn.setAttribute('aria-label', row.liked ? '取消点赞' : '点赞');
    btn.querySelector('.moment-action-count').textContent = String(row.count);
  }
  async function refreshLikeCounts() {
    try {
      var token=++likeGeneration,visible=Moment_Visible();
      var groups=await Promise.all(['moment','content'].map(function(kind){
        var ids=visible.filter(function(m){return !!m.community===(kind==='content');}).map(function(m){return m.id;});
        return ids.length?window.BlogData.likes(kind,ids):{};
      }));
      if(token!==likeGeneration)return;
      likeState=Object.assign({},groups[0],groups[1]);
      visible.forEach(function (m) { updateLikeUI(m.id, likeState[m.id] || { liked: false, count: 0 }); });
    } catch (error) { /* offline */ }
  }
  async function toggleMomentLike(id) {
    try { await window.BlogData.toggleLike(isCommunity(id)?'content':'moment', id); await refreshLikeCounts(); }
    catch (error) { if (!(error && error.cancelled)) alert(error.message); }
  }

  function commentSlug(id) {
    return (isCommunity(id)?'community-':'moment-') + id;
  }

  var commentCounts = Object.create(null);
  var countGeneration = 0;
  var openedDuringRefresh = new Set();
  function commentCount(id) { return commentCounts[id] || 0; }

  async function Moment_RefreshCounts() {
    if (!window.BlogData.commentCounts || document.hidden) return;
    var generation = ++countGeneration;
    openedDuringRefresh.clear();
    var items = Moment_Visible();
    var slugs = items.map(function (item) { return (item.community ? 'community-' : 'moment-') + item.id; });
    try {
      var counts = await window.BlogData.commentCounts(slugs);
      if (generation !== countGeneration) return;
      items.forEach(function (item, index) {
        if (openedDuringRefresh.has(item.id)) return;
        commentCounts[item.id] = counts[slugs[index]];
        updateCommentCount(item.id);
      });
    } catch (error) { /* Keep the last counts until the next refresh. */ }
  }

  function commentItemHtml(item, all, owner) {
    var isGuest=!!item.guest;
    var encourage=!isGuest?window.Encouragements?.commentButton(item):null;
    var points=!isGuest?window.ShiguangPoints?.comment(item):null;
    var commentMenu=window.GuestIdentity&&window.GuestIdentity.commentMenu?window.GuestIdentity.commentMenu({
      editHref:item.own&&!item.legacy?'account.html?comment='+encodeURIComponent(item.id)+'#my-comments':'',
      encourageId:encourage?item.id:'',
      pointsId:points?item.id:'',
      pointsLabel:item.nick||item.username||'',
      pointsHidden:points?points.button.hidden:false
    }):'';
    var guestAvatar=item.guest&&item.guest.avatarUrl?item.guest.avatarUrl:'';
    var avatar=guestAvatar||(item.avatar && /^https:\/\//.test(item.avatar) ? item.avatar : (item.nick === 'HSH(站长)' ? 'assets/icon.jpg' : 'assets/avatar-default.jpg'));
    var replies = (all || []).filter(function (entry) {
      return entry.parentId === item.id;
    });
    return '<div class="comment-item moment-comment-item">' +
      '<div class="comment-head' + (isGuest?' is-guest':'') + '"><img class="comment-avatar" src="' + escapeHtml(optImg(avatar, 64)) + '" alt="' + escapeHtml((item.nick || item.username || '用户') + '的头像') + '">' +
      (item.username
        ? '<a class="comment-author" href="profile.html?username=' + encodeURIComponent(item.username) + '">' + escapeHtml(item.nick) + '</a>'
        : (isGuest && item.guest && item.guest.website
          ? '<a class="comment-author guest-name-link" href="https://' + escapeHtml(item.guest.website) + '" target="_blank" rel="noopener nofollow" title="访问他的网站">' + escapeHtml(item.nick) + '</a>'
          : '<strong>' + escapeHtml(item.nick) + '</strong>')) +
      (item.profileId && !item.legacy ? '<span class="comment-level" data-level-user="' + escapeHtml(item.profileId) + '"></span>' : '') +
      (window.BlogCommentUI ? window.BlogCommentUI.guestCard(item) + window.BlogCommentUI.guestLevel(item) : '') +
      (window.GuestIdentity && window.GuestIdentity.authorBadge ? window.GuestIdentity.authorBadge(item, owner) : '') +
      '<span>' + escapeHtml(item.time || '') + '</span>' +
      (item.status === 'pending' ? '<span>待审核</span>' : '') +
      commentMenu +
      '</div>' +
      (item.parentNick ? '<p class="comment-parent-hint">回复 @' + escapeHtml(item.parentNick) + '</p>' : '') +
      '<div class="comment-content">' + (window.CommentMarkdown ? window.CommentMarkdown.buildHtml(item.content, document.baseURI) : '<p>' + escapeHtml(item.content) + '</p>') + '</div>' +
      '<div class="comment-foot">' + (window.GuestIdentity && window.GuestIdentity.clientLabel ? window.GuestIdentity.clientLabel(item) : '') + (window.CommentLikes && item.status === 'approved' && !item.legacy ? window.CommentLikes.button(String(item.id)) : '') +
        '<button type="button" class="comment-reply-btn" data-mcreply="' + escapeHtml(item.id) + '" data-mcnick="' + escapeHtml(item.nick) + '">回复</button>' +
      '</div>' +
      (points?points.records.outerHTML:'') +
      (replies.length ? '<button type="button" class="comment-collapse-toggle" data-collapsed="true">展开 ' + replies.length + ' 条回复</button><div class="comment-replies" hidden>' + replies.map(function (reply) {
        return commentItemHtml(reply, all, owner);
      }).join('') + '</div>' : '') +
    '</div>';
  }

  async function renderMomentComments(id) {
    var panel = document.getElementById('comments-' + id);
    if (!panel) return;
    if(panel.hasAttribute('aria-busy'))return;
    panel.setAttribute('aria-busy','true');
    if(!panel.childNodes.length)panel.textContent='正在加载评论…';
    var data;
    try { data = await window.BlogData.listComments(commentSlug(id)); }
    catch (error) {
      panel.textContent='评论暂时无法加载。';
      var retry=document.createElement('button');retry.type='button';retry.className='btn';retry.textContent='重试';
      retry.onclick=function(){renderMomentComments(id);};panel.appendChild(retry);return;
    } finally {panel.removeAttribute('aria-busy');}
    if (!panel.isConnected) return;
    openedDuringRefresh.add(id);
    commentCounts[id] = data.length;
    var visibleIds = new Set(data.map(function (entry) { return entry.id; }));
    var items = data.filter(function (entry) { return !visibleIds.has(entry.parentId); });
    var moment = Moment_Visible().filter(function (m) { return m.id === id; })[0];
    var owner = moment && moment.author_profile ? { username: moment.author_profile.username || '', displayName: moment.author_profile.display_name || '', avatarUrl: moment.author_profile.avatar_url || '' } : { username: 'hshspacex', displayName: 'HSH(站长)', avatarUrl: 'assets/icon.jpg' };
    panel.innerHTML = '<div class="moment-comment-list">' +
      (items.length ? items.map(function (entry) { return commentItemHtml(entry, data, owner); }).join('') : '<p class="empty-state">还没有评论。</p>') +
      '</div><form class="moment-comment-form" data-moment-form="' + escapeHtml(id) + '">' +
      '<textarea name="content" rows="2" maxlength="2000" placeholder="写下评论（支持 Markdown）…"></textarea>' +
      '<div class="moment-comment-foot"><span class="status-line"></span><button class="comment-submit" type="submit">评论</button></div></form>';
    var box = panel.querySelector('textarea[name="content"]');
    var mform = panel.querySelector('.moment-comment-form');
    if (mform && box && window.GuestIdentity && window.GuestIdentity.mountFields) window.GuestIdentity.mountFields(mform, box);
    if (box && isAuthed()) box.placeholder='写下评论…';
    if (box && window.CommentEditor) window.CommentEditor.enhance(box, { placeholder: '写下评论，支持 Markdown 与图片…' });
    if (window.SiteLightbox) window.SiteLightbox.watch(panel);
    if (window.CommentLikes) window.CommentLikes.decorate(panel);
    if (window.SiteLevels) window.SiteLevels.decorateComments(panel);
    window.ShiguangPoints?.loadComments(panel);
    updateCommentCount(id);
  }

  function updateCommentCount(id) {
    var btn = document.querySelector('[data-comments="' + id + '"]');
    if (!btn) return;
    var num = btn.querySelector('.moment-comment-count');
    if (num) num.textContent = String(commentCount(id));
  }

  /* 点开动态记一次浏览：上报并更新该条的浏览量芯片。 */
  function Moment_ReportView(card) {
    var chip = card && card.querySelector('[data-moment-views]');
    if (!chip || !window.PageViews) return;
    var key=chip.getAttribute('data-moment-views');
    if(viewedKey!==key){
      viewedKey=key;
      viewCount=window.PageViews.hit('moment:'+key);
    }
    viewCount.then(function(n){Moment_ShowViews(chip,n);});
  }
  function Moment_ShowViews(chip,n){
    if(typeof n!=='number'||!chip.isConnected)return;
    chip.querySelector('[data-moment-view-count]').textContent=String(n);
    chip.hidden=false;
  }
  function Moment_ReadViews(list){
    var chips=Array.from(list.querySelectorAll('[data-moment-views]'));
    if(!window.PageViews?.counts||!chips.length)return;
    var keys=chips.map(function(chip){return 'moment:'+chip.dataset.momentViews;});
    window.PageViews.counts(keys).then(function(counts){
      chips.forEach(function(chip,i){Moment_ShowViews(chip,counts.get(keys[i])||0);});
    }).catch(function(){ /* Counts are optional. */ });
  }

  async function submitMomentComment(form) {
    var id = form.getAttribute('data-moment-form');
    var content = form.querySelector('[name="content"]').value.trim();
    var status = form.querySelector('.status-line');
    var button = form.querySelector('button[type="submit"]');
    if (!content) { setStatus(status, '请输入评论内容。', 'err'); return; }
    if (Array.from(content).length > 2000) { setStatus(status, '评论不能超过 2000 字。', 'err'); return; }
    button.disabled = true;
    try {
      if (!window.BlogAuth.user()) {
        /* 未登录访客：确认访客身份（名字+邮箱或 GitHub）后以访客身份评论，只支持纯文字。 */
        var guest=window.GuestIdentity;
        if (!guest) { setStatus(status, '访客评论暂时不可用，请稍后再试。', 'err'); return; }
        if (Array.from(content).length > 1000) { setStatus(status, '游客评论不能超过 1000 字，登录后可发表更长评论。', 'err'); return; }
        if (/!\[[^\]]*\]\(/.test(content) || /<\s*(?:img|picture|svg|video|audio|iframe|object|embed)\b/i.test(content) || /data:image\//i.test(content) || /https?:\/\/[^\s)]+\.(?:png|jpe?g|gif|webp|svg|bmp|avif)\b/i.test(content)) { setStatus(status, '访客评论不支持图片，请用文字和链接。', 'err'); return; }
        var fields=form._guestFields, info=fields?fields.values():{name:'',email:'',githubLinked:false,token:guest.token()};
        if (!info.githubLinked) {
          if (!info.name) { setStatus(status, '请填写你的名字。', 'err'); return; }
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(info.email)) { setStatus(status, '请填写正确的邮箱地址（用于接收回复提醒，不会公开）。', 'err'); return; }
        }
        setStatus(status, '正在提交…');
        var guestSaved=await window.BlogData.addGuestComment(commentSlug(id), content, { token: info.token || '', name: info.githubLinked ? '' : info.name, email: info.githubLinked ? '' : info.email, avatar: info.githubLinked ? undefined : info.avatarSend, website: info.githubLinked ? undefined : info.websiteSend, parentId: form._replyTarget && form._replyTarget.id });
        guest.absorb(guestSaved);
        await renderMomentComments(id);
        var guestNext=document.querySelector('[data-moment-form="' + id + '"] .status-line');
        setStatus(guestNext, '评论已提交，审核通过后公开可见。', 'ok');
        return;
      }
      setStatus(status, '正在提交…');
      await window.BlogData.addComment(commentSlug(id), content, form._replyTarget && form._replyTarget.id);
      await renderMomentComments(id);
      var next = document.querySelector('[data-moment-form="' + id + '"] .status-line');
      setStatus(next, '评论已提交，审核通过后公开可见。', 'ok');
    } catch (error) { setStatus(status, '提交失败：' + error.message, 'err'); }
    finally { button.disabled = false; }
  }

  function setReplyTo(form, commentId, nick) {
    form._replyTarget = { id: commentId, nick: nick };
    clearReplyBanner(form);
    var banner = document.createElement('div');
    banner.className = 'comment-reply-banner';
    banner.innerHTML = window.GuestIdentity && window.GuestIdentity.replyBannerHTML
      ? window.GuestIdentity.replyBannerHTML(nick, '')
      : '回复 @' + escapeHtml(nick) + ' <button type="button" class="comment-reply-cancel" aria-label="取消回复">×</button>';
    form.insertBefore(banner, form.firstChild);
    banner.querySelector('.comment-reply-cancel').addEventListener('click', function () {
      form._replyTarget = null;
      clearReplyBanner(form);
    });
  }

  function clearReplyBanner(form) {
    var old = form.querySelector('.comment-reply-banner');
    if (old) old.remove();
  }

  function renderFeed(scrollComments) {
    var list = $('momentList');
    if (!list) return;
    var key=Moment_Selected(), visible=Moment_Visible();
    countGeneration++;
    $('momentHeading').textContent=key?'动态详情':'动态';
    document.title=$('momentHeading').textContent+' - 拾光手记';
    $('momentBack').hidden=!key;$('momentIntro').hidden=!!key;$('composeFilter').hidden=!!key;
    list.classList.toggle('moment-detail',!!key);
    syncPanels();
    if(!key){viewedKey='';viewCount=null;}
    if(key&&!visible.length){list.innerHTML='<p class="empty-state">这条动态已删除或暂未公开。</p>';return;}
    if (!visible.length) {
      list.innerHTML = '<p class="empty-state">还没有动态' + (isAuthed() ? ',写下第一条吧。' : '。') + '</p>';
      return;
    }
    var sorted = visible.slice().sort(function (a, b) {
      return String(b.time || '').localeCompare(String(a.time || ''));
    });
    var authed = isAuthed();
    list.innerHTML = sorted.map(function (item) {
      var liked = getLiked(item.id);
      var count = getCachedCount(item.id);
      var author=item.author_profile||{
        username:'hshspacex',
        display_name:item.author||'HSH(站长)',
        avatar_url:item.avatar&&/^https:\/\//.test(item.avatar)?item.avatar:'assets/icon.jpg'
      };
      var displayName=author.display_name||author.username||'作者';
      var authorLink='profile.html?username='+encodeURIComponent(author.username||'');
      var authorAvatar=window.PublicCards?window.PublicCards.avatar(author.avatar_url):'assets/icon.jpg';
      var share=window.Encouragements?.shareButton(Moment_Link(item),
        item.text?.slice(0,80)||'拾光手记动态','分享这条动态');
      var encourage=window.Encouragements?.contentButton('moment',item);
      var encourageMenu=encourage&&window.GuestIdentity&&window.GuestIdentity.commentMenu?window.GuestIdentity.commentMenu({
        encourageKind:'moment',
        encourageId:item.community?'item:'+item.id:String(item.id)
      }):'';
      return '<article class="moment-card" id="' + (item.community?'community-':'moment-') + escapeHtml(item.id) + '">' +
        '<a class="moment-avatar" href="'+escapeHtml(authorLink)+'"><img data-avatar-user="'+escapeHtml(author.username||'')+'" src="'+escapeHtml(optImg(authorAvatar,96))+'" data-orig="'+escapeHtml(authorAvatar)+'" alt="'+escapeHtml((author.display_name||author.username||'用户')+'的头像')+'"></a>' +
        '<div class="moment-body">' +
          '<div class="moment-head">' +
            '<a class="moment-name" href="'+escapeHtml(authorLink)+'">'+escapeHtml(displayName)+' / @'+escapeHtml(author.username||'')+'</a>' +
            '<a class="moment-time" href="'+Moment_Link(item)+'" title="' + escapeHtml(item.time || '') + '">' + escapeHtml(timeAgo(item.time)) + '</a>' +
            '<span class="views-chip moment-views" data-moment-views="' + escapeHtml((item.community ? 'community-' : '') + item.id) + '" hidden><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg><span data-moment-view-count>0</span>&nbsp;次浏览</span>' +
          '</div>' +
          (item.document&&window.CommunityPublic ? '<div class="moment-text prose">'+window.CommunityPublic.bodyHTML(item.public_item)+'</div>' : (item.text ? '<p class="moment-text">' + escapeHtml(item.text).replace(/\n/g, '<br>') + '</p>' : '')) +
          (item.media && item.media.length
            ? '<div class="moment-media-grid moment-media-' + Math.min(item.media.length, 4) + '">' + item.media.map(function (m, i) {
                if (m.type && m.type.indexOf('video/') === 0) {
                  return '<div class="moment-media-item moment-media-video"><video src="' + escapeHtml(m.src) + '" controls playsinline preload="none"></video></div>';
                }
                if(m.type&&!m.type.startsWith('image/'))return '<p><a href="'+escapeHtml(m.src)+'" target="_blank" rel="noopener noreferrer">'+escapeHtml(m.name||'附件')+'</a></p>';
                return '<div class="moment-media-item moment-media-img"><img src="' + escapeHtml(optImg(m.src, 900)) + '" data-orig="' + escapeHtml(m.src) + '" alt="配图' + (i + 1) + '" loading="lazy" decoding="async"></div>';
              }).join('') + '</div>'
            : (item.image ? '<div class="moment-media-grid moment-media-1"><div class="moment-media-item moment-media-img"><img src="' + escapeHtml(optImg(item.image, 900)) + '" data-orig="' + escapeHtml(item.image) + '" alt="动态配图" loading="eager" decoding="async"></div></div>' : '')) +
          '<div class="moment-actions">' +
            '<button class="moment-action-btn moment-like-btn' + (liked ? ' liked' : '') + '" type="button" data-like="' + escapeHtml(item.id) + '" aria-label="' + (liked ? '取消点赞' : '点赞') + '">' +
              '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 21s-7.6-4.9-10-9.4C.4 8.5 2.5 4.9 6 4.9c2 0 3.4 1.1 4.2 2.4h3.6c.8-1.3 2.2-2.4 4.2-2.4 3.5 0 5.6 3.6 4 6.7C19.6 16.1 12 21 12 21z"/></svg>' +
              '<span class="moment-action-count">' + count + '</span>' +
            '</button>' +
            (share?.outerHTML||'') + (encourageMenu || encourage?.outerHTML || '') +
            '<button class="moment-action-btn moment-comment-btn" type="button" data-comments="' + escapeHtml(item.id) + '" aria-label="评论这条动态" title="评论">' +
              '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>' +
              '<span class="moment-action-count moment-comment-count">' + commentCount(item.id) + '</span>' +
            '</button>' +
            '<div class="moment-actions-right">' +
            (authed && item.public_item && item.public_item.author.id===window.BlogAuth.user().id ? '<button class="moment-delete" type="button" data-compose-delete="' + escapeHtml(item.public_item.id) + '" aria-label="删除这条动态" title="删除">' +
              '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>' +
              '</button>' : '') +
            (authed && item.public_item && item.public_item.author.id===window.BlogAuth.user().id ? '<button class="moment-edit-btn" type="button" data-compose-edit="' + escapeHtml(item.public_item.revision_id) + '" aria-label="编辑这条动态" title="编辑">' +
              '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"/></svg>' +
              '</button>' : '') +
            '</div>' +
          '</div>' +
          '<div class="moment-comments" id="comments-' + escapeHtml(item.id) + '" hidden></div>' +
        '</div>' +
      '</article>';
    }).join('');
    document.dispatchEvent(new Event('moments-feed-render'));
    if(key){
      var panel=$('comments-'+sorted[0].id);
      panel.hidden=false;
      Moment_ReportView(list.querySelector('.moment-card'));
      renderMomentComments(sorted[0].id).then(function(){
        if(scrollComments&&panel.isConnected)panel.scrollIntoView({block:'start'});
      });
    }else{
      Moment_ReadViews(list);
      Moment_RefreshCounts();
    }
    refreshLikeCounts();
    if (window.SiteLightbox) window.SiteLightbox.watch(list);
  }

  function syncPanels() {
    $('composer').hidden=!window.BlogAuth.user()||!!Moment_Selected()&&!new URLSearchParams(location.search).has('revision');
  }
  function bindEvents() {
    $('momentList').addEventListener('click', function (event) {
      var likeBtn = event.target.closest('[data-like]');
      if (likeBtn) {
        toggleMomentLike(likeBtn.getAttribute('data-like'));
        return;
      }
      var commentBtn = event.target.closest('[data-comments]');
      var card=event.target.closest('.moment-card'),edit=event.target.closest('[data-compose-edit]');
      if(card&&(commentBtn||edit)){
        Moment_Open(card,!!edit,!!commentBtn);
        return;
      }
      if(card&&!Moment_Selected()&&!event.target.closest('a,button,input,textarea,select,video,audio,.moment-media-item,.moment-actions,[contenteditable]')&&
         !window.getSelection()?.toString()){
        Moment_Open(card,false,false);
        return;
      }

      var toggleBtn = event.target.closest('.comment-collapse-toggle');
      if (toggleBtn) {
        var repliesDiv = toggleBtn.nextElementSibling;
        if (!repliesDiv || !repliesDiv.classList.contains('comment-replies')) return;
        var collapsed = toggleBtn.getAttribute('data-collapsed') === 'true';
        repliesDiv.hidden = !collapsed;
        toggleBtn.setAttribute('data-collapsed', String(!collapsed));
        var count = repliesDiv.querySelectorAll('.comment-item').length;
        toggleBtn.textContent = collapsed ? '收起回复' : '展开 ' + count + ' 条回复';
        return;
      }
      var replyBtn = event.target.closest('[data-mcreply]');
      if (replyBtn) {
        var momentId = replyBtn.closest('.moment-comments').id.replace('comments-', '');
        var form = document.querySelector('[data-moment-form="' + momentId + '"]');
        if (!form) return;
        setReplyTo(form, replyBtn.getAttribute('data-mcreply'), replyBtn.getAttribute('data-mcnick'));
        form.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
    });
    $('momentList').addEventListener('submit', function (event) {
      var form = event.target.closest('[data-moment-form]');
      if (form) {
        event.preventDefault();
        submitMomentComment(form);
      }
    });
  }

  function boot() {
    if (booted) return;
    booted = true;
    moments = window.BLOG_MOMENTS || [];
    bindEvents();
    window.addEventListener('popstate',function(){renderFeed();});
    document.addEventListener('moment-edit-start',function(event){
      var item=allMoments().find(function(m){return m.public_item?.id===event.detail.itemId;});
      if(!item||Moment_Selected()===Moment_Key(item))return;
      var card=$(Moment_Key(item));
      if(!card)return;
      history.pushState({fromFeed:true},'',Moment_Link(item));
      renderFeed();
      $('composer').hidden=false;
    });
    renderFeed();
    var lastRefresh = document.hidden ? 0 : Date.now();
    function Moment_UpdateVisible() {
      if (document.hidden) return;
      document.querySelectorAll('#momentList .moment-time[title]').forEach(function (stamp) {
        stamp.textContent = timeAgo(stamp.title);
      });
      if (Date.now() - lastRefresh < 180000) return;
      lastRefresh = Date.now();
      refreshLikeCounts();
      Moment_RefreshCounts();
    }
    window.setInterval(Moment_UpdateVisible, 60000);
    document.addEventListener('visibilitychange', Moment_UpdateVisible);
    document.addEventListener('blog-auth-change', function () {
      countGeneration++;
      commentCounts = Object.create(null);
      syncPanels();
      renderFeed();
    });
  }

  if (window.BLOG_MOMENTS && (!window.CommunityPublic || window.COMMUNITY_PUBLIC)) {
    boot();
  } else {
    document.addEventListener('posts-ready', boot, { once: true });
  }
})();
