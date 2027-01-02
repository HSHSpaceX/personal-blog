(function () {
  'use strict';

  var posts = (window.CommunityPublic ? window.CommunityPublic.mergePosts(window.BLOG_POSTS) : window.BLOG_POSTS || []);
  var postUrl = window.BlogUrls.postUrl;
  var SITE_NAME = '拾光手记';
  function isAuthed() { return window.BlogAuth && window.BlogAuth.isAdmin(); }
  function applyAuthUi() {
    var auth = window.BlogAuth;
    var logged = !!auth.user();
    document.querySelectorAll('.btn-login').forEach(function (el) { el.hidden = logged; });
    document.querySelectorAll('.user-menu-wrap').forEach(function (el) { el.hidden = !logged; });
    document.querySelectorAll('.user-menu').forEach(function(menu){if(!menu.querySelector('.dm-badge')){var link=document.createElement('a'),badge=document.createElement('span');link.className='user-menu-item';link.href='messages.html?tab=dm';link.rel='nofollow';link.textContent='私信 ';badge.className='menu-badge dm-badge';badge.hidden=true;link.appendChild(badge);var notification=menu.querySelector('.notification-badge');if(notification)notification.closest('a').after(link);}});
    document.querySelectorAll('[data-admin-links]').forEach(function (slot) {
      slot.replaceChildren();
      if (!logged || !auth.isAdmin()) return;
      [['account.html#review-center', '审核中心'], ['admin.html#messages', '评论审核'], ['admin.html', '管理后台']].forEach(function (entry) {
        var link = document.createElement('a');
        link.className = 'user-menu-item'; link.href = entry[0]; link.rel = 'nofollow';
        link.textContent = entry[1];
        if (entry[0] === 'account.html#review-center') {
          var badge = document.createElement('span'); badge.className = 'menu-badge review-badge'; badge.hidden = true;
          link.appendChild(badge);
        }
        slot.appendChild(link);
      });
    });
    if (!logged) closeUserMenus();
    var actor=logged?auth.user().id:null;
    document.querySelectorAll('.user-avatar img').forEach(function(img){img.src='assets/avatar-default.jpg';});
    if (logged) window.BlogData.getProfile(actor).then(function (profile) {
      if (auth.user()&&auth.user().id===actor&&profile && profile.avatar_url) document.querySelectorAll('.user-avatar img').forEach(function (img) { img.src = window.PublicCards?.avatar(profile.avatar_url) || profile.avatar_url; });
    }).catch(function () {});
  }
  function closeUserMenus() {
    document.querySelectorAll('.user-menu').forEach(function (el) { el.hidden = true; });
    document.querySelectorAll('.user-avatar').forEach(function (el) { el.setAttribute('aria-expanded', 'false'); });
  }
  function setupUserMenu() {
    document.querySelectorAll('.user-avatar').forEach(function (btn) {
      btn.addEventListener('click', function (event) {
        event.stopPropagation();
        var menu = btn.parentElement.querySelector('.user-menu');
        if (!menu) return;
        var open = menu.hidden;
        closeUserMenus(); menu.hidden = !open; btn.setAttribute('aria-expanded', String(open));
      });
    });
    document.querySelectorAll('[data-logout]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        window.GitHubCredentials.clear();
        window.BlogAuth.signOut().then(applyAuthUi);
      });
    });
    document.addEventListener('click', function (event) { if (!event.target.closest('.user-menu-wrap')) closeUserMenus(); });
    document.addEventListener('blog-auth-change', function () { applyAuthUi(); refreshPendingBadge(); refreshNotificationBadge(); });
    document.addEventListener('blog-messages-change', Badge_UseMessageCounts);
  }

  function updateFavicon() {
    var link = document.querySelector('link[rel="icon"]');
    if (!link) return;
    link.type = 'image/png';
    link.href = document.documentElement.dataset.theme === 'dark'
      ? 'assets/icon-dark.png'
      : 'assets/icon-light.png';
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, function (char) {
      return {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
      }[char];
    });
  }

  function formatDate(value) {
    var date = new Date(value + 'T00:00:00');
    return date.toLocaleDateString('zh-CN', {
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    });
  }

  function categoryUrl(category) {
    return 'archive.html?category=' + encodeURIComponent(category);
  }

  function tagUrl(tag) {
    return 'archive.html?tag=' + encodeURIComponent(tag);
  }

  function arrowSvg() {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
  }

  function categoryChip(post) {
    return '<a class="post-category" href="' + categoryUrl(post.category) + '">' + escapeHtml(post.category) + '</a>';
  }

  // 拾光等级：精选站标由 js/levels.js 提供；缺失时安静降级为无站标。
  function postFeatured(post) {
    return !!(window.SiteLevels && window.SiteLevels.isFeatured && window.SiteLevels.isFeatured(post));
  }

  function tierSeal(post) {
    return postFeatured(post) && window.SiteLevels ? window.SiteLevels.sealHTML() : '';
  }

  function tierClass(post) {
    return postFeatured(post) ? ' has-tier' : '';
  }

  function Post_AuthorProfile(post) {
    return post.author_profile||{username:'hshspacex',display_name:'HSH(站长)',avatar_url:'assets/icon.jpg'};
  }

  function postAuthor(post) {
    var p=Post_AuthorProfile(post);
    if(window.PublicCards)return window.PublicCards.author(p).outerHTML;
    var username=/^[a-zA-Z0-9_]{3,30}$/.test(p.username||'')?p.username:'';
    return '<a class="public-author" href="profile.html?username='+encodeURIComponent(username)+'"><img class="public-author-avatar" src="'+escapeHtml(/^https:\/\//.test(p.avatar_url||'')?p.avatar_url:(post.author_profile?'assets/avatar-default.jpg':'assets/icon.jpg'))+'" alt="'+escapeHtml(post.author_profile?(p.display_name||username||'用户')+'的头像':'HSH站长头像')+'"><span>'+escapeHtml(p.display_name||username||'作者')+' / @'+escapeHtml(username)+'</span></a>';
  }

  /* ===== 最新评论胶囊（液态玻璃）=====
   * 实时拉取已通过审核的最新评论（含头像），按文章分组；文章卡/归档行/分类卡上的
   * .capsule-slot 占位在数据到达后填充为胶囊。失败时占位静默移除，页面保持原样。 */
  var Capsule_Rows = null;
  var Capsule_BySlug = null;
  var Capsule_Promise = null;
  function Capsule_Load(limit) {
    if (!Capsule_Promise) {
      Capsule_Promise = (window.BlogData && window.BlogData.listLatestComments ? window.BlogData.listLatestComments(limit) : Promise.resolve([]))
        .then(function (rows) {
          Capsule_Rows = rows || [];
          Capsule_BySlug = Object.create(null);
          Capsule_Rows.forEach(function (c) { if (!Capsule_BySlug[c.slug]) Capsule_BySlug[c.slug] = c; });
          return true;
        })
        .catch(function () { Capsule_Promise = null; Capsule_Rows = []; Capsule_BySlug = Object.create(null); return false; });
    }
    return Capsule_Promise;
  }
  /* 胶囊预览只展示纯文本：剥离代码块/图片/链接等 Markdown 记号，压缩空白并截断。
     原始 Markdown 含超长不可断 URL（nowrap 下会撑爆卡片栅格），且直接展示可读性差。 */
  function Capsule_Plain(content, limit) {
    var text = String(content || '');
    text = text.replace(/```[\s\S]*?```/g, ' [代码] ');
    text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, function (match, alt) { return alt.trim() ? alt : '[图片]'; });
    text = text.replace(/\[([^\]]*)\]\(([^)]*)\)/g, function (match, label, url) { return label.trim() || url; });
    text = text.replace(/`([^`\n]*)`/g, '$1');
    text = text.replace(/^[ \t]*>[ \t]?/gm, '');
    text = text.replace(/\*{1,3}|~~/g, '');
    text = text.replace(/\s+/g, ' ').trim();
    var chars = Array.from(text);
    var max = Number(limit) > 0 ? Number(limit) : 80;
    if (chars.length > max) text = chars.slice(0, max).join('') + '…';
    return text;
  }
  function Capsule_HTML(comment, href) {
    if (!comment) return '';
    var avatar = comment.avatar || 'assets/avatar-default.jpg';
    var preview = Capsule_Plain(comment.content);
    var inner = '<img src="' + escapeHtml(avatar) + '" alt="评论用户头像" loading="lazy" decoding="async">' +
      '<span class="cc-time">' + escapeHtml(comment.time || '') + '</span>' +
      '<span class="cc-text">' + escapeHtml(preview) + '</span>';
    var title = ' title="' + escapeHtml(comment.nick + '：' + preview) + '"';
    if (href) return '<a href="' + escapeHtml(href) + '" class="comment-capsule"' + title + '>' + inner + '</a>';
    return '<span class="comment-capsule"' + title + '>' + inner + '</span>';
  }
  /* 社区内容的评论 slug 形如 community-<uuid>，静态文章评论 slug 即文章 slug——两路匹配。 */
  function Capsule_Find(post) {
    var c = Capsule_BySlug && Capsule_BySlug[post.slug];
    if (!c && post.community && post.item_id) c = Capsule_BySlug['community-' + post.item_id];
    return c;
  }
  function Capsule_Slot(post) {
    return '<span class="capsule-slot" data-post-slug="' + escapeHtml(post.slug) + '"' +
      (post.community ? ' data-post-item="' + escapeHtml(post.item_id) + '"' : '') + '></span>';
  }
  function Capsule_Fill() {
    if (!Capsule_BySlug) return;
    document.querySelectorAll('.capsule-slot[data-post-slug]').forEach(function (slot) {
      var c = Capsule_BySlug[slot.dataset.postSlug];
      if (!c && slot.dataset.postItem) c = Capsule_BySlug['community-' + slot.dataset.postItem];
      var html = c ? Capsule_HTML(c, postUrl(slot.dataset.postSlug) + '#comment-' + c.id) : '';
      if (html) slot.outerHTML = html; else slot.remove();
    });
    document.querySelectorAll('.capsule-slot[data-cat]').forEach(function (slot) {
      var best = null, bestPost = null;
      posts.forEach(function (post) {
        if (post.category !== slot.dataset.cat) return;
        var c = Capsule_Find(post);
        if (c && (!best || String(c.time) > String(best.time))) { best = c; bestPost = post; }
      });
      var html = best ? Capsule_HTML(best, postUrl(bestPost.slug) + '#comment-' + best.id) : '';
      if (html) slot.outerHTML = html; else slot.remove();
    });
  }
  /* 评论所属内容 → {title, link, commentHref}；commentHref 精确锚到该条评论（仅文章/关于页有锚点）。
   * 找不到（已删除/私有）返回 null。 */
  function Comment_Source(item) {
    var content = window.CommunityPublic, snapshot = window.COMMUNITY_PUBLIC || {};
    var moments = content ? content.mergeMoments(window.BLOG_MOMENTS) : window.BLOG_MOMENTS || [];
    var albums = content ? content.mergeAlbums(window.SITE_ALBUMS) : window.SITE_ALBUMS || [];
    if (item.slug === 'about') return { title: '关于', link: 'about.html#commentsSection', commentHref: 'about.html#comment-' + item.id };
    if (item.slug === 'friends') return { title: '友情链接', link: 'friends.html#commentsSection', commentHref: 'friends.html#comment-' + item.id };
    if (item.slug.indexOf('community-') === 0 && content) {
      var target = (snapshot.items || []).find(function (i) { return 'community-' + i.id === item.slug; });
      if (!target) return null;
      var base = content.target(target);
      return { title: target.title, link: base, commentHref: target.content_type === 'article' ? base + '#comment-' + item.id : base };
    }
    if (item.slug.indexOf('moment-') === 0) {
      if (!moments.some(function (moment) { return 'moment-' + moment.id === item.slug; })) return null;
      return { title: '动态', link: 'moments.html#' + item.slug, commentHref: 'moments.html#' + item.slug };
    }
    if (item.slug.indexOf('album-') === 0) {
      var album = albums.find(function (a) { return a.visibility !== 'private' && 'album-' + a.id === item.slug; });
      if (!album) return null;
      return { title: album.title, link: 'gallery.html?album=' + encodeURIComponent(album.id), commentHref: 'gallery.html?album=' + encodeURIComponent(album.id) };
    }
    var post = posts.filter(function (entry) { return entry.slug === item.slug; })[0];
    if (!post) return null;
    return { title: post.title, link: postUrl(item.slug) + '#commentsSection', commentHref: postUrl(item.slug) + '#comment-' + item.id };
  }

  function renderPostCard(post, index) {
    return '' +
      '<article class="post-card glass-card' + tierClass(post) + '">' +
        '<a class="post-card-media" href="' + postUrl(post.slug) + '" aria-label="' + escapeHtml(post.title) + '">' +
          '<img src="' + escapeHtml(post.cover) + '" alt="' + escapeHtml(post.title) + '" loading="' + (index < 2 ? 'eager' : 'lazy') + '" decoding="async">' +
        '</a>' +
        '<div class="post-card-body">' +
          categoryChip(post) +
          '<h3><a href="' + postUrl(post.slug) + '">' + escapeHtml(post.title) + '</a></h3>' +
          (post.excerpt ? '<p class="post-card-excerpt">' + escapeHtml(post.excerpt) + '</p>' : '') +
          '<div class="post-card-foot">' +
            '<div class="post-card-meta">' +
              postAuthor(post) +
              '<span class="post-date">' + formatDate(post.date) + '</span>' +
              '<span>' + post.readingTime + ' 分钟</span>' +
            '</div>' +
            tierSeal(post) +
          '</div>' +
          Capsule_Slot(post) +
        '</div>' +
      '</article>';
  }

  function Posts_CreatePage(rows,size){
    var total=Math.max(1,Math.ceil(rows.length/size)),requested=Math.floor(Number(new URLSearchParams(location.search).get('page')))||1,page=Math.max(1,Math.min(total,Number.isFinite(requested)?requested:1));
    return {rows:rows.slice((page-1)*size,page*size),page:page,total:total};
  }
  function Posts_RenderPager(page,host){
    var nav=document.createElement('nav');nav.className='post-pagination';nav.setAttribute('aria-label','文章分页');
    [['上一页',page.page-1,page.page===1],['下一页',page.page+1,page.page===page.total]].forEach(function(entry,index){
      if(index){var label=document.createElement('span');label.textContent='第 '+page.page+' 页 / 共 '+page.total+' 页';if(host.id==='featuredPagination')label.id='featuredPage';label.setAttribute('aria-live','polite');nav.appendChild(label);}
      var button=document.createElement('button');button.className='btn';button.type='button';if(host.id==='featuredPagination')button.id=index?'featuredNext':'featuredPrev';button.textContent=entry[0];button.disabled=entry[2];button.addEventListener('click',function(){var url=new URL(location.href);url.searchParams.set('page',String(entry[1]));location.assign(url.href);});nav.appendChild(button);
    });host.appendChild(nav);
  }
  function Recommendations_Sort(items, stats) {
    return items.slice().sort(function(a,b) {
      var x=stats.get(a.slug)||{}, y=stats.get(b.slug)||{};
      return Number(y.has_points===true)-Number(x.has_points===true) ||
        Number(b.featured===true)-Number(a.featured===true) ||
        (Number(y.views)||0)-(Number(x.views)||0) || Featured_CompareDate(a,b);
    });
  }
  function Recommendations_Load(items, render) {
    var fallback=Recommendations_Sort(items,new Map());
    render(fallback,false);
    if(items.length<2||!window.BlogAuth?.publicClient)return;
    (async function(){
      await window.BlogAuth.ready();
      var db=window.BlogAuth.publicClient(), stats=new Map();
      for(var start=0;start<items.length;start+=100){
        var slugs=items.slice(start,start+100).map(function(post){return post.slug;});
        var result=await db.rpc('community_article_stats',{p_slugs:slugs});
        if(result.error||!Array.isArray(result.data))return;
        result.data.forEach(function(row){stats.set(row.slug,row);});
      }
      var ranked=Recommendations_Sort(items,stats);
      if(ranked.some(function(p,i){return p!==fallback[i];}))render(ranked,true);
    })().catch(function(){ /* The static selection remains readable offline. */ });
  }
  function Featured_RenderPage() {
    var grid=document.getElementById('featuredGrid');if(!grid)return;
    function Featured_ShowPage(selected,updated){
      var page=Posts_CreatePage(selected,12);
      grid.innerHTML=page.rows.map(renderPostCard).join('')||'<p>暂无文章。</p>';
      var pager=document.getElementById('featuredPagination');pager.replaceChildren();Posts_RenderPager(page,pager);
      if(updated)Capsule_Fill();
    }
    if(new URLSearchParams(location.search).get('mode')==='recommended'){
      document.title='推荐文章 - '+SITE_NAME;
      document.querySelector('.page-head h1').textContent='推荐文章';
      document.querySelector('.page-head .eyebrow').textContent='RECOMMENDED';
      document.querySelector('.page-head .intro-text').textContent='优先展示获得拾光分和入选精选的文章，同等条件下按浏览量排序。';
      Recommendations_Load(posts,Featured_ShowPage);
    }else Featured_ShowPage(posts.filter(function(p){return p.featured===true;}).sort(Featured_CompareDate));
  }
  function renderRailCard(post, index) {
    return '' +
      '<article class="rail-card reveal glass-card' + tierClass(post) + '" style="transition-delay:' + ((index % 4) * 70) + 'ms">' +
        '<a class="rail-card-media" href="' + postUrl(post.slug) + '" aria-label="' + escapeHtml(post.title) + '">' +
          '<img src="' + escapeHtml(post.cover) + '" alt="' + escapeHtml(post.title) + '" decoding="async" ' +
            (index === 0 ? 'loading="eager" fetchpriority="high"' : 'loading="lazy"') + '>' +
        '</a>' +
        '<div class="rail-card-body">' +
          categoryChip(post) +
          '<h3><a href="' + postUrl(post.slug) + '">' + escapeHtml(post.title) + '</a></h3>' +
          (post.excerpt ? '<p class="rail-card-excerpt">' + escapeHtml(post.excerpt) + '</p>' : '') +
          '<div class="rail-card-foot">' +
            '<div class="rail-card-meta">' +
              postAuthor(post) +
              '<span>' + formatDate(post.date) + '</span>' +
              '<span>' + post.readingTime + ' 分钟</span>' +
            '</div>' +
            tierSeal(post) +
          '</div>' +
          Capsule_Slot(post) +
        '</div>' +
      '</article>';
  }

  function renderArchiveRow(post) {
    return '<article class="archive-row glass-card">' +
      '<a class="archive-thumb" href="' + postUrl(post.slug) + '" aria-label="' + escapeHtml(post.title) + '">' +
        '<img src="' + escapeHtml(post.cover) + '" alt="' + escapeHtml(post.title) + '" loading="lazy" decoding="async"></a>' +
      '<div class="archive-row-main">' + categoryChip(post) +
        '<h3><a href="' + postUrl(post.slug) + '">' + escapeHtml(post.title) + '</a></h3>' +
        (post.excerpt ? '<p>' + escapeHtml(post.excerpt) + '</p>' : '') + postAuthor(post) + Capsule_Slot(post) + '</div>' +
      '<div class="archive-row-side"><div class="archive-row-tags">' + (post.tags || []).map(function (tag) {
        return '<a class="archive-tag-link" href="' + tagUrl(tag) + '">' + escapeHtml(tag) + '</a>';
      }).join('') + '</div><time datetime="' + escapeHtml(post.date) + '">' + formatDate(post.date) + '</time>' +
      '<span>' + escapeHtml(post.readingTime) + ' 分钟阅读</span></div></article>';
  }

  function Featured_CompareDate(a,b) { return Date.parse(b.published_at||b.date)-Date.parse(a.published_at||a.date)||a.slug.localeCompare(b.slug); }
  function renderHome() {
    var gridEl = document.getElementById('postGrid');
    var statsEl = document.getElementById('introStats');
    var categoryEl = document.getElementById('categoryList');

    var sorted = posts.slice().sort(Featured_CompareDate);

    var railEl = document.getElementById('featuredRail');
    if (railEl) {
      var featured = sorted.slice(0,4);
      Recommendations_Load(sorted,function(ranked,updated){
        var recommended=ranked.slice(0,4);
        if(updated&&(railEl.contains(document.activeElement)||recommended.every(function(p,i){return p===featured[i];})))return;
        featured=recommended;
        railEl.innerHTML=featured.map(renderRailCard).join('');
        if(updated){
          railEl.querySelectorAll('.reveal').forEach(function(el){el.classList.remove('reveal');el.style.transitionDelay='';});
          Capsule_Fill();
        }
      });
      var section = document.getElementById('featuredSection');
      if (section) section.hidden = featured.length === 0;
      var nav = railEl.parentElement.querySelector('.rail-nav');
      if (nav) nav.hidden = featured.length === 0;
      ['railPrev', 'railNext'].forEach(function (id) {
        var button = document.getElementById(id);
        if (button) button.disabled = featured.length < 2;
      });
    }

    if (gridEl) {
      var homePage=Posts_CreatePage(sorted,9);gridEl.innerHTML = homePage.rows.map(renderPostCard).join('');
      var homePager=document.getElementById('postPagination');if(homePager){homePager.replaceChildren();Posts_RenderPager(homePage,homePager);}
      var latestMoreEl = document.getElementById('latestMore');
      if (latestMoreEl) {
        latestMoreEl.innerHTML = sorted.length > 9
          ? '<a class="text-link" href="archive.html">查看更多' + arrowSvg() + '</a>'
          : '';
      }
    }

    if (statsEl) {
      var categories = [];
      var latestDate = posts.length ? posts[0].date : '';
      posts.forEach(function (post) {
        if (categories.indexOf(post.category) === -1) categories.push(post.category);
        if (post.date > latestDate) latestDate = post.date;
      });
      statsEl.innerHTML =
        '<span class="stat"><strong>' + posts.length + '</strong> 篇文章</span>' +
        '<span class="stat"><strong>' + categories.length + '</strong> 个分类</span>' +
        (latestDate ? '<span class="stat">更新于 ' + formatDate(latestDate) + '</span>' : '');
    }

    if (categoryEl) {
      var counts = {};
      posts.forEach(function (post) {
        counts[post.category] = (counts[post.category] || 0) + 1;
      });
      categoryEl.innerHTML = Object.keys(counts).map(function (category) {
        return '<a class="category-chip" href="' + categoryUrl(category) + '">' +
          escapeHtml(category) + ' <span class="count">' + counts[category] + '</span></a>';
      }).join('');
    }

    if (document.getElementById('homeComments')) {
      renderHomeComments(window.SITE_COMMENTS ? latestStaticComments() : []);
    }
  }

  function latestStaticComments() {
    var allComments = [];
    var commentData = window.SITE_COMMENTS || {};
    Object.keys(commentData).forEach(function (slug) {
      (commentData[slug] || []).forEach(function (item) {
        allComments.push(Object.assign({ slug: slug }, item));
      });
    });
    allComments.sort(function (a, b) {
      return String(b.time || '').localeCompare(String(a.time || ''));
    });
    return allComments.slice(0, 9);
  }

  /* 首页评论卡的时间：近 30 天用「今天 / 昨天 / N 天前」，更早的当年显示 MM-DD。
     日期先按北京时间换算，避免北京时间凌晨发布的新评论显示成昨天。 */
  var HomeComment_DateFormat = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' });
  function HomeComment_Day(value) {
    var text = String(value || '');
    if (/T|\d{2}:\d{2}/.test(text)) {
      var stamp = new Date(text);
      if (Number.isFinite(stamp.getTime())) return HomeComment_DateFormat.format(stamp);
    }
    var match = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
    return match ? match[1] + '-' + match[2] + '-' + match[3] : text.slice(0, 10);
  }
  function HomeComment_Time(value) {
    var text = HomeComment_Day(value);
    var match = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
    if (!match) return text;
    var day = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    var now = new Date();
    var today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    var diff = Math.round((today - day) / 86400000);
    if (diff <= 0) return '今天';
    if (diff === 1) return '昨天';
    if (diff < 30) return diff + ' 天前';
    if (day.getFullYear() === now.getFullYear()) return match[2] + '-' + match[3];
    return match[1] + '-' + match[2] + '-' + match[3];
  }

  /* 首页最新评论卡：头像 + 昵称/等级 + 相对时间，正文为去掉 Markdown 记号的纯文本，
     底部是评论所属页面（文章 / 关于 / 友情链接 …），整体可点击直达该条评论。 */
  function HomeComment_Card(item) {
    var src = Comment_Source(item);
    if (!src) return '';
    var link = src.commentHref || src.link;
    var avatar = item.avatar || 'assets/avatar-default.jpg';
    var nick = item.nick || '匿名读者';
    var text = Capsule_Plain(item.content, 160);
    return '<a class="home-comment-card" href="' + escapeHtml(link) + '">' +
      '<span class="hc-head">' +
        '<img class="hc-avatar" src="' + escapeHtml(avatar) + '" alt="' + escapeHtml(nick) + ' 的头像" loading="lazy" decoding="async">' +
        '<span class="hc-who">' +
          '<strong class="hc-nick">' + escapeHtml(nick) + '</strong>' +
          (item.profileId && !item.legacy && window.SiteLevels ? '<span class="comment-level" data-level-user="' + escapeHtml(item.profileId) + '"></span>' : '') +
        '</span>' +
        '<time class="hc-time" datetime="' + escapeHtml(HomeComment_Day(item.time)) + '">' + escapeHtml(HomeComment_Time(item.time)) + '</time>' +
      '</span>' +
      '<p class="home-comment-text">' + escapeHtml(text) + '</p>' +
      '<span class="hc-foot">' +
        '<span class="hc-source" title="评论于「' + escapeHtml(src.title) + '」">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>' +
          '<span class="hc-source-text">评论于 ' + escapeHtml(src.title) + '</span>' +
        '</span>' +
        '<svg class="hc-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>' +
      '</span>' +
    '</a>';
  }

  function renderHomeComments(latestComments) {
    var homeCommentsEl = document.getElementById('homeComments');
    if (!homeCommentsEl) return;
    var commentsBand = homeCommentsEl.closest('.band');
    homeCommentsEl.innerHTML = (latestComments || []).map(HomeComment_Card).join('');
    if (commentsBand) commentsBand.hidden = !homeCommentsEl.children.length;
    if (window.SiteLevels) window.SiteLevels.decorateComments(homeCommentsEl);
  }

  function Comment_SetupFeed() {
    var hasCapsules = !!document.querySelector('.capsule-slot');
    var home = document.getElementById('homeComments');
    if (!home && !hasCapsules) return;
    var busy = false, lastRead = 0, lastRows = null;
    async function Comment_RefreshFeed() {
      if (document.hidden || busy || (lastRead && Date.now() - lastRead < 60000)) return;
      busy = true;
      var initial = !lastRead;
      lastRead = Date.now();
      try {
        var rows;
        if (hasCapsules && (initial || !Capsule_Promise)) {
          if (!await Capsule_Load(150)) return;
          Capsule_Fill();
          rows = Capsule_Rows.slice(0, 9);
        } else if (home) {
          rows = await window.BlogData.listLatestComments(9);
        }
        if (!home) return;
        var signature = JSON.stringify(rows);
        if (signature === lastRows) return;
        renderHomeComments(rows);
        lastRows = signature;
      } catch (error) { /* Retain the last successful render while offline. */ }
      finally { busy = false; }
    }
    if (home) {
      window.setInterval(Comment_RefreshFeed, 90000);
      document.addEventListener('visibilitychange', Comment_RefreshFeed);
    } else if (document.hidden) {
      document.addEventListener('visibilitychange', Comment_RefreshFeed, { once: true });
    }
    Comment_RefreshFeed();
  }

  /* —— 归档页仪表盘：社区公告特殊卡片 + 最新发表/最新回复/精选 三张液态玻璃卡片 —— */
  function Dash_Item(href, avatar, title, sub) {
    return '<a class="dash-item" href="' + escapeHtml(href) + '">' +
      '<img class="dash-avatar" src="' + escapeHtml(avatar) + '" alt="用户头像" loading="lazy" decoding="async">' +
      '<span class="dash-item-text">' + escapeHtml(title) + '</span>' +
      (sub ? '<span class="dash-item-sub">' + escapeHtml(sub) + '</span>' : '') +
      '</a>';
  }
  function Dash_Avatar(post) {
    var url = Post_AuthorProfile(post).avatar_url || '';
    return /^https:\/\//.test(url) ? url : 'assets/icon.jpg';
  }
  function Dash_Fill(el, rows, emptyText) {
    if (!el) return;
    el.innerHTML = rows.length ? rows.join('') : '<p class="dash-empty">' + emptyText + '</p>';
  }
  /* 类目配置里标了 special 的类目（如社区公务）渲染为归档页顶部特殊卡片，不进普通分类行。 */
  function Archive_SpecialCategory() {
    var configured = window.BLOG_CATEGORY_GROUPS || [];
    var found = '';
    configured.forEach(function (group) {
      (group.cats || []).forEach(function (cat) { if (cat.special && !found) found = cat.name; });
    });
    return found;
  }
  function renderArchiveDash() {
    var latestEl = document.getElementById('dashLatestPostsList');
    var repliesEl = document.getElementById('dashLatestRepliesList');
    var featuredEl = document.getElementById('dashFeaturedList');
    var specialEl = document.getElementById('dashSpecialList');
    var specialCard = document.getElementById('communitySpecial');
    if (!latestEl && !repliesEl && !featuredEl && !specialEl && !specialCard) return;
    /* 卡片内条目自上而下按新→旧（以展示日期 date 排序）。 */
    var sorted = posts.slice().sort(function (a, b) {
      return String(b.date || '').localeCompare(String(a.date || '')) ||
        String(b.published_at || '').localeCompare(String(a.published_at || '')) ||
        String(a.slug).localeCompare(String(b.slug));
    });
    var postRow = function (post) {
      return Dash_Item(postUrl(post.slug), Dash_Avatar(post), post.title, formatDate(post.date));
    };
    if (latestEl) Dash_Fill(latestEl, sorted.slice(0, 10).map(postRow), '暂无文章');
    if (featuredEl) Dash_Fill(featuredEl, sorted.filter(function (post) { return post.featured === true; }).slice(0, 10).map(postRow), '暂无精选文章');
    if (repliesEl) {
      if (window.BlogData && window.BlogData.listLatestComments) {
        window.BlogData.listLatestComments(10).then(function (rows) {
          Dash_Fill(repliesEl, (rows || []).map(function (item) {
            var src = Comment_Source(item);
            if (!src) return '';
            return Dash_Item(src.commentHref || src.link, item.avatar || 'assets/avatar-default.jpg', src.title, item.time);
          }).filter(Boolean), '暂无评论');
        }).catch(function () { Dash_Fill(repliesEl, [], '评论加载失败'); });
      } else {
        Dash_Fill(repliesEl, [], '暂无评论');
      }
    }
    var specialName = Archive_SpecialCategory();
    if (specialCard) {
      if (!specialName) {
        specialCard.hidden = true;
      } else {
        specialCard.hidden = false;
        var specialTitle = document.getElementById('dashSpecialTitle');
        if (specialTitle) specialTitle.textContent = specialName;
        var specialMore = document.getElementById('communitySpecialMore');
        if (specialMore) specialMore.href = 'archive.html?category=' + encodeURIComponent(specialName);
        if (specialEl) Dash_Fill(specialEl, sorted.filter(function (post) { return post.category === specialName; }).slice(0, 10).map(postRow), '暂无社区公务内容，敬请期待');
      }
    }
  }

  function renderArchive() {
    var listEl = document.getElementById('archiveList');
    var catWrap = document.getElementById('archiveCategories');
    var allTagsEl = document.getElementById('archiveAllTags');
    if (!listEl || !catWrap) return;

    var params = new URLSearchParams(window.location.search);
    var activeCategory = params.get('category') || '';
    var activeTag = params.get('tag') || '';
    /* 仪表盘卡片只在归档首页展示；分类/标签子页不显示。 */
    var dashSection = document.getElementById('archiveDash');
    if (dashSection) dashSection.style.display = (activeCategory || activeTag) ? 'none' : '';
    if (!activeCategory && !activeTag) renderArchiveDash();
    var categoryNames = Array.from(new Set(posts.map(function (post) { return post.category; })));
    var configured = window.BLOG_CATEGORY_GROUPS || [];
    var knownNames = new Set(configured.flatMap(function (group) { return group.cats.map(function (cat) { return cat.name; }); }));
    var unknown = categoryNames.filter(function (name) { return !knownNames.has(name); }).sort(function (a, b) { return a.localeCompare(b, 'zh-CN'); });
    var groups = configured.slice();
    if (unknown.length) groups.push({ title: '其他', cats: unknown.map(function (name) { return { name: name }; }) });
    var counts = {};
    var commentCounts = {};
    var comments = window.SITE_COMMENTS || {};
    posts.forEach(function (post) {
      counts[post.category] = (counts[post.category] || 0) + 1;
      commentCounts[post.category] = (commentCounts[post.category] || 0) + (comments[post.slug] || []).length;
    });
    var tags = Array.from(new Set(posts.flatMap(function (post) { return post.tags || []; }))).sort(function (a, b) { return a.localeCompare(b, 'zh-CN'); });

    if (allTagsEl) {
      // 「全部标签」区块按站长要求不再展示。
      allTagsEl.innerHTML = '';
      allTagsEl.style.display = 'none';
    }
    catWrap.innerHTML = groups.map(function (group) {
      var rows = group.cats.filter(function (cat) { return !cat.special; }).map(function (cat) {
          var count = counts[cat.name] || 0;
          var commentCount = commentCounts[cat.name] || 0;
          return '<a class="archive-cat-row" href="' + categoryUrl(cat.name) + '">' +
            (cat.icon ? '<div class="archive-cat-icon"><img src="' + escapeHtml(cat.icon) + '" alt="" aria-hidden="true"></div>' : '') +
            '<div class="archive-cat-info"><div class="archive-cat-head"><strong>' + escapeHtml(cat.name) + '</strong><span class="archive-cat-count">(' + count + ')</span>' +
            (commentCount ? '<span class="archive-cat-new">' + commentCount + ' 条评论</span>' : '') + '</div>' +
            (cat.desc ? '<p class="archive-cat-desc">' + escapeHtml(cat.desc) + '</p>' : '') +
            (count ? '<p class="cat-card-count">' + count + ' 篇文章</p>' : '<p class="archive-empty">暂无文章</p>') +
            '<span class="capsule-slot" data-cat="' + escapeHtml(cat.name) + '"></span>' +
            '</div></a>';
      }).join('');
      if (!rows) return '';
      return '<div class="archive-group"><h2 class="archive-group-title">' + escapeHtml(group.title) + '</h2>' + rows + '</div>';
    }).join('');

    var listSection = listEl.closest('.archive-list');
    if (!activeCategory && !activeTag) {
      listEl.innerHTML = '';
      if (listSection) listSection.style.display = 'none';
      return;
    }
    catWrap.style.display = 'none';
    if (listSection) listSection.style.display = '';

    var group = groups.find(function (item) { return item.title === activeCategory; });
    var groupCats = group ? group.cats.map(function (cat) { return cat.name; }) : [activeCategory];
    var categoryPosts = activeCategory ? posts.filter(function (post) { return groupCats.includes(post.category); }) : posts;
    /* 分类页头部：类目简介 + 发表次数（文章+评论）/ 浏览量 统计卡。 */
    var heroEl = document.getElementById('archiveCatHero');
    if (heroEl) {
      heroEl.hidden = !activeCategory;
      if (activeCategory) {
        var heroCat = null;
        groups.forEach(function (g) { (g.cats || []).forEach(function (c) { if (c.name === activeCategory) heroCat = c; }); });
        var heroName = document.getElementById('catHeroName');
        if (heroName) heroName.textContent = activeCategory;
        var heroIcon = document.getElementById('catHeroIcon');
        if (heroIcon) {
          var iconImg = heroIcon.querySelector('img');
          if (heroCat && heroCat.icon && iconImg) { iconImg.src = heroCat.icon; heroIcon.hidden = false; }
          else heroIcon.hidden = true;
        }
        var heroDesc = document.getElementById('catHeroDesc');
        if (heroDesc) { heroDesc.textContent = (heroCat && heroCat.desc) || ''; heroDesc.hidden = !heroDesc.textContent; }
        var heroPosts = document.getElementById('catStatPosts');
        if (heroPosts) {
          heroPosts.textContent = categoryPosts.length + categoryPosts.reduce(function (sum, p) { return sum + (comments[p.slug] || []).length; }, 0);
          if (window.BlogData && window.BlogData.commentCounts) {
            window.BlogData.commentCounts(categoryPosts.map(function (p) { return p.slug; })).then(function (map) {
              var live = Object.keys(map || {}).reduce(function (s, k) { return s + (Number(map[k]) || 0); }, 0);
              heroPosts.textContent = categoryPosts.length + live;
            }).catch(function () {});
          }
        }
      }
    }
    var backTop = document.getElementById('catBackTop');
    if (backTop) backTop.hidden = !(activeCategory || activeTag);
    var availableTags = Array.from(new Set(categoryPosts.flatMap(function (post) { return post.tags || []; }))).sort(function (a, b) { return a.localeCompare(b, 'zh-CN'); });
    var showFeatured = params.get('featured') === '1';
    var filtered = categoryPosts.filter(function (post) {
      if (activeTag && !(post.tags || []).includes(activeTag)) return false;
      if (showFeatured && !post.featured) return false;
      return true;
    });
    filtered.sort(Featured_CompareDate);var archivePage=Posts_CreatePage(filtered,12);
    var icon = group && group.cats[0] ? group.cats[0].icon : '';
    if (!group && activeCategory) {
      groups.forEach(function (item) { item.cats.forEach(function (cat) { if (cat.name === activeCategory) icon = cat.icon; }); });
    }
    var title = activeCategory || '标签：' + activeTag;
    function filterUrl(tag) {
      var query = new URLSearchParams();
      if (activeCategory) query.set('category', activeCategory);
      if (tag) query.set('tag', tag);
      return 'archive.html' + (query.toString() ? '?' + query.toString() : '');
    }
    function featuredUrl() {
      var query = new URLSearchParams();
      if (activeCategory) query.set('category', activeCategory);
      if (!showFeatured) query.set('featured', '1');
      return 'archive.html' + (query.toString() ? '?' + query.toString() : '');
    }
    listEl.innerHTML =
      '<div class="archive-tag-filter" aria-label="筛选">' +
        '<a class="filter-chip' + (showFeatured ? ' active' : '') + '" href="' + featuredUrl() + '">精选文章</a>' +
        (availableTags.length ?
        [''].concat(availableTags).map(function (tag) {
          return '<a class="filter-chip' + (activeTag === tag ? ' active' : '') + '" href="' + filterUrl(tag) + '">' + escapeHtml(tag || '全部') + '</a>';
        }).join('') : '') +
      '</div>' +
      '<div class="archive-list-inner">' +
      (filtered.length ? archivePage.rows.map(renderArchiveRow).join('') : '<p class="empty-state">没有找到匹配的文章。</p>') + '</div>';
    Posts_RenderPager(archivePage,listEl);
  }

  function renderTimelineComments(listEl) {
    Capsule_Load(60).then(function () {
      var rows = (Capsule_Rows || []).slice(0, 60);
      var html = rows.map(function (item) {
        var src = Comment_Source(item);
        if (!src) return '';
        return '<article class="timeline-comment-card glass-card">' +
          '<a class="tcc-title" href="' + escapeHtml(src.link) + '">' + escapeHtml(src.title) + '</a>' +
          '<div class="tcc-foot">' + Capsule_HTML(item, src.commentHref) + '</div></article>';
      }).filter(Boolean).join('');
      listEl.innerHTML = html || '<p class="empty-state">还没有评论。</p>';
    });
  }

  function renderTimeline() {
    var listEl = document.getElementById('timelineList');
    if (!listEl) return;

    var wantComments = new URLSearchParams(window.location.search).get('tab') === 'comments';
    var tabPosts = document.getElementById('timelineTabPosts');
    var tabComments = document.getElementById('timelineTabComments');
    if (tabPosts && tabComments) {
      tabPosts.classList.toggle('active', !wantComments);
      tabComments.classList.toggle('active', wantComments);
      tabPosts.addEventListener('click', function () { window.location.href = 'timeline.html'; });
      tabComments.addEventListener('click', function () { window.location.href = 'timeline.html?tab=comments'; });
    }
    if (wantComments) {
      /* 立即清掉静态兜底的文章链接，避免"评论"页签下短暂/长期显示文章列表。 */
      listEl.innerHTML = '<p class="empty-state">评论加载中…</p>';
      renderTimelineComments(listEl);
      return;
    }

    if (posts.length === 0) {
      listEl.innerHTML = '<p class="empty-state">还没有文章。</p>';
      return;
    }

    var sorted = posts.slice().sort(function (a, b) {
      return a.date < b.date ? 1 : -1;
    });
    var years = [];
    var byYear = {};
    sorted.forEach(function (post) {
      var year = String(post.date).slice(0, 4);
      if (!byYear[year]) {
        byYear[year] = [];
        years.push(year);
      }
      byYear[year].push(post);
    });

    listEl.innerHTML = years.map(function (year) {
      var months = [];
      var byMonth = {};
      byYear[year].forEach(function (post) {
        var month = String(post.date).slice(5, 7);
        if (!byMonth[month]) {
          byMonth[month] = [];
          months.push(month);
        }
        byMonth[month].push(post);
      });
      return '<section class="timeline-year">' +
        '<h2>' + escapeHtml(year) + '</h2>' +
        months.map(function (month) {
          return '<div class="timeline-month">' +
            '<span class="timeline-month-label">' + parseInt(month, 10) + ' 月</span>' +
            byMonth[month].map(function (post) {
              return '<div class="timeline-entry"><a class="timeline-item" href="' + postUrl(post.slug) + '">' +
                '<span class="timeline-item-title">' + escapeHtml(post.title) + '</span>' +
                '<span class="timeline-item-meta">' + formatDate(post.date) + ' · ' + escapeHtml(post.category) + '</span>' +
              '</a>'+postAuthor(post)+'</div>';
            }).join('') +
          '</div>';
        }).join('') +
      '</section>';
    }).join('');
  }

  var authorFactsRequest = 0;

  function Post_RenderAuthorLevel(value) {
    var host=document.getElementById('postAuthorLevel');
    if(!Number.isInteger(value)||value<0||value>7)return;
    var level=window.SiteLevels?.LEVELS.find(function(row){return row.level===value;});
    var badge=window.PublicCards.node('span',undefined,'level-chip');
    badge.dataset.level=String(value);
    badge.append(window.PublicCards.node('span','V'+value,'level-chip-v'));
    if(level)badge.append(window.PublicCards.node('span',level.name,'level-chip-name'));
    host.replaceChildren(badge);
    host.hidden=false;
  }

  function Post_RefreshAuthorCard(card) {
    if(!card||card.hidden||!window.PublicProfileData?.facts||!window.PublicCards)return;
    var query=card.dataset.authorItem?{itemId:card.dataset.authorItem}:{username:card.dataset.authorUsername};
    var request=++authorFactsRequest;
    window.PublicProfileData.facts(query).then(function(facts){
      if(request!==authorFactsRequest||card.hidden||!facts||!/^[a-zA-Z0-9_]{3,30}$/.test(facts.username||''))return;
      card.dataset.authorUsername=facts.username;
      var link=window.PublicCards.author(facts);
      document.getElementById('postAuthor').replaceChildren(link.cloneNode(true));
      document.getElementById('postAuthorIdentity').replaceChildren(link);
      var bio=document.getElementById('postAuthorBio');
      bio.textContent=facts.bio||'还没有简介。';
      bio.hidden=false;
      Post_RenderAuthorLevel(facts.level);
      document.getElementById('postAuthorCount').textContent=facts.published_count+' 项内容';
      document.getElementById('postAuthorActivity').replaceChildren(window.PublicCards.visitTime(facts.last_visit_at));
      document.getElementById('postAuthorFacts').hidden=false;
    }).catch(function(){ /* Retain the author from the published article. */ });
  }

  function Post_RenderDetails(post) {
    var summaryCard=document.getElementById('postSummaryCard');
    if(summaryCard){
      var summary=window.CommunityPublic?.articleSummary?window.CommunityPublic.articleSummary(post):post.excerpt||'';
      document.getElementById('postSummary').textContent=summary;
      summaryCard.hidden=!summary;
    }
    var tags=post.tags||[];
    document.getElementById('postTags').innerHTML=tags.map(function(tag){
      return '<a class="tag-chip" href="'+tagUrl(tag)+'">'+escapeHtml(tag)+'</a>';
    }).join('');
    var tagsCard=document.getElementById('postTagsCard');
    if(tagsCard)tagsCard.hidden=!tags.length;
  }

  function Post_SetupAside() {
    var header=document.querySelector('.site-header');
    var card=document.querySelector('.post-toc-card');
    if(!card||!header)return;
    var layout=card.closest('.post-layout');
    var toc=card.querySelector('#toc');
    var hint=card.querySelector('#postTocScrollHint');
    var wide=window.matchMedia('(min-width: 721px), (min-width: 640px) and (orientation: landscape)');
    function Post_UpdateAsidePosition() {
      var gap=16;
      var top=(parseFloat(getComputedStyle(header).top)||0)+header.offsetHeight+gap;
      var room=document.documentElement.clientHeight-top-gap;
      var listHeight=toc.scrollHeight;
      var fixedHeight=card.offsetHeight-toc.offsetHeight-hint.offsetHeight;
      var needsScroll=room<fixedHeight+listHeight;
      // Reserve the fixed controls and enough space to read at least two normal rows.
      var sticky=wide.matches&&!toc.hidden&&(!needsScroll||room>=fixedHeight+64+24);
      layout.style.setProperty('--post-reading-inset',top+'px');
      card.style.setProperty('--post-toc-height',Math.max(0,room)+'px');
      card.classList.toggle('is-sticky',sticky);
      hint.hidden=!sticky||!needsScroll;
      if(hint.hidden){
        toc.removeAttribute('tabindex');
        toc.removeAttribute('aria-describedby');
      }else{
        toc.tabIndex=0;
        toc.setAttribute('aria-describedby',hint.id);
      }
    }
    if(window.ResizeObserver){
      var observer=new ResizeObserver(function(){requestAnimationFrame(Post_UpdateAsidePosition);});
      observer.observe(header);
      observer.observe(card);
      observer.observe(toc);
    }
    window.addEventListener('resize',Post_UpdateAsidePosition);
    Post_UpdateAsidePosition();
  }

  function renderPost() {
    var titleEl = document.getElementById('postTitle');
    if (!titleEl) return;

    var params = new URLSearchParams(window.location.search);
    // Cloudflare Pages redirects .html URLs to extensionless routes.
    var staticMatch = window.location.pathname.match(/\/posts\/([a-z0-9-]+)(?:\.html)?\/?$/);
    var slug = staticMatch ? staticMatch[1] : params.get('slug');
    var post = posts.filter(function (item) { return item.slug === slug; })[0];
    var section = document.getElementById('commentsSection');
    var authorCard = document.getElementById('postAuthorCard');
    if(authorCard){
      function Post_RefreshVisibleAuthorCard(){
        if(document.visibilityState==='visible')Post_RefreshAuthorCard(authorCard);
      }
      document.addEventListener('shiguang-points-change',function(event){
        if(!event.detail?.username||event.detail.username===authorCard.dataset.authorUsername)Post_RefreshAuthorCard(authorCard);
      });
      document.addEventListener('blog-visit-recorded',function(){Post_RefreshAuthorCard(authorCard);});
      document.addEventListener('visibilitychange',Post_RefreshVisibleAuthorCard);
      window.addEventListener('pageshow',function(event){if(event.persisted)Post_RefreshVisibleAuthorCard();});
    }
    // Generated posts already contain the article and thread key when the snapshot is unavailable.
    if (section && section.dataset.slug && window.CommunityPublic && !window.COMMUNITY_PUBLIC) {
      if (staticMatch && window.Encouragements) window.Encouragements.showArticle({slug:slug,title:titleEl.textContent});
      Post_RefreshAuthorCard(authorCard);
      buildToc();
      Post_SetupAside();
      return;
    }
    if (window.Encouragements) window.Encouragements.showArticle(post);
    var disclosure = document.getElementById('postAiDisclosure');
    if (disclosure && window.CommunityPublic) {
      var showDisclosure = !!post && post.contains_ai_generated_content === true;
      disclosure.hidden = !showDisclosure;
      disclosure.innerHTML = showDisclosure ? window.CommunityPublic.aiDisclosureHTML() : '';
    }

    if (!post) {
      document.title = '未找到文章 - ' + SITE_NAME;
      titleEl.textContent = '未找到这篇文章';
      var contentEl = document.getElementById('postContent');
      if (contentEl) contentEl.innerHTML = '<p>文章可能已被移动或删除，请返回归档页继续浏览。</p>';
      if (section) { section.dataset.slug = ''; section.hidden = true; }
      var asideEl = document.querySelector('.post-aside');
      if (asideEl) asideEl.hidden = true;
      return;
    }

    document.title = post.title + ' - ' + SITE_NAME;
    titleEl.textContent = post.title;
    var categoryEl=document.getElementById('postCategory'), originEl=document.getElementById('postOrigin');
    if(window.CommunityPublic?.breadcrumbHTML)categoryEl.innerHTML=window.CommunityPublic.breadcrumbHTML(post.category);
    else categoryEl.textContent='归档 › '+post.category;
    if(originEl)originEl.innerHTML=window.CommunityPublic?.originHTML?.(post)||'';
    document.getElementById('postDate').textContent = formatDate(post.date);
    document.getElementById('postReading').textContent = post.readingTime + ' 分钟阅读';
    Post_RenderDetails(post);

    document.getElementById('postContent').innerHTML = post.community ? window.CommunityPublic.articleHTML(post.public_item) : post.content;
    var authorMarkup=postAuthor(post);
    var authorEl=document.getElementById('postAuthor');if(authorEl)authorEl.innerHTML=authorMarkup;
    if(authorCard){
      authorCard.dataset.authorUsername=Post_AuthorProfile(post).username;
      authorCard.dataset.authorItem=post.item_id||'';
      document.getElementById('postAuthorIdentity').innerHTML=authorMarkup;
      authorCard.hidden=false;
      Post_RefreshAuthorCard(authorCard);
    }
    var postHeader=document.querySelector('.post-header');
    if(postHeader)postHeader.querySelectorAll('.post-tier-row').forEach(function(row){row.remove();});
    // 精选站标放在正文右下角。
    var contentEl=document.getElementById('postContent');
    if(contentEl&&postFeatured(post)){
      contentEl.insertAdjacentHTML('beforeend','<div class="post-tier-row">'+tierSeal(post)+'</div>');
    }
    document.getElementById('postContent').querySelectorAll('img').forEach(function (img, index) {
      img.setAttribute('decoding', 'async');
      img.setAttribute('loading', index === 0 ? 'eager' : 'lazy');
    });
    document.getElementById('postContent').querySelectorAll('video').forEach(function (video) {
      video.setAttribute('playsinline', '');
      video.setAttribute('webkit-playsinline', '');
      video.addEventListener('error', function () {
        if (video.nextElementSibling && video.nextElementSibling.classList.contains('video-fallback')) return;
        var tip = document.createElement('p');
        tip.className = 'video-fallback';
        tip.innerHTML = '视频无法在当前设备播放？<a href="' + escapeHtml(video.src) + '" target="_blank" rel="noopener">点此打开原视频</a>';
        video.after(tip);
      });
    });
    renderMathIn(document.getElementById('postContent'));
    enhanceCodeBlocks(document.getElementById('postContent'));
    SiteLightbox.watch(document.getElementById('postContent'));
    buildToc();
    Post_SetupAside();
    initLikes(post.community ? post.item_id : post.slug, post.community ? 'content' : 'post');
    if (section) section.dataset.slug = post.community ? 'community-'+post.item_id : post.slug;

    var index = posts.indexOf(post);
    var prev = index > 0 ? posts[index - 1] : null;
    var next = index < posts.length - 1 ? posts[index + 1] : null;

    var prevEl = document.getElementById('prevPost');
    var nextEl = document.getElementById('nextPost');
    if (prevEl) {
      if (prev) {
        prevEl.href = postUrl(prev.slug);
        prevEl.innerHTML = '<span class="post-nav-label">上一篇</span><span class="post-nav-title">' + escapeHtml(prev.title) + '</span>';
      } else {
        prevEl.style.display = 'none';
      }
    }
    if (nextEl) {
      if (next) {
        nextEl.classList.add('next');
        nextEl.href = postUrl(next.slug);
        nextEl.innerHTML = '<span class="post-nav-label">下一篇</span><span class="post-nav-title">' + escapeHtml(next.title) + '</span>';
      } else {
        nextEl.style.display = 'none';
      }
    }
  }

  function setupReadingProgress() {
    var bar = document.getElementById('progressBar');
    if (!bar) return;

    function update() {
      var total = document.documentElement.scrollHeight - window.innerHeight;
      var percent = total > 0 ? (window.scrollY / total) * 100 : 0;
      bar.style.width = percent + '%';
    }

    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    update();
  }

  function setupTheme() {
    window.BlogTheme.setup();
    document.addEventListener('blog-theme-change', updateFavicon);
  }

  function setupMenu() {
    var toggle = document.getElementById('menuToggle');
    var nav = document.getElementById('siteNav');
    if (!toggle || !nav) return;
    function closeMenu() {
      nav.classList.remove('open');
      toggle.setAttribute('aria-expanded', 'false');
      toggle.setAttribute('aria-label', '打开菜单');
    }

    toggle.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      toggle.setAttribute('aria-expanded', String(open));
      toggle.setAttribute('aria-label', open ? '关闭菜单' : '打开菜单');
    });

    nav.addEventListener('click', function (event) {
      if (event.target.closest('a')) closeMenu();
    });
    /* 手机上点菜单外部或按 Esc 就收起下拉面板。 */
    document.addEventListener('click', function (event) {
      if (!nav.classList.contains('open')) return;
      if (nav.contains(event.target) || toggle.contains(event.target)) return;
      closeMenu();
    });
    document.addEventListener('keydown', function (event) {
      if (event.key !== 'Escape' || !nav.classList.contains('open')) return;
      closeMenu();
      toggle.focus();
    });
  }

  function setupReveal() {
    var reduceMotion = false;
    try {
      reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch (e) {
      /* 忽略 */
    }
    if (reduceMotion || !('IntersectionObserver' in window)) return;

    var selectors = [
      '#featuredPost .featured-card',
      '.section-head',
      '#postGrid .post-card',
      '#featuredRail .rail-card',
      '#homeComments .home-comment-card',
      '.category-list .category-chip',
      '.about-inner',
      '#archiveList .archive-row',
      '#timelineList .timeline-year'
    ];
    var targets = [];
    selectors.forEach(function (selector) {
      document.querySelectorAll(selector).forEach(function (el, index) {
        el.classList.add('reveal');
        el.style.transitionDelay = Math.min((index % 6) * 70, 350) + 'ms';
        targets.push(el);
      });
    });
    if (targets.length === 0) return;

    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        var el = entry.target;
        el.classList.add('in');
        observer.unobserve(el);
        window.setTimeout(function () {
          el.classList.remove('reveal');
          el.classList.remove('in');
          el.style.transitionDelay = '';
        }, 1100);
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -6% 0px' });

    targets.forEach(function (el) {
      observer.observe(el);
    });

    // 兜底:4 秒后仍未显示的内容直接显示,防止任何情况下板块一直透明
    window.setTimeout(function () {
      targets.forEach(function (el) {
        if (el.classList.contains('reveal') && !el.classList.contains('in')) {
          el.classList.add('in');
          observer.unobserve(el);
          window.setTimeout(function () {
            el.classList.remove('reveal');
            el.classList.remove('in');
            el.style.transitionDelay = '';
          }, 1100);
        }
      });
    }, 4000);
  }

  function applyContent() {
    var content = window.SITE_CONTENT || {};
    if (content.siteName) {
      document.querySelectorAll('.brand-name').forEach(function (el) {
        el.textContent = content.siteName;
      });
    }
    var introTitle = document.getElementById('introTitle');
    if (introTitle && content.introTitle) introTitle.textContent = content.introTitle;
    var introText = document.getElementById('introText');
    if (introText && content.introText) introText.textContent = content.introText;
    var aboutTitle = document.getElementById('aboutTitle');
    if (aboutTitle && content.aboutTitle) aboutTitle.textContent = content.aboutTitle;
    var aboutText = document.getElementById('aboutText');
    if (aboutText && content.aboutText) aboutText.textContent = content.aboutText;
    var aboutProse = document.getElementById('aboutProse');
    if (aboutProse && content.aboutPage) aboutProse.innerHTML = content.aboutPage;
    if (aboutProse) renderMathIn(aboutProse);
  }

  function renderMathIn(el) {
    if (!el || !window.renderMathInElement) return;
    try {
      window.renderMathInElement(el, {
        delimiters: [
          { left: '$$', right: '$$', display: true },
          { left: '\\[', right: '\\]', display: true },
          { left: '$', right: '$', display: false },
          { left: '\\(', right: '\\)', display: false }
        ],
        throwOnError: false
      });
    } catch (e) {
      /* 忽略 */
    }
  }

  function buildToc() {
    var toc = document.getElementById('toc');
    var content = document.getElementById('postContent');
    if (!toc || !content) return;
    var heads = content.querySelectorAll('h2, h3');
    var card = toc.closest('.aside-card');
    var title = card && card.querySelector('.toc-title');
    toc.hidden = heads.length === 0;
    if (title) title.hidden = toc.hidden;
    if (heads.length === 0) {
      toc.replaceChildren();
      return;
    }
    var html = '';
    heads.forEach(function (head, index) {
      var id = 'sec-' + index;
      head.id = id;
      html += '<a class="toc-link toc-' + head.tagName.toLowerCase() + '" href="' + window.location.pathname + window.location.search + '#' + id + '">' + escapeHtml(head.textContent) + '</a>';
    });
    toc.innerHTML = html;
  }

  function enhanceCodeBlocks(container) {
    if (!container) return;
    container.querySelectorAll('pre').forEach(function (pre) {
      if (pre.parentElement && pre.parentElement.classList.contains('code-block-wrap')) return;
      var wrap = document.createElement('div');
      wrap.className = 'code-block-wrap';
      pre.before(wrap);
      wrap.appendChild(pre);
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'code-copy-btn';
      btn.textContent = '复制';
      btn.addEventListener('click', function () {
        var text = pre.innerText;
        function markCopied() {
          btn.textContent = '已复制';
          btn.classList.add('copied');
          window.setTimeout(function () {
            btn.textContent = '复制';
            btn.classList.remove('copied');
          }, 1600);
        }
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(markCopied).catch(function () {
            fallbackCopy(text);
            markCopied();
          });
        } else {
          fallbackCopy(text);
          markCopied();
        }
      });
      wrap.appendChild(btn);
    });
  }

  function fallbackCopy(text) {
    var textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    try {
      document.execCommand('copy');
    } catch (e) {
      /* 忽略 */
    }
    textarea.remove();
  }

  function loginForAction() {
    if (window.BlogAuth.user()) return true;
    location.href = 'login.html?next=' + encodeURIComponent(location.pathname + location.search + location.hash);
    return false;
  }
  function initLikes(slug, type) {
    type=type||'post';
    var btn = document.getElementById('likeBtn');
    var count = document.getElementById('likeCount');
    if (!btn || !count) return;
    async function refresh() {
      try {
        var row = (await window.BlogData.likes(type, [slug]))[slug] || { count: 0, liked: false };
        count.textContent = String(row.count);
        btn.classList.toggle('liked', row.liked);
        btn.setAttribute('aria-label', row.liked ? '取消点赞' : '点赞这篇文章');
      } catch (error) { count.textContent = '—'; }
    }
    btn.onclick = async function () {
      btn.disabled = true;
      try { await window.BlogData.toggleLike(type, slug); await refresh(); }
      catch (error) { if (!(error && error.cancelled)) alert(error.message); }
      finally { btn.disabled = false; }
    };
    refresh();
    document.addEventListener('blog-auth-change', refresh);
    document.addEventListener('guest-identity-change', refresh);
  }
  var CommentLikes = (function () {
    var bound = false;
    function button(id) {
      return '<button class="comment-like-btn" type="button" data-clike="' + escapeHtml(id) + '" aria-label="点赞这条评论">' +
        '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 21s-7.6-4.9-10-9.4C.4 8.5 2.5 4.9 6 4.9c2 0 3.4 1.1 4.2 2.4h3.6c.8-1.3 2.2-2.4 4.2-2.4 3.5 0 5.6 3.6 4 6.7C19.6 16.1 12 21 12 21z"/></svg>' +
        '<span class="comment-like-count">0</span></button>';
    }
    async function decorate(container) {
      if (!bound) {
        bound = true;
        document.addEventListener('click', async function (event) {
          var btn = event.target.closest('[data-clike]');
          if (!btn) return;
          btn.disabled = true;
          try { await window.BlogData.toggleLike('comment', btn.dataset.clike); await decorate(document); }
          catch (error) { if (!(error && error.cancelled)) alert(error.message); }
          finally { btn.disabled = false; }
        });
      }
      var buttons = Array.from((container || document).querySelectorAll('[data-clike]'));
      var ids = buttons.map(function (btn) { return btn.dataset.clike; });
      try {
        var rows = await window.BlogData.likes('comment', ids);
        buttons.forEach(function (btn) {
          var row = rows[btn.dataset.clike] || { count: 0, liked: false };
          btn.classList.toggle('liked', row.liked);
          btn.querySelector('.comment-like-count').textContent = String(row.count);
        });
      } catch (error) { /* read-only fallback */ }
    }
    return { button: button, decorate: decorate };
  })();
  window.CommentLikes = CommentLikes;

  // 通用图片灯箱:文章、动态、评论里的图片点击后放大查看,支持左右滑动
  var SiteLightbox = (function () {
    var overlay = null;
    var img = null;
    var closeBtn = null;
    var prevBtn = null;
    var nextBtn = null;
    var items = [];
    var index = 0;

    function build() {
      if (overlay) return;
      overlay = document.createElement('div');
      overlay.className = 'site-lightbox';
      overlay.hidden = true;
      overlay.innerHTML =
        '<button class="site-lightbox-close" type="button" aria-label="关闭"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>' +
        '<img alt="放大查看">' +
        '<button class="site-lightbox-nav site-lightbox-prev" type="button" aria-label="上一张"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg></button>' +
        '<button class="site-lightbox-nav site-lightbox-next" type="button" aria-label="下一张"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg></button>';
      document.body.appendChild(overlay);
      img = overlay.querySelector('img');
      closeBtn = overlay.querySelector('.site-lightbox-close');
      prevBtn = overlay.querySelector('.site-lightbox-prev');
      nextBtn = overlay.querySelector('.site-lightbox-next');
      closeBtn.addEventListener('click', close);
      prevBtn.addEventListener('click', function () { show(index - 1); });
      nextBtn.addEventListener('click', function () { show(index + 1); });
      overlay.addEventListener('click', function (event) {
        if (event.target === overlay) close();
      });
      document.addEventListener('keydown', function (event) {
        if (!overlay || overlay.hidden) return;
        if (event.key === 'Escape') close();
        if (event.key === 'ArrowLeft') show(index - 1);
        if (event.key === 'ArrowRight') show(index + 1);
      });
      var startX = 0;
      overlay.addEventListener('touchstart', function (event) {
        startX = event.touches[0].clientX;
      }, { passive: true });
      overlay.addEventListener('touchend', function (event) {
        var dx = event.changedTouches[0].clientX - startX;
        if (Math.abs(dx) > 50) show(dx < 0 ? index + 1 : index - 1);
      }, { passive: true });
    }

    function show(newIndex) {
      if (!items.length) return;
      index = (newIndex + items.length) % items.length;
      img.src = items[index];
    }

    function open(sources, startIndex) {
      build();
      items = sources;
      show(startIndex || 0);
      overlay.hidden = false;
      document.body.style.overflow = 'hidden';
    }

    function close() {
      if (!overlay) return;
      overlay.hidden = true;
      document.body.style.overflow = '';
    }

    function watch(container) {
      (container || document).querySelectorAll('img:not([data-no-lightbox])').forEach(function (el) {
        if (el.dataset.lightboxBound) return;
        el.dataset.lightboxBound = '1';
        el.style.cursor = 'zoom-in';
        el.addEventListener('click', function () {
          var scope = el.closest('.moment-card') || el.closest('.post-content') || el.closest('.comment-item') || document;
          var imgs = Array.prototype.slice.call(scope.querySelectorAll('img:not([data-no-lightbox])')).map(function (n) { return n.src || n.currentSrc; });
          open(imgs, imgs.indexOf(el.src || el.currentSrc));
        });
      });
    }
    return { open: open, close: close, watch: watch };
  })();
  window.SiteLightbox = SiteLightbox;

  /* 访客身份卡片 + V0 访客等级（只对访客评论显示；注册用户仍是动态等级占位）。 */
  function GuestCardHTML(item) {
    var guest = item.guest;
    if (!guest) return '';
    if (guest.provider === 'github') {
      var login = guest.githubLogin || '';
      var icon = '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.4 7.4 0 0 1 2-.27c.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg>';
      if (login) return '<a class="guest-card guest-card-github" href="https://github.com/' + encodeURIComponent(login) + '" target="_blank" rel="noopener nofollow" title="GitHub 访客">' + icon + '<span>@' + escapeHtml(login) + '</span></a>';
      return '<span class="guest-card guest-card-github" title="GitHub 访客">' + icon + '<span>GitHub 访客</span></span>';
    }
    if (guest.provider === 'email') {
      var hint = guest.emailHint || '邮箱访客';
      var card = '<span class="guest-card guest-card-email" title="邮箱访客（邮箱不会公开）">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3.5 7l8.5 6 8.5-6"/></svg>' +
        '<span>' + escapeHtml(hint) + '</span></span>';
      var site = guest.website || (/^https:\/\/hsh-personal-blog\.pages\.dev\/api\/guest-favicon\?host=([a-z0-9.-]{4,120})$/.exec(guest.avatarUrl || '') || [])[1] || '';
      if (site) card += '<a class="guest-card guest-card-site" href="https://' + escapeHtml(site) + '" target="_blank" rel="noopener nofollow" title="访客的网站">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14.5 14.5 0 0 1 0 18M12 3a14.5 14.5 0 0 0 0 18"/></svg>' +
        '<span>' + escapeHtml(site) + '</span></a>';
      return card;
    }
    return '';
  }
  function GuestLevelHTML(item) {
    if (!item.guest) return '';
    return '<span class="level-chip guest-level" data-level="0" title="拾光等级 V0 · 访客"><span class="level-chip-v">V0</span><span class="level-chip-name">访客</span></span>';
  }

  /* 其它评论界面（如动态页）复用同一套访客卡片 / V0 等级标记。 */
  window.BlogCommentUI = { guestCard: GuestCardHTML, guestLevel: GuestLevelHTML };

  /* 当前评论区的「内容作者」：社区投稿取快照里的作者，其余（文章/关于/友链/动态/图册）默认站长。 */
  function Content_AuthorForSlug(slug) {
    var owner = { username: 'hshspacex', displayName: 'HSH(站长)', avatarUrl: 'assets/icon.jpg' };
    if (slug && slug.indexOf('community-') === 0 && window.COMMUNITY_PUBLIC && Array.isArray(window.COMMUNITY_PUBLIC.items)) {
      var item = window.COMMUNITY_PUBLIC.items.filter(function (entry) { return entry.id === slug.slice(10); })[0];
      if (item && item.author) return { username: item.author.username || '', displayName: item.author.display_name || '', avatarUrl: item.author.avatar_url || '' };
    }
    return owner;
  }

  function renderComment(item, author) {
    var isGuest = !!item.guest;
    /* 访客评论没有鼓励 / 加分按键（游客不能给评论鼓励，也没有拾光分）。 */
    var encourage = !isGuest ? window.Encouragements?.commentButton(item) : null;
    var points = !isGuest ? window.ShiguangPoints?.comment(item) : null;
    var commentMenu = window.GuestIdentity && window.GuestIdentity.commentMenu ? window.GuestIdentity.commentMenu({
      editHref: item.own && !item.legacy ? 'account.html?comment=' + encodeURIComponent(item.id) + '#my-comments' : '',
      encourageId: encourage ? item.id : '',
      pointsId: points ? item.id : '',
      pointsLabel: item.nick || item.username || '',
      pointsHidden: points ? points.button.hidden : false
    }) : '';
    var guestAvatar = item.guest && item.guest.avatarUrl ? item.guest.avatarUrl : '';
    var avatarSrc = guestAvatar || (item.avatar && /^(https:\/\/|assets\/guest-avatars\/)/.test(item.avatar) ? item.avatar : (item.nick === 'HSH(站长)' ? 'assets/icon.jpg' : 'assets/avatar-default.jpg'));
    return '' +
      '<div class="comment-item" id="comment-' + escapeHtml(item.id) + '">' +
        '<div class="comment-head' + (isGuest ? ' is-guest' : '') + '">' +
          '<img class="comment-avatar" src="' + escapeHtml(avatarSrc) + '" alt="评论用户头像">' +
          (item.username
            ? '<a class="comment-author" href="profile.html?username=' + encodeURIComponent(item.username) + '">' + escapeHtml(item.nick) + '</a>'
            : (isGuest && item.guest && item.guest.website
              ? '<a class="comment-author guest-name-link" href="https://' + escapeHtml(item.guest.website) + '" target="_blank" rel="noopener nofollow" title="访问他的网站">' + escapeHtml(item.nick) + '</a>'
              : '<strong>' + escapeHtml(item.nick) + '</strong>')) +
          (item.profileId && !item.legacy ? '<span class="comment-level" data-level-user="' + escapeHtml(item.profileId) + '"></span>' : '') +
          GuestCardHTML(item) + GuestLevelHTML(item) +
          (window.GuestIdentity && window.GuestIdentity.authorBadge ? window.GuestIdentity.authorBadge(item, author) : '') +
          '<span class="comment-time">' + escapeHtml(item.time || '') + '</span>' +
          (item.status === 'pending' ? '<span class="comment-pending">待审核</span>' : '') +
          commentMenu +
        '</div>' +
        '<div class="comment-content">' +
          (window.CommentMarkdown ? window.CommentMarkdown.buildHtml(item.content) : '<p>' + escapeHtml(item.content) + '</p>') +
        '</div>' +
        '<div class="comment-foot">' +
          (window.GuestIdentity && window.GuestIdentity.clientLabel ? window.GuestIdentity.clientLabel(item) : '') +
          (item.status === 'approved' && !item.legacy ? CommentLikes.button(String(item.id)) : '') +
          (!item.legacy ? '<button type="button" class="comment-reply-btn" data-reply-id="' + escapeHtml(item.id) + '">回复</button>' : '') +
        '</div>' +
        (points ? points.records.outerHTML : '') +
      '</div>';
  }

  function Comment_RenderThreads(rows, expanded, author) {
    var known = new Set(rows.map(function (item) { return item.id; }));
    var children = new Map(), roots = [];
    rows.forEach(function (item) {
      if (!known.has(item.parentId)) { roots.push(item); return; }
      if (!children.has(item.parentId)) children.set(item.parentId, []);
      children.get(item.parentId).push(item);
    });
    var shown = new Set();
    function renderTree(item) {
      if (shown.has(item.id)) return '';
      shown.add(item.id);
      var html = renderComment(item, author), replies = children.get(item.id);
      if (replies && replies.length) {
        var open = expanded.has(item.id);
        var label = open ? '收起回复' : '展开 ' + replies.length + ' 条回复';
        html += '<button type="button" class="comment-collapse-toggle" aria-expanded="' + open + '" data-thread="' + escapeHtml(item.id) + '" data-replies="' + replies.length + '">' + label + '</button>' +
          '<div class="comment-replies"' + (open ? '' : ' hidden') + '>' + replies.map(renderTree).join('') + '</div>';
      }
      return html;
    }
    return roots.map(renderTree).concat(rows.filter(function (item) { return !shown.has(item.id); }).map(renderTree)).join('');
  }

  function setStatus(el, message, kind) {
    if (!el) return;
    el.textContent = message;
    el.classList.remove('ok', 'err');
    if (kind) el.classList.add(kind);
  }

  /* 访客身份栏（全站评论区通用）：未登录时显示「名字 + 邮箱」输入或 GitHub 关联卡片。
   * 由 site.js 动态插入到每个评论表单，避免逐页改 HTML。 */
  function Comment_MountGuestFields(form, box) {
    var old = form.querySelector('[data-guest-fields]');
    if (old) old.remove();
    var oldRow = document.getElementById('commentGuestRow');
    if (oldRow && oldRow.parentNode === form) oldRow.remove();
    var fields = document.createElement('div');
    fields.className = 'guest-fields';
    fields.setAttribute('data-guest-fields', '');
    fields.innerHTML =
      '<div class="guest-inputs" data-guest-inputs>' +
        '<input id="commentNick" name="guestName" class="guest-input" type="text" maxlength="24" autocomplete="name" placeholder="你的名字（必填）" aria-label="你的名字">' +
        '<input id="commentEmail" name="guestEmail" class="guest-input" type="email" maxlength="120" autocomplete="email" inputmode="email" placeholder="邮箱（必填，不会公开）" aria-label="邮箱">' +
        '<input id="commentWebsite" name="guestWebsite" class="guest-input" type="text" maxlength="120" autocomplete="url" inputmode="url" placeholder="你的网站（选填，自动用网站图标做头像）" aria-label="你的网站（选填）">' +
        '<button type="button" class="guest-github-btn" data-guest-github aria-label="关联 GitHub 账号评论">' +
          '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.4 7.4 0 0 1 2-.27c.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg>' +
          '<span>关联 GitHub 账号</span>' +
        '</button>' +
      '</div>' +
      (window.GuestIdentity && window.GuestIdentity.avatarPickerHTML ? window.GuestIdentity.avatarPickerHTML() : '') +
      '<p class="guest-hint">未登录也可评论：填名字和邮箱（不会公开），或关联 GitHub 账号同步头像和名字。</p>' +
      '<div class="guest-linked" data-guest-linked hidden>' +
        '<img class="guest-linked-avatar" alt="GitHub 头像" width="32" height="32" loading="lazy">' +
        '<span class="guest-linked-who"><strong data-guest-linked-name></strong><span class="guest-card guest-card-github" data-guest-linked-login></span></span>' +
        '<button type="button" class="guest-switch-btn" data-guest-switch>切换身份</button>' +
      '</div>';
    form.insertBefore(fields, box);
    return fields;
  }

  function initComments() {
    var section = document.getElementById('commentsSection');
    if (!section) return;
    var slug = section.dataset.slug;
    if (!slug) { section.hidden = true; return; }
    var listEl = document.getElementById('commentList');
    var form = document.getElementById('commentForm');
    var box = document.getElementById('commentContent');
    var status = document.getElementById('commentStatus');
    var loadStatus = document.getElementById('commentLoadStatus');
    var retry = document.getElementById('commentRetry');
    var send = form.querySelector('button[type="submit"]');
    var auth = window.BlogAuth;
    var store = window.DraftStore;
    /* 友链评论区：对所有人都不支持图片；其它评论区：登录用户可上传图片，访客只能发纯文字。 */
    var friendsOnly = section.dataset.allowGuest === 'true';
    var guest = window.GuestIdentity;
    var guestFields = Comment_MountGuestFields(form, box);
    var nickInput = guestFields.querySelector('#commentNick');
    var emailInput = guestFields.querySelector('#commentEmail');
    var websiteInput = guestFields.querySelector('#commentWebsite');
    var guestInputs = guestFields.querySelector('[data-guest-inputs]');
    var avatarRow = guestFields.querySelector('[data-guest-avatars]');
    var avatarFileInput = avatarRow ? avatarRow.querySelector('[data-guest-avatar-file]') : null;
    var avatarResetBtn = avatarRow ? avatarRow.querySelector('[data-guest-avatar-reset]') : null;
    var avatarStatusEl = avatarRow ? avatarRow.querySelector('[data-guest-avatar-status]') : null;
    var githubBtn = guestFields.querySelector('[data-guest-github]');
    var guestHint = guestFields.querySelector('.guest-hint');
    var guestLinked = guestFields.querySelector('[data-guest-linked]');
    var guestLinkedAvatar = guestFields.querySelector('.guest-linked-avatar');
    var guestLinkedName = guestFields.querySelector('[data-guest-linked-name]');
    var guestLinkedLogin = guestFields.querySelector('[data-guest-linked-login]');
    var guestSwitch = guestFields.querySelector('[data-guest-switch]');
    var editor = window.CommentEditor && window.CommentEditor.enhance(box, {
      draftKey: false, placeholder: friendsOnly ? '写下评论，支持 Markdown（不支持图片）…' : '写下评论，支持 Markdown（登录后可插入图片）…',
      allowImages: !friendsOnly
    });
    form.noValidate = true;
    if (nickInput) nickInput.addEventListener('change', function () { if (guest) guest.remember({ name: nickInput.value }); });
    if (emailInput) emailInput.addEventListener('change', function () { if (guest) guest.remember({ email: emailInput.value }); });
    if (websiteInput) websiteInput.addEventListener('change', async function () {
      if (!guest) return;
      if (!websiteInput.value.trim()) {
        guest.remember({ website: '' }); await guest.setWebsite('');
        if (avatarStatusEl) { avatarStatusEl.textContent = ''; avatarStatusEl.className = 'guest-avatar-status'; }
        return;
      }
      var result = await guest.setWebsite(websiteInput.value);
      if (result && result.host) websiteInput.value = result.host;
      if (avatarStatusEl) {
        if (result && result.icon) { avatarStatusEl.textContent = '已使用网站图标作为头像'; avatarStatusEl.className = 'guest-avatar-status ok'; }
        else if (result && result.host) { avatarStatusEl.textContent = '没找到网站图标，可上传自定义头像'; avatarStatusEl.className = 'guest-avatar-status err'; }
        else { avatarStatusEl.textContent = '网址格式不正确，请填域名（如 example.com）'; avatarStatusEl.className = 'guest-avatar-status err'; }
      }
    });
    if (githubBtn) githubBtn.addEventListener('click', function () {
      if (guest) guest.useGithub();
      else setStatus(status, 'GitHub 关联暂时不可用，请填写名字和邮箱评论。', 'err');
    });
    if (guestSwitch) guestSwitch.addEventListener('click', function () {
      if (guest) guest.disconnect();
      Comment_SyncGuestUi();
      if (nickInput) nickInput.focus();
    });
    if (avatarFileInput) avatarFileInput.addEventListener('change', async function () {
      var file = avatarFileInput.files && avatarFileInput.files[0];
      if (!file || !guest) return;
      if (avatarStatusEl) { avatarStatusEl.textContent = '正在上传…'; avatarStatusEl.className = 'guest-avatar-status'; }
      try {
        await guest.uploadAvatar(file);
        if (avatarStatusEl) { avatarStatusEl.textContent = '头像已更新'; avatarStatusEl.className = 'guest-avatar-status ok'; }
      } catch (error) {
        if (avatarStatusEl) { avatarStatusEl.textContent = error.message || '头像上传失败，请稍后再试。'; avatarStatusEl.className = 'guest-avatar-status err'; }
      } finally { avatarFileInput.value = ''; }
    });
    if (avatarResetBtn) avatarResetBtn.addEventListener('click', function () {
      if (guest) guest.setAvatar('');
      if (avatarStatusEl) { avatarStatusEl.textContent = ''; avatarStatusEl.className = 'guest-avatar-status'; }
    });
    /* 未登录：显示访客身份栏；GitHub 已关联：显示 GitHub 卡片并隐藏输入框。 */
    function Comment_SyncGuestUi() {
      var logged = !!(auth.user && auth.user());
      if (guestFields) guestFields.hidden = logged;
      if (nickInput) nickInput.required = false;
      if (emailInput) emailInput.required = false;
      if (logged) return;
      var identity = guest ? guest.get() : { name: '', email: '', token: '', profile: null };
      var githubLinked = !!(identity.token && identity.profile && identity.profile.provider === 'github');
      if (nickInput && (!nickInput.value || identity.nameAuto) && identity.name) nickInput.value = identity.name;
      if (emailInput && !emailInput.value && identity.email) emailInput.value = identity.email;
      if (websiteInput && !websiteInput.value && identity.website) websiteInput.value = identity.website;
      if (guestInputs) guestInputs.hidden = githubLinked;
      if (avatarRow) {
        avatarRow.hidden = githubLinked;
        var avatarPreview = avatarRow.querySelector('[data-guest-avatar-preview]');
        if (avatarPreview) avatarPreview.src = identity.avatar || 'assets/avatar-default.jpg';
        var avatarReset = avatarRow.querySelector('[data-guest-avatar-reset]');
        if (avatarReset) avatarReset.hidden = !identity.avatar;
      }
      if (guestHint) {
        guestHint.hidden = githubLinked;
        guestHint.textContent = friendsOnly
          ? '未登录也可评论：填名字和邮箱（不会公开），或关联 GitHub 账号；友链评论区不支持图片。'
          : '未登录也可评论：填名字和邮箱（不会公开），或关联 GitHub 账号同步头像和名字。';
      }
      if (guestLinked) {
        guestLinked.hidden = !githubLinked;
        if (githubLinked) {
          var profile = identity.profile || {};
          if (guestLinkedAvatar) { if (profile.avatarUrl) guestLinkedAvatar.src = profile.avatarUrl; else guestLinkedAvatar.removeAttribute('src'); }
          if (guestLinkedName) guestLinkedName.textContent = profile.displayName || identity.name || 'GitHub 访客';
          if (guestLinkedLogin) guestLinkedLogin.innerHTML = '<span>' + escapeHtml(profile.githubLogin ? '@' + profile.githubLogin : 'GitHub 访客') + '</span>';
        }
      }
    }
    Comment_SyncGuestUi();
    var rows = [], expanded = new Set(), loaded = false, failed = false, generation = 0;
    var replyId = null, sending = null, draftOwner = null, draftDirty = false, identity = null;
    var loginDraftKey = 'blog-comment-login:' + slug;
    var replyBanner = document.createElement('div');
    replyBanner.className = 'comment-reply-banner'; replyBanner.hidden = true;
    form.insertBefore(replyBanner, form.firstChild);

    function Comment_ReplyTarget() {
      return rows.find(function (item) { return item.id === replyId && !item.legacy; });
    }
    function Comment_ShowReply() {
      replyBanner.hidden = !replyId;
      replyBanner.replaceChildren();
      if (!replyId) return;
      var parent = Comment_ReplyTarget();
      var icon = '<span class="crb-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 17l-5-5 5-5"/><path d="M4 12h11a5 5 0 0 1 5 5v1"/></svg></span>';
      var cancel = '<button type="button" class="comment-reply-cancel" aria-label="取消回复">×</button>';
      if (parent) {
        var quote = parent.content ? Capsule_Plain(parent.content, 34) : '';
        replyBanner.innerHTML = icon + '<span class="crb-text">回复 <strong>@' + escapeHtml(parent.nick) + '</strong>' +
          (quote ? '<span class="crb-quote"> · ' + escapeHtml(quote) + '</span>' : '') + '</span>' + cancel;
      } else {
        replyBanner.innerHTML = icon + '<span class="crb-text">' + escapeHtml(loaded ? '原评论暂时不可回复' : '正在查找回复对象…') + '</span>' + cancel;
      }
    }
    function Comment_DraftKeys(owner) {
      var keys = [store.scope('comment', slug, owner)];
      var match = location.pathname.match(/\/posts\/([a-z0-9-]+)(?:\.html)?\/?$/);
      var oldPath = match ? 'posts-' + match[1] : slug === 'about' ? 'about' : '';
      if (oldPath) {
        keys.push(store.scope('comment', oldPath, box.id, owner), store.scope('comment', oldPath + '-html', box.id, owner));
      }
      return keys;
    }
    function Comment_SaveDraft() {
      if (!store || !draftOwner || !draftDirty) return;
      var keys = Comment_DraftKeys(draftOwner);
      if (box.value.trim()) {
        if (!store.save(keys[0], { text: box.value, parentId: replyId })) return;
      } else {
        store.clear(keys[0]);
      }
      keys.slice(1).forEach(store.clear);
      draftDirty = false;
    }
    function Comment_RestoreDraft() {
      if (!store) return;
      var loginTicket = null;
      if (draftOwner !== 'anon') {
        try {
          loginTicket = window.sessionStorage.getItem(loginDraftKey);
          window.sessionStorage.removeItem(loginDraftKey);
        } catch (error) { /* Private mode can disable session storage. */ }
      }
      if (box.value || replyId) return;
      var keys = Comment_DraftKeys(draftOwner);
      var record = store.load(keys[0]) || keys.slice(1).map(store.load).filter(Boolean)
        .sort(function (a, b) { return b.savedAt - a.savedAt; })[0];
      if (!record && loginTicket) {
        var guestKey = Comment_DraftKeys('anon')[0];
        var guest = store.load(guestKey);
        if (guest && loginTicket === String(guest.savedAt)) {
          record = guest;
          if (store.save(keys[0], guest.payload)) store.clear(guestKey);
        }
      }
      if (!record || !record.payload || typeof record.payload.text !== 'string' || !record.payload.text.trim()) return;
      box.value = record.payload.text;
      replyId = typeof record.payload.parentId === 'string' ? record.payload.parentId : null;
      Comment_ShowReply();
      setStatus(status, '已恢复 ' + store.describe(record) + ' 未发送的评论。');
    }
    function Comment_Render() {
      listEl.innerHTML = rows.length ? Comment_RenderThreads(rows, expanded, Content_AuthorForSlug(slug)) : loaded ? '<p class="empty-state">还没有评论，写下第一条吧。</p>' : '';
      /* 评论异步渲染：带 #comment-<id> 锚点进入时，渲染完成后手动定位到该条评论。 */
      if (/^#comment-/.test(location.hash)) {
        var anchorEl = document.getElementById(location.hash.slice(1));
        if (anchorEl && anchorEl.scrollIntoView) anchorEl.scrollIntoView({ block: 'center' });
      }
      Comment_ShowReply();
      CommentLikes.decorate(listEl);
      if (window.SiteLevels) window.SiteLevels.decorateComments(listEl);
      window.ShiguangPoints?.loadComments(listEl);
      if (window.SiteLightbox) window.SiteLightbox.watch(listEl);
    }
    async function Comment_Refresh() {
      var attempt = ++generation;
      loadStatus.hidden = false; retry.hidden = true;
      listEl.setAttribute('aria-busy', 'true');
      setStatus(loadStatus, '正在加载评论…');
      try {
        var result = await window.BlogData.listComments(slug);
        if (attempt !== generation) return;
        rows = result; loaded = true; failed = false;
        Comment_Render(); loadStatus.hidden = true;
      } catch (error) {
        if (attempt !== generation) return;
        failed = true; retry.hidden = false;
        setStatus(loadStatus, '暂时无法加载评论，请重试。', 'err');
      } finally {
        if (attempt === generation) listEl.removeAttribute('aria-busy');
      }
    }
    function Comment_SyncIdentity() {
      Comment_SyncGuestUi();
      var actor = auth.user();
      var owner = actor ? actor.id : 'anon';
      var nextIdentity = owner + ':' + (actor && auth.isAdmin());
      if (draftOwner !== owner) {
        if (draftOwner !== null) {
          Comment_SaveDraft(); draftDirty = false;
          box.value = ''; replyId = null;
          Comment_ShowReply(); setStatus(status, '');
        }
        draftOwner = owner;
        Comment_RestoreDraft(); Comment_SaveDraft();
      }
      var changed = identity !== null && identity !== nextIdentity;
      identity = nextIdentity;
      if (changed) {
        // A prior request may contain the previous account's pending comments.
        rows = rows.filter(function (item) { return item.status === 'approved'; }).map(function (item) {
          return Object.assign({}, item, { own: item.profileId === owner });
        });
        Comment_Render(); Comment_Refresh();
      }
    }

    retry.addEventListener('click', Comment_Refresh);
    window.addEventListener('online', function () { if (failed) Comment_Refresh(); });
    window.addEventListener('pageshow', function (event) { if (event.persisted) Comment_Refresh(); });
    if (store) {
      var saveSoon = store.debounce(Comment_SaveDraft, 500);
      box.addEventListener('input', function () { draftDirty = true; saveSoon(); });
      window.addEventListener('pagehide', Comment_SaveDraft);
    }
    listEl.addEventListener('click', function (event) {
      var toggle = event.target.closest('.comment-collapse-toggle');
      if (toggle) {
        var replies = toggle.nextElementSibling;
        replies.hidden = !replies.hidden;
        if (replies.hidden) expanded.delete(toggle.dataset.thread);
        else expanded.add(toggle.dataset.thread);
        toggle.setAttribute('aria-expanded', String(!replies.hidden));
        toggle.textContent = replies.hidden ? '展开 ' + toggle.dataset.replies + ' 条回复' : '收起回复';
        return;
      }
      var btn = event.target.closest('.comment-reply-btn');
      if (!btn) return;
      replyId = btn.dataset.replyId;
      Comment_ShowReply(); draftDirty = true; Comment_SaveDraft();
      if (editor) editor.focus(); else box.focus();
    });
    replyBanner.addEventListener('click', function (event) {
      if (!event.target.closest('.comment-reply-cancel')) return;
      replyId = null;
      Comment_ShowReply(); draftDirty = true; Comment_SaveDraft();
      if (editor) editor.focus(); else box.focus();
    });
    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      if (sending) return;
      var operation = {}, submittingOwner = draftOwner;
      sending = operation; send.disabled = true;
      try {
        await auth.ready();
        Comment_SyncIdentity();
        if (submittingOwner && submittingOwner !== draftOwner) return;
        submittingOwner = draftOwner;
        var source = box.value, content = source.trim(), parentId = replyId;
        if (!content) { setStatus(status, '请输入评论内容。', 'err'); return; }
        if (Array.from(content).length > 2000) { setStatus(status, '评论不能超过 2000 字。', 'err'); return; }
        var hasImage = /!\[[^\]]*\]\(/.test(content) || /<\s*(?:img|picture|svg|video|audio|iframe|object|embed)\b/i.test(content) || /data:image\//i.test(content) || /\/storage\/v1\/object\//i.test(content) || /\/api\/public-image\//i.test(content) || /https?:\/\/[^\s)]+\.(?:png|jpe?g|gif|webp|svg|bmp|avif)\b/i.test(content);
        /* 友链评论区（data-allow-guest）对所有人都只支持文字与链接，不支持图片。 */
        if (friendsOnly && hasImage) { setStatus(status, '这个评论区不支持上传图片，请用文字和链接。', 'err'); return; }
        /* 未登录访客：全站评论区开放（名字 + 邮箱，或 GitHub 关联）；访客只能发纯文字。 */
        if (!auth.user()) {
          if (hasImage) { setStatus(status, '访客评论不支持图片，请用文字和链接。', 'err'); return; }
          if (Array.from(content).length > 1000) { setStatus(status, '游客评论不能超过 1000 字，登录后可发表更长评论。', 'err'); return; }
          if (parentId && !Comment_ReplyTarget()) { setStatus(status, '暂时无法找到要回复的评论，请重试加载或取消回复。', 'err'); return; }
          var identityNow = guest ? guest.get() : { name: '', email: '', token: '', profile: null };
          var githubLinked = !!(identityNow.token && identityNow.profile && identityNow.profile.provider === 'github');
          var nick = nickInput ? nickInput.value.trim() : '';
          var email = emailInput ? emailInput.value.trim() : '';
          if (!githubLinked) {
            if (!nick) { setStatus(status, '请填写你的名字。', 'err'); return; }
            if (Array.from(nick).length > 24) { setStatus(status, '名字不能超过 24 个字。', 'err'); return; }
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { setStatus(status, '请填写正确的邮箱地址（用于接收回复提醒，不会公开）。', 'err'); return; }
          }
          setStatus(status, '正在提交…');
          var guestSaved = await window.BlogData.addGuestComment(slug, content, {
            name: githubLinked ? '' : nick, email: githubLinked ? '' : email,
            token: identityNow.token || '', parentId: parentId,
            avatar: githubLinked ? undefined : identityNow.avatarSend,
            website: githubLinked ? undefined : identityNow.websiteSend
          });
          if (submittingOwner !== draftOwner) return;
          if (guest) {
            guest.absorb(guestSaved);
            if (guestSaved.nick && nickInput) nickInput.value = guestSaved.nick;
            if (email && emailInput) emailInput.value = email;
          }
          if (source === box.value && parentId === replyId) {
            box.value = ''; replyId = null;
            Comment_ShowReply(); draftDirty = true; Comment_SaveDraft();
          }
          setStatus(status, guestSaved && guestSaved.status === 'approved' ? '评论已发布。' : '评论已提交，审核通过后公开可见。', 'ok');
          Comment_Refresh();
          return;
        }
        if (!loginForAction()) return;
        if (parentId && !Comment_ReplyTarget()) {
          setStatus(status, '暂时无法找到要回复的评论，请重试加载或取消回复。', 'err'); return;
        }
        setStatus(status, '正在提交…');
        var saved = await window.BlogData.addComment(slug, content, parentId);
        if (submittingOwner !== draftOwner) return;
        if (parentId) expanded.add(parentId);
        if (source === box.value && parentId === replyId) {
          box.value = ''; replyId = null;
          Comment_ShowReply(); draftDirty = true; Comment_SaveDraft();
        }
        setStatus(status, saved && saved.status === 'approved' ? '评论已发布。' : '评论已提交，审核通过后公开可见。', 'ok');
        Comment_Refresh();
        /* 管理员直接回复访客会立即通过审核：顺手把回复邮件发出去（未配置邮件服务时静默跳过）。 */
        if (guest && auth.isAdmin && auth.isAdmin()) guest.flushMail();
      } catch (error) {
        if (submittingOwner === draftOwner) setStatus(status, '提交失败：' + error.message, 'err');
      } finally {
        if (sending === operation) { sending = null; send.disabled = false; }
      }
    });
    document.addEventListener('blog-auth-change', Comment_SyncIdentity);
    document.addEventListener('guest-identity-change', function () { Comment_SyncGuestUi(); CommentLikes.decorate(listEl); });
    auth.ready().then(Comment_SyncIdentity, Comment_SyncIdentity);
    if (guest && guest.ready) guest.ready().then(function () {
      Comment_SyncGuestUi();
      var notice = guest.consumeError && guest.consumeError();
      if (notice) setStatus(status, notice, 'err');
    }, function () { /* ignore */ });
    Comment_Refresh();
  }

  function updatePendingBadge(count) {
    document.querySelectorAll('.review-badge').forEach(function (el) {
      if (count > 0) {
        el.textContent = count > 99 ? '99+' : String(count);
        el.hidden = false;
      } else {
        el.hidden = true;
      }
    });
  }

  var notificationBadgeGeneration=0, notificationBadgeActor=null, unreadNotifications=null, unreadDirect=null;
  var messageCountsAt = 0;
  function Badge_UseMessageCounts(event) {
    var detail = event.detail, actor = window.BlogAuth.user();
    if (!detail) return refreshNotificationBadge();
    if (!actor || actor.id !== detail.actor || !Number.isFinite(detail.notifications) || !Number.isFinite(detail.direct)) return;
    notificationBadgeGeneration++;
    notificationBadgeActor = actor.id;
    messageCountsAt = Date.now();
    unreadNotifications = detail.notifications;
    unreadDirect = detail.direct;
    Badge_Set('.notification-badge', unreadNotifications, '未读通知');
    Badge_Set('.dm-badge', unreadDirect, '未读私信');
    Badge_Set('.user-avatar .menu-badge', unreadNotifications + unreadDirect, '未读消息');
  }
  function Badge_Set(selector,count,label){document.querySelectorAll(selector).forEach(function(el){el.hidden=!(count>0);el.textContent=count>99?'99+':String(count||0);el.setAttribute('aria-label',label+' '+count);});}
  function refreshPendingBadge(){var actor=window.BlogAuth.user();if(!actor||!window.BlogAuth.isAdmin()){updatePendingBadge(0);return;}var request=window.BlogData.reviewCount?window.BlogData.reviewCount():window.BlogData.listModeration().then(function(rows){return rows.filter(function(r){return r.status==='pending';}).length;});request.then(function(n){if(window.BlogAuth.user()&&window.BlogAuth.user().id===actor.id&&window.BlogAuth.isAdmin())updatePendingBadge(n);}).catch(function(){});}
  function refreshNotificationBadge(){var token=++notificationBadgeGeneration,actor=window.BlogAuth.user();if(notificationBadgeActor!==(actor&&actor.id)){messageCountsAt=0;unreadNotifications=null;unreadDirect=null;notificationBadgeActor=actor&&actor.id;Badge_Set('.notification-badge, .dm-badge, .user-avatar .menu-badge',0,'未读消息');updatePendingBadge(0);}if(!actor)return;
    if (messageCountsAt && Date.now() - messageCountsAt < 35000) return;
    Promise.allSettled([window.BlogData.notificationCount(),window.BlogData.dmUnreadCount()]).then(function(results){if(token!==notificationBadgeGeneration||!window.BlogAuth.user()||window.BlogAuth.user().id!==actor.id)return;
      if(results[0].status==='fulfilled'){unreadNotifications=results[0].value;Badge_Set('.notification-badge',unreadNotifications,'未读通知');}
      if(results[1].status==='fulfilled'){unreadDirect=results[1].value;Badge_Set('.dm-badge',unreadDirect,'未读私信');}
      if(unreadNotifications!==null&&unreadDirect!==null)Badge_Set('.user-avatar .menu-badge',unreadNotifications+unreadDirect,'未读消息');
      if(results.some(function(r){return r.status==='rejected';}))document.querySelectorAll('.user-avatar .menu-badge').forEach(function(el){el.setAttribute('aria-label','部分未读消息暂时无法更新');});
    });
  }

  function setupRail() {
    var rail = document.getElementById('featuredRail');
    var prev = document.getElementById('railPrev');
    var next = document.getElementById('railNext');
    if (!rail || !prev || !next) return;

    function Rail_Positions(){var start=rail.getBoundingClientRect().left+parseFloat(getComputedStyle(rail).paddingLeft||0);return Array.from(rail.children).map(function(card){return Math.min(rail.scrollWidth-rail.clientWidth,Math.max(0,card.getBoundingClientRect().left-start+rail.scrollLeft));});}
    function Rail_Update(){prev.disabled=rail.scrollLeft<=2;next.disabled=rail.scrollLeft>=rail.scrollWidth-rail.clientWidth-2;}
    function scrollRail(direction) {var positions=Rail_Positions(),left=rail.scrollLeft,target=direction>0?positions.find(function(x){return x>left+2;}):positions.reverse().find(function(x){return x<left-2;});if(target!==undefined)rail.scrollTo({left:target,behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});}
    rail.addEventListener('scroll',Rail_Update,{passive:true});window.addEventListener('resize',Rail_Update);
    rail.querySelectorAll('img').forEach(function(img){img.addEventListener('load',Rail_Update);});
    if(window.ResizeObserver)new ResizeObserver(Rail_Update).observe(rail);
    var pointer=null,dragged=false;rail.addEventListener('pointerdown',function(e){pointer={x:e.clientX,y:e.clientY};dragged=false;},{passive:true});rail.addEventListener('pointermove',function(e){if(pointer&&Math.abs(e.clientX-pointer.x)>10)dragged=true;},{passive:true});rail.addEventListener('pointerup',function(){pointer=null;},{passive:true});rail.addEventListener('click',function(e){if(dragged){e.preventDefault();dragged=false;}},true);Rail_Update();

    rail.addEventListener('pointercancel',function(){pointer=null;});
    var reduced=window.matchMedia('(prefers-reduced-motion: reduce)');
    window.setInterval(function(){
      if(document.hidden||pointer||reduced.matches||rail.children.length<2||
        rail.matches(':focus-within')||window.matchMedia('(hover:hover)').matches&&rail.matches(':hover'))return;
      if(rail.scrollLeft>=rail.scrollWidth-rail.clientWidth-2)rail.scrollTo({left:0,behavior:'smooth'});
      else scrollRail(1);
    },5000);
    prev.addEventListener('click', function () {
      scrollRail(-1);
    });
    next.addEventListener('click', function () {
      scrollRail(1);
    });
  }

  // 无聊湾经典 Badge：站点被收录后，自动切换为官方徽章（显示实时 UV / Referer / Level）。
  function setupBoringBayBadge() {
    var img = document.querySelector('img[data-boringbay-badge]');
    if (!img) return;
    var official = 'https://boringbay.com/api/badge/hsh-personal-blog.pages.dev';
    var key = 'blog:boringbay-badge-check';
    try {
      if (Date.now() - (Number(sessionStorage.getItem(key)) || 0) < 30 * 60 * 1000) return;
    } catch (error) { /* ignore */ }
    var probe = new Image();
    probe.onload = function () {
      if (probe.naturalWidth > 0) {
        img.src = official;
        try { sessionStorage.removeItem(key); } catch (error) { /* ignore */ }
      }
    };
    probe.onerror = function () {
      try { sessionStorage.setItem(key, String(Date.now())); } catch (error) { /* ignore */ }
    };
    probe.src = official + '?t=' + Date.now();
  }

  function init() {
    posts = (window.CommunityPublic ? window.CommunityPublic.mergePosts(window.BLOG_POSTS) : window.BLOG_POSTS || []);
    applyContent();
    applyAuthUi();
    setupUserMenu();
    refreshPendingBadge();
    refreshNotificationBadge();
    updateFavicon();
    var yearEl = document.getElementById('year');
    if (yearEl) {
      // 页脚版权年：建站年为 2026；跨年之后自动显示区间（如 2027 年显示「2026－2027」）。
      var siteYear = 2026, nowYear = new Date().getFullYear();
      yearEl.textContent = nowYear > siteYear ? siteYear + '–' + nowYear : String(nowYear);
    }

    renderHome();
    Featured_RenderPage();
    renderArchive();
    renderTimeline();
    Comment_SetupFeed();
    renderPost();
    initComments();
    setupReadingProgress();
    setupBoringBayBadge();
    setupTheme();
    setupMenu();
    setupReveal();
    setupRail();
    document.addEventListener('visibilitychange',function(){if(!document.hidden){refreshNotificationBadge();refreshPendingBadge();}});document.addEventListener('blog-review-change',refreshPendingBadge);
    window.addEventListener('pageshow',function(event){if(event.persisted)refreshNotificationBadge();});
    window.setInterval(function(){if(!document.hidden)refreshNotificationBadge();},60000);
  }

  // 本站仓库的 GitHub 提交热力图:悬停显示当天提交次数,不跳转
  var ContribChart = (function () {
    function level(count) {
      if (count === 0) return 0;
      if (count <= 2) return 1;
      if (count <= 4) return 2;
      if (count <= 6) return 3;
      return 4;
    }

    function render(wrap, weeks) {
      wrap.innerHTML = weeks.map(function (wk) {
        return '<div class="contrib-week">' + wk.map(function (d) {
          var label = d.date + '：' + d.count + ' 次提交';
          return '<div class="contrib-day" data-level="' + level(d.count) + '" data-tip="' + label + '"></div>';
        }).join('') + '</div>';
      }).join('');
      var tip = null;
      wrap.addEventListener('mouseover', function (event) {
        var cell = event.target.closest('.contrib-day[data-tip]');
        if (!cell) {
          if (tip) { tip.remove(); tip = null; }
          return;
        }
        if (!tip) {
          tip = document.createElement('div');
          tip.className = 'contrib-tip';
          wrap.appendChild(tip);
        }
        tip.textContent = cell.getAttribute('data-tip');
        var rect = cell.getBoundingClientRect();
        var wrapRect = wrap.getBoundingClientRect();
        var tipX = rect.left - wrapRect.left + rect.width / 2;
        var tipY = rect.top - wrapRect.top - 30;
        // 防止溢出右边界
        tip.style.left = Math.max(4, Math.min(tipX - 60, wrapRect.width - 70)) + 'px';
        tip.style.top = Math.max(0, tipY) + 'px';
      });
      wrap.addEventListener('mouseleave', function () {
        if (tip) { tip.remove(); tip = null; }
      });
    }

    function build(wrap) {
      // 按日期聚合本站仓库的提交
      var fetchPage = function (page, collected) {
        return fetch('https://api.github.com/repos/HSHSpaceX/personal-blog/commits?per_page=100&page=' + page)
          .then(function (res) { return res.json(); })
          .then(function (items) {
            if (!Array.isArray(items) || !items.length) return collected;
            collected = collected.concat(items);
            if (items.length < 100 || page >= 50) return collected;
            return fetchPage(page + 1, collected);
          });
      };
      fetchPage(1, [])
        .then(function (commits) {
          if (!Array.isArray(commits) || !commits.length) return;
          var byDate = {};
          commits.forEach(function (c) {
            var d = c.commit.committer.date.slice(0, 10);
            byDate[d] = (byDate[d] || 0) + 1;
          });
          var days = [];
          var today = new Date();
          var earliest = commits.reduce(function (date, commit) {
            var value = commit.commit && commit.commit.committer && commit.commit.committer.date;
            return value && (!date || value < date) ? value : date;
          }, '');
          var start = earliest ? new Date(earliest) : today;
          start.setHours(0, 0, 0, 0);
          var totalDays = Math.max(1, Math.round((today - start) / 86400000));
          for (var i = totalDays; i >= 0; i--) {
            var dt = new Date(today.getTime() - i * 86400000);
            var ds = dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0');
            days.push({ date: ds, count: byDate[ds] || 0 });
          }
          var weeks = [];
          var wk = [];
          days.forEach(function (d, i) {
            wk.push(d);
            if (wk.length === 7 || i === days.length - 1) {
              weeks.push(wk);
              wk = [];
            }
          });
          render(wrap, weeks);
        })
        .catch(function () {
          wrap.innerHTML = '<p style="padding:8px;color:var(--muted);font-size:13px">暂时无法加载。</p>';
        });
    }

    return { build: build };
  })();

  function buildContribChart() {
    var wrap = document.getElementById('contribCells');
    if (!wrap) return;
    ContribChart.build(wrap);
  }

  if (window.BlogStaticReady) {
    init();
  } else {
    document.addEventListener('posts-ready', init, { once: true });
  }
})();
