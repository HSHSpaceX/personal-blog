(function () {
  'use strict';

  var albums = window.SITE_ALBUMS || [];
  var albumDateFormat = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'});
  var currentAlbumId = new URLSearchParams(window.location.search).get('community') || new URLSearchParams(window.location.search).get('album');
  function allAlbums(){return window.CommunityPublic?window.CommunityPublic.mergeAlbums(albums):albums;}
  function albumURL(a){return 'gallery.html?'+(a.community?'community=':'album=')+encodeURIComponent(a.id);}
  var lightboxIndex = 0, lightboxTrigger = null;
  var slideshowTimer = null;

  function $(id) {
    return document.getElementById(id);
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

  function isAuthed() { return window.BlogAuth.isAdmin(); }

  function currentAlbum() {
    return allAlbums().filter(function (album) { return album.id === currentAlbumId; })[0] || null;
  }

  function visibleAlbums() {
    return allAlbums().filter(function (album) {
      return album.visibility !== 'private' || isAuthed();
    }).sort(function (a,b) {
      return (Date.parse(Gallery_DateValue(b))||0)-(Date.parse(Gallery_DateValue(a))||0);
    });
  }

  function Gallery_DateValue(album) {
    return album.updated_at||album.published_at||album.created;
  }

  function Gallery_Time(album) {
    var date=Gallery_DateValue(album);
    var stamp=Date.parse(date);
    if(!Number.isFinite(stamp))return null;
    var time=document.createElement('time');
    time.dateTime=date;
    time.textContent=(album.updated_at?'更新于 ':album.visibility==='private'?'创建于 ':'发布于 ')+albumDateFormat.format(stamp);
    return time;
  }

  function renderGrid() {
    var grid = $('galleryGrid');
    var list = visibleAlbums();
    if (list.length === 0) {
      grid.innerHTML = '<p class="empty-state">还没有图册。</p>';
      return;
    }
    grid.innerHTML = list.map(function (album) {
      var cover = album.photos[0] ? '<img src="' + escapeHtml(album.photos[0].src) + '" alt="'+escapeHtml(album.title)+'" loading="lazy">' : '<div class="album-cover-empty">暂无照片</div>';
      var badge = album.visibility === 'private' ? '<span class="album-badge">仅我可见</span>' : '';
      var time = Gallery_Time(album);
      return '' +
        '<article class="album-card">' +
          '<a class="album-cover-link" href="' + albumURL(album) + '"><div class="album-cover">' + cover + '</div></a>' +
          '<div class="album-card-body">' +
            '<div class="album-card-title-row"><h3><a href="' + albumURL(album) + '">' + escapeHtml(album.title) + '</a></h3>' + badge + '</div>' +
            Gallery_Author(album).outerHTML +
            '<div class="album-card-meta"><span>' + album.photos.length + ' 张照片</span>' + (time?.outerHTML||'') + '</div>' +
          '</div>' +
        '</article>';
    }).join('');
  }

  function Gallery_Author(album) {
    var author=album.author_profile||{username:'hshspacex',display_name:'HSH(站长)',avatar_url:'assets/icon.jpg'};
    if(window.PublicCards)return window.PublicCards.author(author);
    var link=document.createElement('a');link.href='profile.html?username='+encodeURIComponent(author.username);
    link.textContent=author.display_name||author.username;return link;
  }

  function Gallery_Metadata(album) {
    var meta=$('albumMeta'),time=Gallery_Time(album),count=document.createElement('span');
    meta.replaceChildren(Gallery_Author(album));
    if(time)meta.append(time);
    count.textContent=album.photos.length+' 张照片';meta.append(count);
    if(album.visibility==='private')meta.append('仅我可见');
    var description=$('albumDescription');description.hidden=!album.description&&!album.public_item?.body.document;
    if(album.public_item?.body.document)description.innerHTML=window.CommunityPublic.bodyHTML(album.public_item);
    else if(album.description){var p=document.createElement('p');p.textContent=album.description;description.replaceChildren(p);}
    else description.replaceChildren();
  }

  function renderAlbumView(albumId) {
    var album = allAlbums().filter(function (item) { return item.id === albumId; })[0];
    var view = $('albumView');
    var actions=$('albumActions');actions.replaceChildren();actions.hidden=true;
    view.hidden=false;$('galleryGrid').replaceChildren();
    if (!album || (album.visibility === 'private' && !isAuthed())) {
      $('albumTitle').textContent = '图册不存在或不可见';
      $('albumMeta').replaceChildren();$('albumDescription').hidden=true;
      $('photoGrid').innerHTML = '<p class="empty-state">内容不可用。</p>';
      window.ShiguangPoints?.showAlbum(null,actions,$('photoGrid'));
      window.CommunityDiscussion?.clear();
      return;
    }
    currentAlbumId = album.id;
    $('albumTitle').textContent = album.title;
    document.title=album.title+' - 拾光手记';
    Gallery_Metadata(album);

    var encourage=album.visibility==='private'?null:window.Encouragements;
    if(encourage)actions.append(encourage.shareButton(albumURL(album),album.title,'分享这本图册'));
    if(album.visibility!=='private')actions.hidden=!encourage&&!(album.community&&window.PublicCards);
    var grid = $('photoGrid');
    grid.innerHTML = album.photos.map(function (photo, index) {
      return '<figure class="photo-item">' +
        '<button class="photo-open" type="button" aria-label="查看第 '+(index+1)+' 张照片" data-photo-index="'+index+'">' +
        '<img src="' + escapeHtml(photo.src) + '" alt="'+escapeHtml(photo.caption||album.title)+'" loading="lazy" decoding="async"></button>' +
        (photo.caption?'<figcaption>'+escapeHtml(photo.caption)+'</figcaption>':'') +
      '</figure>';
    }).join('');
    if(!album.photos.length)grid.innerHTML='<p class="empty-state">暂无照片。</p>';
    window.ShiguangPoints?.showAlbum(album,actions,grid);
    var pointsButton=null;
    Array.prototype.slice.call(actions.children).forEach(function(child){
      if(child.dataset&&child.dataset.pointsGrant==='album'){pointsButton=child;child.remove();}
    });
    if(album.visibility!=='private'&&encourage){
      var target=album.community?'item:'+album.id:String(album.id);
      if(!pointsButton&&window.ShiguangPoints?.albumButton)pointsButton=window.ShiguangPoints.albumButton(album);
      var menuHTML=window.GuestIdentity&&window.GuestIdentity.commentMenu?window.GuestIdentity.commentMenu({
        encourageKind:'album',
        encourageId:target,
        pointsKind:'album',
        pointsId:pointsButton?target:'',
        pointsLabel:album.title,
        pointsHidden:pointsButton?pointsButton.hidden:true
      }):'';
      var menuWrap=null;
      if(menuHTML){menuWrap=document.createElement('span');menuWrap.innerHTML=menuHTML;}
      if(menuWrap&&menuWrap.firstElementChild){actions.append(menuWrap.firstElementChild);}
      else{
        actions.append(encourage.contentButton('album',album));
        if(pointsButton)actions.append(pointsButton);
      }
    }
    window.CommunityDiscussion?.show(album.community?album.id:null,actions);
  }

  function refreshPlusVisibility() {
    if ($('galleryPlus')) $('galleryPlus').hidden = !window.BlogAuth.user();
  }

  function render() {
    if (currentAlbumId) renderAlbumView(currentAlbumId);
    else renderGrid();
  }

  function openLightbox(index, trigger) {
    var album = currentAlbum();
    if (!album || album.photos.length === 0) return;
    lightboxIndex = index;
    lightboxTrigger = trigger;
    updateLightbox();
    $('lightbox').hidden = false;
    document.body.style.overflow = 'hidden';
    $('lightboxClose').focus();
  }

  function updateLightbox() {
    var album = currentAlbum();
    if (!album) return;
    var photo = album.photos[lightboxIndex];
    $('lightboxImg').src = photo.src;
    $('lightboxImg').alt = photo.caption || album.title;
    $('lightboxCaption').textContent = photo.caption || '';
    $('lightboxCounter').textContent = (lightboxIndex + 1) + ' / ' + album.photos.length;
  }

  function closeLightbox() {
    stopSlideshow();
    $('lightbox').hidden = true;
    document.body.style.overflow = '';
    if(lightboxTrigger?.isConnected)lightboxTrigger.focus();
  }

  function nextPhoto() {
    var album = currentAlbum();
    if (!album || album.photos.length === 0) return;
    lightboxIndex = (lightboxIndex + 1) % album.photos.length;
    updateLightbox();
  }

  function prevPhoto() {
    var album = currentAlbum();
    if (!album || album.photos.length === 0) return;
    lightboxIndex = (lightboxIndex - 1 + album.photos.length) % album.photos.length;
    updateLightbox();
  }

  function toggleSlideshow() {
    if (slideshowTimer) {
      stopSlideshow();
    } else {
      slideshowTimer = window.setInterval(nextPhoto, 3000);
      $('lightboxPlay').classList.add('playing');
    }
  }

  function stopSlideshow() {
    if (slideshowTimer) {
      window.clearInterval(slideshowTimer);
      slideshowTimer = null;
      $('lightboxPlay').classList.remove('playing');
    }
  }

  function setup() {
    document.getElementById('main').classList.toggle('gallery-detail',!!currentAlbumId);
    render();refreshPlusVisibility();
    var viewer=window.BlogAuth.user()?.id,admin=isAuthed();
    document.addEventListener('blog-auth-change',function(){
      var next=window.BlogAuth.user()?.id,isAdmin=isAuthed();
      if(next===viewer&&isAdmin===admin)return;
      viewer=next;admin=isAdmin;refreshPlusVisibility();render();
    });
    /* The dedicated album composer binds galleryPlus. */
    $('photoGrid').addEventListener('click',function(event){var button=event.target.closest('[data-photo-index]');if(button)openLightbox(Number(button.dataset.photoIndex),button);});
    $('lightboxClose').addEventListener('click', closeLightbox);
    $('lightboxPrev').addEventListener('click', prevPhoto);
    $('lightboxNext').addEventListener('click', nextPhoto);
    $('lightboxPlay').addEventListener('click', toggleSlideshow);
    $('lightbox').addEventListener('click', function (event) {
      if (event.target === $('lightbox')) closeLightbox();
    });
    document.addEventListener('keydown', function (event) {
      if ($('lightbox').hidden) return;
      if (event.key === 'Escape') closeLightbox();
      if (event.key === 'ArrowRight') nextPhoto();
      if (event.key === 'ArrowLeft') prevPhoto();
      if (event.key === ' ' && !event.target.closest('button')) {
        event.preventDefault();
        toggleSlideshow();
      }
    });
  }

  function boot() {
    albums = window.SITE_ALBUMS || [];
    setup();
  }

  if (window.SITE_ALBUMS && (!window.CommunityPublic || window.COMMUNITY_PUBLIC)) {
    boot();
  } else {
    document.addEventListener('posts-ready', boot);
  }
})();
