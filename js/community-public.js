/* Public snapshot helpers. User strings are text, never executable markup. */
(function(root){
 'use strict';
 var schema=typeof module==='object'&&module.exports?require('./community-schema.js'):root.CommunitySchema;
 var uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
 var ext={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','video/mp4':'mp4','application/pdf':'pdf','text/plain':'txt'};
 // Only URLs present in the deployed public snapshot may enter the shared cache.
 function Content_ImageRoutes(data) {
  var routes = new Map();
  function add(source, path) {
   var match = /^https:\/\/([a-z0-9]{20})\.supabase\.co\/storage\/v1\/object\/public\/([^?#]+)$/.exec(source);
   if (match && match[2] === path) routes.set(source, '/api/public-image/' + match[1] + '/' + path);
  }
  data.items.forEach(function (item) {
   var avatar = item.author?.avatar_url;
   var name = /\/(avatars\/[0-9a-f-]{36}\/avatar-[0-9]+\.(?:jpe?g|png|webp))$/.exec(avatar || '');
   if (name) add(avatar, name[1]);
   if (!uuid.test(item.id) || !uuid.test(item.revision_id)) return;
   (item.assets || []).forEach(function (asset) {
    if (!uuid.test(asset.id) || !['image/jpeg','image/png','image/webp'].includes(asset.mime_type)) return;
    add(asset.url, 'published-media/community/' + item.id + '/' + item.revision_id + '/' + asset.id + '.' + ext[asset.mime_type]);
   });
  });
  return routes;
 }
 var imageRoutes, indexedSnapshot;
 var failedImages = new Set();
 function Content_CurrentImages() {
  if (!root.location || !root.COMMUNITY_PUBLIC || root.location.origin + '/' !== root.BlogConfig?.SITE_BASE_URL) return null;
  if (indexedSnapshot !== root.COMMUNITY_PUBLIC) {
   failedImages.clear();
   indexedSnapshot = root.COMMUNITY_PUBLIC;
   imageRoutes = Content_ImageRoutes(indexedSnapshot);
  }
  return imageRoutes;
 }
 function Content_ImageURL(source) {
  var path = Content_CurrentImages()?.get(source);
  return path && !failedImages.has(source) ? root.location.origin + path : source;
 }
 if (root.document?.addEventListener) root.document.addEventListener('error',function (event) {
  var img = event.target;
  if (img.tagName !== 'IMG' || !img.src.startsWith(root.location.origin + '/api/public-image/')) return;
  // A failed edge request must not make a public image disappear on a free-tier outage.
  var routes = Content_CurrentImages();
  if (!routes) return;
  for (var entry of routes) {
   if (img.src === root.location.origin + entry[1]) {
    failedImages.add(entry[0]);
    img.src = entry[0];
    break;
   }
  }
 },true);
 function escape(value){return String(value||'').replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
 function description(item){var text=String(item.body.summary||item.body.text||item.body.description||item.title).replace(/\s+/g,' ').trim();while(Array.from(text).length<25)text+=' · '+item.title+'，阅读作者分享的社区记录与生活思考。';return Array.from(text).slice(0,155).join('');}
 function Content_ArticleSummary(post){
  var body=post.public_item&&post.public_item.body;
  if(!body)return String(post.excerpt||'').trim();
  var summary=String(body.summary||'').trim();
  if(summary)return summary;
  for(var block of body.document?.blocks||[]){
   if(block.type!=='paragraph')continue;
   var lead=block.runs.map(function(run){return run.text;}).join('').trim();
   if(lead)return lead;
  }
  return String(body.text||'').trim().split(/\r?\n\s*\r?\n/,1)[0].trim();
 }
 function mediaURL(url,item,asset){try{var u=new URL(url);if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash)return false;var tail=item.id+'/'+item.revision_id+'/'+asset.id+'.'+ext[asset.mime_type];if(u.pathname==='/storage/v1/object/public/published-media/community/'+tail||u.pathname==='/community/'+tail)return true;var m=/^\/([^\/]+)\/(image|video|raw)\/upload\/(v\d+\/)?community\/([^]+)$/.exec(u.pathname);return !!m&&m[4]===tail;}catch(e){return false;}}
 function validate(snapshot){
  if(!snapshot||snapshot.version!==1||!Array.isArray(snapshot.items)||Object.keys(snapshot).some(function(k){return !['version','items','deleted'].includes(k);}))throw Error('INVALID_SNAPSHOT');
  // Tombstones cover every soft-deleted content type (community_deleted_export emits the item's content_type).
  if(snapshot.deleted&&(!Array.isArray(snapshot.deleted)||snapshot.deleted.some(function(d){return !uuid.test(d.id)||!['moment','article','album'].includes(d.type)||d.legacy_id!==null&&!/^[a-zA-Z0-9_-]{1,160}$/.test(d.legacy_id)||Object.keys(d).some(function(k){return !['id','type','legacy_id'].includes(k);});})))throw Error('INVALID_SNAPSHOT');
  var ids=new Set((snapshot.deleted||[]).map(function(d){return d.id;})),slugs=new Set();snapshot.items.forEach(function(i){
   if(!uuid.test(i.id)||!uuid.test(i.revision_id)||ids.has(i.id)||!['article','moment','album'].includes(i.content_type)||!(/^[a-z0-9][a-z0-9-]{0,159}$/).test(i.slug)||typeof i.title!=='string'||!i.title.trim()||Array.from(i.title).length>160||typeof i.published_at!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(i.published_at)||isNaN(Date.parse(i.published_at))||!i.author||!(/^[a-zA-Z0-9_]{3,30}$/).test(i.author.username)||!Array.isArray(i.assets))throw Error('INVALID_SNAPSHOT');
   if(Object.keys(i).some(function(k){return !['id','revision_id','content_type','slug','title','body','published_at','updated_at','author','assets','featured','legacy'].includes(k);})||Object.keys(i.author).some(function(k){return !['username','display_name','avatar_url'].includes(k);}))throw Error('INVALID_SNAPSHOT');
   if('featured' in i&&typeof i.featured!=='boolean')throw Error('INVALID_SNAPSHOT');
   if('updated_at' in i&&(typeof i.updated_at!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(i.updated_at)||isNaN(Date.parse(i.updated_at))))throw Error('INVALID_SNAPSHOT');
   if(i.legacy&&(!['post','moment','album'].includes(i.legacy.target_type)||i.legacy.target_type!==(i.content_type==='article'?'post':i.content_type)||!(/^[a-zA-Z0-9_-]{1,160}$/).test(i.legacy.target_id)||!(/^[0-9a-f]{64}$/).test(i.legacy.source_sha256)||isNaN(Date.parse(i.legacy.published_at))||Object.keys(i.legacy).some(function(k){return !['target_type','target_id','source_sha256','published_at'].includes(k);})||(i.content_type==='article'&&i.legacy.target_id!==i.slug)))throw Error('INVALID_SNAPSHOT');
   if(i.content_type==='article'&&slugs.has(i.slug))throw Error('INVALID_SNAPSHOT');slugs.add(i.content_type==='article'?i.slug:'');ids.add(i.id);
   var assets=new Set();i.assets.forEach(function(a){if(!uuid.test(a.id)||assets.has(a.id)||!ext[a.mime_type]||typeof a.name!=='string'||!mediaURL(a.url,i,a)||Object.keys(a).some(function(k){return !['id','mime_type','name','url'].includes(k);}))throw Error('INVALID_SNAPSHOT');assets.add(a.id);});
   if(schema)schema.validate(i.content_type,i.title,i.body);else if(i.body.document)throw Error('Content schema unavailable');
   var refs=i.content_type==='album'?(i.body.photos||[]).map(function(p){return p.asset_id;}):(i.body.asset_ids||[]);
   if(refs.length!==assets.size||refs.some(function(id){return !assets.has(id);}))throw Error('INVALID_SNAPSHOT');
  });return snapshot;
 }
 function target(item){if(item.legacy)return item.content_type==='article'?'posts/'+item.slug+'.html':item.content_type==='moment'?'moments.html#moment-'+item.legacy.target_id:'gallery.html?album='+item.legacy.target_id;return item.content_type==='article'?'posts/'+item.slug+'.html':item.content_type==='moment'?'moments.html#community-'+item.id:'gallery.html?community='+item.id;}
 function attachments(item,only){return item.assets.filter(function(a){return !only||only.includes(a.id);}).map(function(a){var url=escape(Content_ImageURL(a.url)),name=escape(a.name);return a.mime_type.startsWith('image/')?'<figure><img src="'+url+'" alt="'+name+'" loading="lazy"></figure>':a.mime_type==='video/mp4'?'<video src="'+url+'" controls playsinline preload="none"></video>':'<p><a href="'+url+'" target="_blank" rel="noopener noreferrer">'+name+'</a></p>';}).join('');}
 function articleHTML(item){if(item.body.document){schema.validate(item.content_type,item.title,item.body);var used=item.body.document.blocks.filter(function(b){return b.type==='asset';}).map(function(b){return b.asset_id;});return schema.renderDocument(item.body.document,item.body.asset_ids||[],100000,function(id){return attachments(item,[id]);})+attachments(item,item.assets.map(function(a){return a.id;}).filter(function(id){return !used.includes(id)&&id!==item.body.cover_asset_id;}));}return String(item.body.text).split(/\n\s*\n/).map(function(p){return '<p>'+escape(p).replace(/\n/g,'<br>')+'</p>';}).join('')+attachments(item);}
 function Content_OriginHTML(post){
  if(post.origin_type==='original')return '原创';
  if(post.origin_type!=='repost'||!schema.safeLink(post.source_url)||!/^https?:\/\//.test(post.source_url))return '';
  return '<a href="'+escape(post.source_url)+'" rel="noopener noreferrer nofollow" target="_blank">转载 · 查看原文 ↗</a>';
 }
 function Content_BreadcrumbHTML(category){
  return '<a href="archive.html">归档</a><span aria-hidden="true">›</span><a href="archive.html?category='+encodeURIComponent(category)+'">'+escape(category)+'</a>';
 }
 function Content_AiDisclosureHTML(){return '<span aria-hidden="true">ⓘ</span> <span>包含AI生成内容</span>';}
 function bodyHTML(item){if(!item.body.document)return '<p>'+escape(item.body.text||item.body.description||'').replace(/\n/g,'<br>')+'</p>';schema.validate(item.content_type,item.title,item.body);return schema.renderDocument(item.body.document,(item.body.asset_ids||[]).concat((item.body.photos||[]).map(function(p){return p.asset_id;})),item.content_type==='article'?100000:2000,function(){return '';});}
 function authorHTML(author){var u=author.avatar_url||'',safe=/^https:\/\//.test(u)&&!/[<>"']/.test(u)&&!/[?&]token=/.test(u)?u:'assets/avatar-default.jpg';return '<a class="public-author" rel="nofollow" href="profile.html?username='+encodeURIComponent(author.username)+'"><img class="public-author-avatar" data-avatar-user="'+escape(author.username)+'" src="'+escape(safe)+'" alt="'+escape(author.display_name||author.username)+'的头像"><span>'+escape(author.display_name||author.username)+' / @'+escape(author.username)+'</span></a>';}
 function snapshot(){return root.COMMUNITY_PUBLIC||{version:1,items:[]};}
 function posts(data){return (data||snapshot()).items.filter(function(i){return i.content_type==='article';}).map(function(i){return {community:!i.legacy,item_id:i.id,slug:i.slug,title:i.title,date:(i.updated_at||(i.legacy?i.legacy.published_at:i.published_at)).slice(0,10),published_at:i.legacy?i.legacy.published_at:i.published_at,category:i.body.category||'用户投稿',readingTime:Math.max(1,Math.ceil(Array.from(i.body.text).length/400)),featured:!!i.featured,origin_type:i.body.origin_type,source_url:i.body.source_url,contains_ai_generated_content:i.body.contains_ai_generated_content===true,tags:i.body.tags||[],excerpt:description(i),content:articleHTML(i),cover:Content_ImageURL((i.assets.find(function(a){return a.id===i.body.cover_asset_id&&a.mime_type.startsWith('image/');})||i.assets.find(function(a){return a.mime_type.startsWith('image/');})||{}).url)||'assets/icon.jpg',author_profile:i.author,public_item:i};});}
 function moments(data){return (data||snapshot()).items.filter(function(i){return i.content_type==='moment';}).map(function(i){return {community:!i.legacy,id:i.legacy?i.legacy.target_id:i.id,time:i.legacy?i.legacy.published_at:i.published_at,text:i.body.text,document:i.body.document,public_item:i,media:i.assets.map(function(a){return {type:a.mime_type,src:Content_ImageURL(a.url),name:a.name};}),author_profile:i.author};});}
 function albums(data){return (data||snapshot()).items.filter(function(i){return i.content_type==='album';}).map(function(i){
  var publishedAt=i.legacy?i.legacy.published_at:i.published_at;
  return {community:!i.legacy,id:i.legacy?i.legacy.target_id:i.id,title:i.title,description:i.body.description||'',public_item:i,
   created:publishedAt.slice(0,10),published_at:publishedAt,updated_at:i.updated_at,visibility:'public',author_profile:i.author,
   photos:i.body.photos.map(function(p){var a=i.assets.find(function(a){return a.id===p.asset_id;});return {src:Content_ImageURL(a.url),caption:p.caption||''};})};
 });}
 function Content_MergeLegacy(legacy,added,key,type,data){
  var excluded=new Set(added.filter(function(p){return p.public_item&&p.public_item.legacy;}).map(function(p){return p[key];}));
  ((data||snapshot()).deleted||[]).forEach(function(d){if(d.type===type&&d.legacy_id)excluded.add(d.legacy_id);});
  var all=(legacy||[]).filter(function(p){return !excluded.has(p[key]);}).concat(added),seen=new Set();
  all.forEach(function(p){if(seen.has(p[key]))throw Error('Community/legacy identifier collision');seen.add(p[key]);});return all;
 }
 function mergePosts(legacy,data){return Content_MergeLegacy(legacy,posts(data),'slug','article',data);}
 function Content_MergeMoments(legacy,data){return Content_MergeLegacy(legacy,moments(data),'id','moment',data);}
 function Content_MergeAlbums(legacy,data){return Content_MergeLegacy(legacy,albums(data),'id','album',data);}
 var api={validate:validate,escape:escape,description:description,target:target,articleHTML:articleHTML,articleSummary:Content_ArticleSummary,originHTML:Content_OriginHTML,breadcrumbHTML:Content_BreadcrumbHTML,aiDisclosureHTML:Content_AiDisclosureHTML,bodyHTML:bodyHTML,authorHTML:authorHTML,posts:posts,moments:moments,albums:albums,mergePosts:mergePosts,mergeMoments:Content_MergeMoments,mergeAlbums:Content_MergeAlbums};
 api.imageRoutes = Content_ImageRoutes;
 api.imageURL = Content_ImageURL;
 if(typeof module==='object'&&module.exports)module.exports=api;else root.CommunityPublic=api;
})(typeof window==='object'?window:globalThis);
