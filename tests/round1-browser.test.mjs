import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {serve,fixtures,sizes,uid,options,root} from './helpers/release-browser.mjs';
const evidence=process.env.GUI_EVIDENCE_DIR?path.resolve(process.env.GUI_EVIDENCE_DIR,'..'):null;
async function capture(page,name){if(evidence){await mkdir(evidence,{recursive:true});await page.screenshot({path:path.join(evidence,name+'.png'),fullPage:true});}}
async function noOverflow(page){assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'horizontal overflow');}
async function openBrowser(){const {chromium}=await import(process.env.BROWSER_TEST_MODULE);return chromium.launch({executablePath:process.env.BROWSER_TEST_EXECUTABLE,headless:true});}
async function seed(page,type){await page.evaluate(async({type,uid})=>{
 window.__items={};window.__revs={};for(const [index,status]of ['draft','pending','approved','approved','rejected','approved'].entries()){
  const id=crypto.randomUUID(),rid=crypto.randomUUID(),i={id,author_id:uid,content_type:type,slug:'round1-'+index,created_at:'2026-10-10T02:00:00Z',community_publication_state:{status:index===5?'failed':index===3?'published':'pending',published_revision_id:rid}};
  window.__items[id]=i;window.__revs[rid]={id:rid,item_id:id,revision_no:index+1,title:['秋日草稿','等待审核的记录','已批准，等待同步','已同步仓库的记录','需要修改的记录','发布暂时失败'][index],body:{text:'管理卡片正文摘要，保持清晰的标题、状态和操作层次。'},summary:'管理卡片正文摘要，保持清晰的标题、状态和操作层次。',status,created_at:'2026-10-10T02:00:00Z',content_items:i,rejection_reason:index===4?'请补充图片说明':''};
 }if(window.CommunityUI)await window.CommunityUI.refresh();else{document.dispatchEvent(new Event('moments-feed-render'));document.querySelector('[data-content-view=mine]').click();}
},{type,uid});}

test('Round 1 Chromium: semantic SVG directory, actual colors/hit targets/glass, themes/scroll/reopen/history and four sizes',options,async()=>{
 const {server,base}=await serve(),browser=await openBrowser();const metrics=[];
 try{for(const role of ['user','admin'])for(const [width,height]of sizes){const page=await browser.newPage({viewport:{width,height},reducedMotion:'reduce'}),errors=[];page.on('pageerror',e=>errors.push(e.message));await fixtures(page,role);await page.goto(base+'/account.html#articles');await page.waitForSelector('#accountSections');await seed(page,'article');await page.waitForSelector('#communityItems .content-card');
  for(const theme of ['light','dark']){
   await page.evaluate(theme=>{document.documentElement.dataset.theme=theme;window.scrollTo(0,0);},theme);
   const toggle=page.locator('#directoryToggle');if(await toggle.getAttribute('aria-expanded')==='true')await page.keyboard.press('Escape');await toggle.focus();await page.keyboard.press('Enter');
   assert.equal(await toggle.getAttribute('aria-expanded'),'true');assert.equal(await toggle.innerText(),'');assert.equal(await toggle.locator('svg').count(),1);
   const links=page.locator('#accountDirectory [data-workspace-route]');assert.equal(await links.count(),role==='admin'?20:13);
   const data=await links.evaluateAll(nodes=>nodes.map(a=>{const s=getComputedStyle(a),svg=a.querySelector('svg'),r=a.getBoundingClientRect(),icon=getComputedStyle(svg);return {route:a.dataset.workspaceRoute,shape:svg.innerHTML,color:s.color,stroke:icon.stroke,opacity:icon.opacity,width:r.width,height:r.height,selected:a.getAttribute('aria-current')==='page'};}));
   assert.equal(new Set(data.map(a=>a.shape)).size,data.length);assert.ok(data.every(a=>a.color!=='rgba(0, 0, 0, 0)'&&a.stroke===a.color&&a.opacity==='1'&&a.height>=44));
   const active=page.locator('#accountDirectory [aria-current=page]');await active.hover();const hit=await active.evaluate(a=>{const r=a.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2,s=getComputedStyle(a);return {hit:a.contains(document.elementFromPoint(x,y)),color:s.color,bg:s.backgroundColor};});assert.equal(hit.hit,true);assert.notEqual(hit.color,hit.bg);metrics.push({role,width,height,theme,...hit});
   await capture(page,'directory-'+role+'-'+width+'-'+theme);await page.keyboard.press('Escape');assert.equal(await toggle.getAttribute('aria-expanded'),'false');
   await page.evaluate(()=>window.scrollTo(0,220));await toggle.click();assert.equal(await toggle.getAttribute('aria-expanded'),'true');await page.keyboard.press('Escape');await toggle.focus();await page.keyboard.press('Space');assert.equal(await toggle.getAttribute('aria-expanded'),'true');await page.keyboard.press('Escape');
   for(let n=0;n<3;n++){await toggle.click();await toggle.click();}
  }
  const glass=await page.locator('#communityItems .content-card').first().evaluate(e=>{const s=getComputedStyle(e);return {backdrop:s.backdropFilter,shadow:s.boxShadow,bg:s.backgroundColor,radius:s.borderRadius};});assert.notEqual(glass.backdrop,'none');assert.notEqual(glass.shadow,'none');assert.match(glass.bg,/rgba/);assert.equal(glass.radius,'20px');
  await page.evaluate(()=>window.scrollTo(0,0));await capture(page,'management-'+role+'-'+width);await page.evaluate(()=>AccountRoute.navigate('assets'));await page.goBack();await page.waitForFunction(()=>location.hash==='#articles');await page.goForward();await page.waitForFunction(()=>location.hash==='#assets');
  await page.locator('#directoryToggle').click();await page.locator('[data-workspace-route=articles]').click();if(width>700){await page.reload();await page.waitForFunction(()=>document.getElementById('directoryToggle').getAttribute('aria-expanded')==='true');}await noOverflow(page);assert.deepEqual(errors,[]);await page.close();
 }}finally{if(evidence)await writeFile(path.join(evidence,'directory-computed.json'),JSON.stringify(metrics,null,2));await browser.close();await new Promise(r=>server.close(r));}
});

test('The account directory stays below the header while the page and the menu scroll independently',options,async()=>{
 const {server,base}=await serve(),browser=await openBrowser();
 try{
  for(const width of [1280,375]){
   const page=await browser.newPage({viewport:{width,height:640},reducedMotion:'reduce'});
   await fixtures(page,'admin');
   await page.goto(base+'/account.html#articles');
   await page.waitForSelector('#accountSections');
   await seed(page,'article');
   await page.waitForSelector('#communityItems .content-card');
   if(width>700){
    await page.locator('#directoryToggle').click();
    const initialBottom=await page.locator('.workspace-directory').evaluate(el=>el.getBoundingClientRect().bottom);
    assert.ok(initialBottom < 640,'the full directory fits before the sticky position is reached');
    await page.keyboard.press('Escape');
   }
   await page.evaluate(()=>window.scrollTo(0,270));
   const position=await page.evaluate(()=>{
    const toggle=document.getElementById('directoryToggle').getBoundingClientRect();
    return {scroll:scrollY,top:toggle.top,headerBottom:document.querySelector('.site-header').getBoundingClientRect().bottom};
   });
   assert.ok(position.scroll>=250,'the page must be scrolled away from the starting position');
   assert.ok(position.top>=position.headerBottom && position.top<=position.headerBottom+20,'the trigger sticks below the header');
   await page.locator('#directoryToggle').click();
   await page.keyboard.press('End');
   const directory=await page.locator('#accountDirectory').evaluate(nav=>{
    const focused=document.activeElement.getBoundingClientRect();
    const region=nav.getBoundingClientRect();
    const toggle=document.getElementById('directoryToggle').getBoundingClientRect();
    return {scroll:scrollY,menuScroll:nav.scrollTop,top:toggle.top,
     lastVisible:focused.top>=region.top && focused.bottom<=region.bottom+1,
     hit:document.activeElement.contains(document.elementFromPoint(focused.x+focused.width/2,focused.y+focused.height/2))};
   });
   assert.equal(directory.scroll,position.scroll);
   assert.ok(directory.menuScroll>0 && directory.lastVisible && directory.hit);
   assert.ok(Math.abs(directory.top-position.top)<=10,'the collapse control does not scroll out with the links');
   await page.keyboard.press('Escape');
   assert.equal(await page.evaluate(()=>scrollY),position.scroll);
   assert.equal(await page.locator('#directoryToggle').evaluate(el=>el===document.activeElement),true);
   await noOverflow(page);
   await page.close();
  }
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});

async function resourceFixture(page){await page.evaluate(()=>{
 const mimes=['application/pdf','image/png','text/plain','video/mp4','image/jpeg'];window.__resources=Array.from({length:64},(_,i)=>({id:'30000000-0000-4000-8000-'+String(i+1).padStart(12,'0'),owner_id:window.__actor.id,original_name:(mimes[i%5].startsWith('image')?'照片':'资源')+'-'+String(i).padStart(2,'0'),mime_type:mimes[i%5],size_bytes:1024,reference_count:i===1?2:0}));
 window.__queries=[];window.CommunityData.assetsPage=async(search,kind,offset)=>{window.__queries.push({search,kind,offset,actor:window.__actor.id});if(window.__delayResources)await new Promise(r=>window.__resolveResources=r);return window.__resources.filter(a=>a.owner_id===window.__actor.id&&a.original_name.includes(search)&&((kind==='all')||(kind==='image'?a.mime_type.startsWith('image/'):kind==='video'?a.mime_type==='video/mp4':['text/plain','application/pdf'].includes(a.mime_type)))).slice(offset,offset+20);};
 window.CommunityData.signedAsset=async id=>({asset:window.__resources.find(a=>a.id===id)||{id,mime_type:'image/png',original_name:'上传图片'},url:location.origin+'/assets/icon-dark.png',expiresAt:Date.now()+60000});
 window.CommunityData.upload=async file=>{const id=crypto.randomUUID();if(window.__delayUpload)await new Promise(r=>window.__resolveUpload=r);window.__resources.unshift({id,owner_id:window.__actor.id,original_name:file.name,mime_type:file.type,size_bytes:file.size});return id;};
 });}
test('Round 1 Chromium: shared resource cards, preview/search/filter/page/upload/return and saved media order/captions; anonymous and account isolation',options,async()=>{
 const {server,base}=await serve(),browser=await openBrowser();
 try{for(const [width,height]of sizes)for(const type of ['moment','album','article']){
  const page=await browser.newPage({viewport:{width,height},reducedMotion:'reduce'}),errors=[];page.on('pageerror',e=>errors.push(e.message));await fixtures(page);await page.goto(base+(type==='article'?'/account.html#articles':type==='moment'?'/moments.html':'/gallery.html'));await page.waitForFunction(()=>!!window.CommunityData);await resourceFixture(page);
  if(type==='article'){await page.evaluate(()=>window.CommunityEditorUI.openNew('article'));await page.locator('#communityTitle').fill('文章资源对比');await page.locator('#communityRichEditor').fill('前半段内容后半段内容');await page.locator('#communityRichEditor').evaluate(e=>{const range=document.createRange(),text=e.firstChild;range.setStart(text,5);range.collapse(true);const s=getSelection();s.removeAllRanges();s.addRange(range);e.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));});await page.locator('#communitySettingsToggle').click();}
  else{if(type==='album'){await page.locator('#galleryPlus').click();await page.locator('#albumNewTitle').fill('第一轮图册');await page.locator('#albumCreateConfirm').click();}await page.locator('#composeText').fill('资源中心专项，未保存文字保留。');}
  const ids=type==='article'?{choose:'communityChooseAssets',dialog:'communityResourcePicker',list:'resourcePickerList',kind:'resourcePickerKind',search:'resourcePickerSearch',refresh:'resourcePickerRefresh',next:'resourcePickerNext',prev:'resourcePickerPrev',preview:'resourcePickerViewer',close:'resourcePickerClose',upload:'resourcePickerUpload'}:{choose:'composeChoose',dialog:'composePicker',list:'composeResources',kind:'composeKind',search:'composeSearch',refresh:'composeSearchButton',next:'composeNext',prev:'composePrev',preview:'composeViewer',close:'composePickerClose',upload:'composeUpload'};
  const $=id=>page.locator('#'+id);await $(ids.choose).click();await page.waitForSelector('#'+ids.list+' .rm-item');assert.equal(await $(ids.list).locator('.rm-item').count(),20);assert.equal(await $(ids.list).locator('.community-row').count(),0);
  let visible=await $(ids.list).textContent();if(type==='album')assert.doesNotMatch(visible,/video\/|application\/pdf|text\/plain/);if(type==='moment'){assert.doesNotMatch(visible,/application\/pdf|text\/plain/);assert.match(visible,/video\/mp4/);}if(type==='article')assert.match(visible,/application\/pdf/);
  await $(ids.list).locator('.rm-item').first().getByRole('button',{name:'预览',exact:true}).click();await page.waitForFunction(id=>document.getElementById(id).children.length>0,ids.preview);assert.ok((await $(ids.preview).boundingBox()).height>=24,'resource preview must be painted');await capture(page,'resources-'+type+'-'+width);await noOverflow(page);
  await $(ids.next).click();await page.waitForFunction(id=>document.getElementById(id).textContent.includes('第 2 页'),type==='article'?'resourcePickerPage':'composePage');assert.equal(await $(ids.prev).isDisabled(),false);await $(ids.prev).click();
  await $(ids.search).fill('照片-01');await $(ids.refresh).click();await page.waitForFunction(id=>document.getElementById(id).querySelectorAll('.rm-item').length===1,ids.list);assert.equal(await $(ids.next).isDisabled(),true);await $(ids.search).fill('');await $(ids.kind).selectOption('image');await page.waitForFunction(id=>document.getElementById(id).querySelectorAll('.rm-item').length===20,ids.list);assert.doesNotMatch(await $(ids.list).textContent(),/video\/|application\//);
  await $(ids.list).locator('.rm-item').first().getByRole('button',{name:'选择并返回'}).click();assert.equal(await $(ids.dialog).evaluate(d=>d.open),false);
  if(type==='article'){await page.locator('#communityRichEditor').focus();await page.keyboard.type('继续输入');assert.match(await page.locator('#communityRichEditor p').last().textContent(),/^继续输入后半段内容/);}
  if(type==='moment'){await $(ids.choose).click();await $(ids.kind).selectOption('video');await page.waitForFunction(id=>document.getElementById(id).textContent.includes('video/mp4'),ids.list);await $(ids.list).locator('.rm-item').first().getByRole('button',{name:'选择并返回'}).click();assert.equal(await page.locator('.compose-media-card video').count(),1);}
  await $(ids.choose).click();await $(ids.upload).setInputFiles({name:'专项上传.png',mimeType:'image/png',buffer:await readFile(path.join(root,'assets/icon-dark.png'))});await page.waitForFunction(()=>window.__resources.some(a=>a.original_name==='专项上传.png'));await $(ids.close).click();
  if(type==='article'){assert.match(await page.locator('#communityRichEditor').textContent(),/前半段内容/);await page.locator('#communitySave').click();await page.waitForFunction(()=>document.getElementById('communityEditor').dataset.dirty==='false');const body=await page.evaluate(()=>window.__saves.at(-1));assert.ok(body.asset_ids.length);assert.doesNotMatch(JSON.stringify(body),/storage\/|https?:|token=/);}
  else{if(type==='album'){await page.locator('[aria-label="图片说明"]').first().fill('原始图片说明');await page.locator('#composeMedia button').filter({hasText:'后移'}).first().click();}await page.evaluate(()=>document.getElementById('composeSave').click());await page.waitForFunction(()=>document.getElementById('composeStatus').textContent.includes('草稿已保存'));await page.locator('[data-content-view=mine]').click();await page.waitForSelector('#composeMine .content-card');await capture(page,'filter-'+type+'-mine-'+width);await page.locator('#composeMine button').filter({hasText:'在本页修改'}).click();if(type==='album')assert.equal(await page.locator('[aria-label="图片说明"]').last().inputValue(),'原始图片说明');assert.match(await page.locator('#composeText').inputValue(),/未保存文字保留/);await page.locator('[data-content-view=public]').click();assert.equal(await page.locator('#composeMine').isVisible(),false);await capture(page,'filter-'+type+'-public-'+width);await page.goBack();assert.equal(await page.locator('[data-content-view=mine]').getAttribute('aria-pressed'),'true');}
  await $(ids.choose).click();await page.evaluate(()=>{window.__delayResources=true;});await $(ids.refresh).click();await page.waitForFunction(()=>!!window.__resolveResources);await page.evaluate(()=>{window.__actor={id:'00000002-0000-4000-8000-000000000002'};document.dispatchEvent(new Event('blog-auth-change'));window.__resolveResources();});assert.equal(await $(ids.dialog).evaluate(d=>d.open),false);assert.equal(await $(ids.list).textContent(),'');if(type!=='article'){assert.equal(await page.locator('#composeMine').textContent(),'');assert.equal(await page.locator('#composeText').inputValue(),'');await page.evaluate(()=>{window.__actor=null;document.dispatchEvent(new Event('blog-auth-change'));});assert.equal(await page.locator('[data-content-view=mine]').isVisible(),false);assert.equal(await page.locator('#composeMine').isVisible(),false);assert.equal(await page.locator('#composePublic').isVisible(),true);}
  assert.deepEqual(errors,[]);await page.close();
 }}finally{await browser.close();await new Promise(r=>server.close(r));}
});

test('Round 1 Chromium: home/archive/featured capsule pagination preserves filters and has card spacing',options,async()=>{
 const {server,base}=await serve(),browser=await openBrowser();
 try{for(const [width,height]of sizes){const page=await browser.newPage({viewport:{width,height},reducedMotion:'reduce'});await fixtures(page);const posts=Array.from({length:26},(_,i)=>({slug:'round1-'+i,title:'分页文章 '+i,date:'2026-10-'+String(i+1).padStart(2,'0'),category:'杂谈',tags:['专项'],excerpt:'文章列表分页间距与筛选保持专项。',cover:'assets/icon-dark.png',featured:i<25,readingTime:1}));await page.route('**/js/posts.js*',r=>r.fulfill({contentType:'text/javascript',body:'window.BLOG_POSTS='+JSON.stringify(posts)}));
  for(const url of ['/index.html','/archive.html?category='+encodeURIComponent('杂谈')+'&tag='+encodeURIComponent('专项')+'&featured=1','/featured.html']){await page.goto(base+url);await page.waitForSelector('.post-pagination');const pager=page.locator('.post-pagination');const geometry=await pager.evaluate(n=>{const b=n.querySelector('button'),s=getComputedStyle(b),cards=[...document.querySelectorAll('#postGrid .post-card,#archiveList .archive-row,#featuredGrid .post-card')],last=cards.at(-1);return {radius:s.borderRadius,height:b.getBoundingClientRect().height,gap:n.getBoundingClientRect().top-last.getBoundingClientRect().bottom};});assert.equal(geometry.radius,'999px');assert.ok(geometry.height>=44);assert.ok(geometry.gap>=32,JSON.stringify({url,width,...geometry}));assert.equal(await pager.getByRole('button',{name:'上一页'}).isDisabled(),true);await capture(page,'pagination-'+(url.includes('archive')?'archive':url.includes('featured')?'featured':'home')+'-'+width);await pager.getByRole('button',{name:'下一页'}).click();await page.waitForURL(/page=2/);if(url.includes('archive')){const u=new URL(page.url());assert.equal(u.searchParams.get('category'),'杂谈');assert.equal(u.searchParams.get('tag'),'专项');assert.equal(u.searchParams.get('featured'),'1');}await noOverflow(page);}
  await page.close();
 }}finally{await browser.close();await new Promise(r=>server.close(r));}
});

test('Round 1 Chromium: admin featured UI persists across reopen, cancels/reselects, reports failure and author notification links correctly',options,async()=>{
 const {server,base}=await serve(),browser=await openBrowser();
 try{const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];page.on('pageerror',e=>errors.push(e.message));await fixtures(page,'admin');
  await page.addInitScript(({uid})=>{
   const item='60000000-0000-4000-8000-000000000001',revision='60000000-0000-4000-8000-000000000002';let community,blog;
   Object.defineProperty(window,'CommunityData',{configurable:true,get:()=>community,set:value=>{
    value.publishedArticles=async()=>[{id:item,author_id:uid,content_type:'article',slug:'featured-ui',published_revision_id:revision,featured:sessionStorage.getItem('round1-featured')==='true',content_revisions:{title:'专项精选文章'}}];
    value.setFeatured=async(id,state)=>{window.BlogAuth.requireAdmin();if(window.__featureError)throw Error('精选保存失败');const before=sessionStorage.getItem('round1-featured')==='true';sessionStorage.setItem('round1-featured',String(state));if(state&&!before){const events=JSON.parse(sessionStorage.getItem('round1-notices')||'[]');events.push({id:events.length+1,type:'content_featured',title:'文章已入选精选',body:'你的文章被站长选为精选。',revision_id:revision,target_type:'content',target_id:item,read:false});sessionStorage.setItem('round1-notices',JSON.stringify(events));}};community=value;
   }});
   Object.defineProperty(window,'BlogData',{configurable:true,get:()=>blog,set:value=>{value.listNotifications=async()=>JSON.parse(sessionStorage.getItem('round1-notices')||'[]');value.markNotificationsRead=async()=>{};blog=value;}});
  },{uid});
  await page.goto(base+'/account.html#featured-management');await page.waitForSelector('#featuredManagementList article');assert.match(await page.locator('#featuredManagementList').textContent(),/专项精选文章/);assert.equal(await page.locator('#featuredManagementList a').getAttribute('href'),'posts/featured-ui.html');
  const button=()=>page.locator('#featuredManagementList button');await button().click();await page.waitForFunction(()=>document.getElementById('featuredManagementList').textContent.includes('取消精选'));await capture(page,'featured-management');await page.reload();await page.waitForFunction(()=>document.getElementById('featuredManagementList').textContent.includes('取消精选'));
  await button().click();await page.waitForFunction(()=>document.getElementById('featuredManagementList').textContent.includes('设置精选'));assert.equal(await page.evaluate(()=>JSON.parse(sessionStorage.getItem('round1-notices')).length),1);await button().click();await page.waitForFunction(()=>document.getElementById('featuredManagementList').textContent.includes('取消精选'));assert.equal(await page.evaluate(()=>JSON.parse(sessionStorage.getItem('round1-notices')).length),2);
  await page.evaluate(()=>window.__featureError=true);await button().click();await page.waitForFunction(()=>document.getElementById('managementStatus').textContent.includes('精选保存失败'));assert.match(await button().textContent(),/取消精选/);await page.evaluate(()=>window.__featureError=false);
  await page.goto(base+'/messages.html');await page.waitForSelector('#messagesList .message-item');assert.equal(await page.locator('#messagesList .message-item').count(),2);const href=await page.locator('#messagesList a').first().getAttribute('href');assert.equal(href,'account.html?revision=60000000-0000-4000-8000-000000000002#articles');await capture(page,'featured-notification');
  await page.goto(base+'/account.html#featured-management');await page.waitForSelector('#featuredManagementList button');await page.evaluate(()=>{window.__admin=false;document.dispatchEvent(new Event('blog-auth-change'));});assert.equal(await page.locator('#accountAdminNav a').count(),0);assert.equal(await page.locator('#featured-management').isVisible(),false);assert.equal(await page.evaluate(async()=>{try{await CommunityData.setFeatured('60000000-0000-4000-8000-000000000001',true);return false;}catch{return true;}}),true);assert.deepEqual(errors,[]);await page.close();
 }finally{await browser.close();await new Promise(r=>server.close(r));}
});

test('Round 1 Chromium: featured topic stays curated while recommendations include all posts for visitors and members',options,async()=>{
 const {server,base}=await serve(),browser=await openBrowser();
 try{for(const guest of [false,true]){
  const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'});await fixtures(page);
  if(guest)await page.route('**/js/auth.js*',r=>r.fulfill({contentType:'text/javascript',body:'window.BlogAuth={ready:async()=>{},user:()=>null,configured:()=>false,isAdmin:()=>false};'}));
  const posts=Array.from({length:15},(_,i)=>({slug:'featured-public-'+i,title:'公开精选文章 '+i,date:'2026-10-'+String(i+1).padStart(2,'0'),category:'杂谈',tags:[],excerpt:'精选专题公开访问专项测试。',cover:'assets/icon-dark.png',featured:i<14,readingTime:1}));await page.route('**/js/posts.js*',r=>r.fulfill({contentType:'text/javascript',body:'window.BLOG_POSTS='+JSON.stringify(posts)}));
  await page.goto(base+'/featured.html');await page.waitForFunction(()=>document.querySelectorAll('#featuredGrid .post-card').length===12);assert.match(await page.locator('#featuredGrid .post-card').first().textContent(),/公开精选文章 13/);assert.equal(await page.locator('#featuredGrid a[href="posts/featured-public-14.html"]').count(),0);await page.locator('#featuredNext').click();await page.waitForURL(/page=2/);await page.waitForFunction(()=>document.querySelectorAll('#featuredGrid .post-card').length===2);assert.equal(await page.locator('#featuredNext').isDisabled(),true);await capture(page,'featured-topic-'+(guest?'guest':'member'));
  posts[13].featured=false;await page.goto(base+'/featured.html');await page.waitForSelector('#featuredGrid .post-card');assert.equal(await page.locator('#featuredGrid a[href="posts/featured-public-13.html"]').count(),0);await page.goto(base+'/index.html');await page.waitForSelector('#featuredRail .rail-card');
  const more=page.locator('#featuredSection a[href="featured.html?mode=recommended"]');
  assert.equal(await more.count(),1);
  assert.equal(await page.locator('#featuredSection h2').textContent(),'推荐文章');
  await capture(page,'featured-home-'+(guest?'guest':'member'));
  await more.click();
  await page.waitForURL('**/featured.html?mode=recommended');
  await page.waitForSelector('#featuredGrid .post-card');
  assert.equal(await page.locator('.page-head h1').textContent(),'推荐文章');
  assert.match(await page.locator('#featuredGrid .post-card').first().textContent(),/公开精选文章 12/);
  await page.locator('#featuredNext').click();
  await page.waitForURL(/mode=recommended&page=2/);
  await page.waitForFunction(()=>document.querySelectorAll('#featuredGrid .post-card').length===3);
  assert.equal(await page.locator('#featuredGrid h3 a[href="posts/featured-public-14.html"]').count(),1);
  await page.close();
 }}finally{await browser.close();await new Promise(r=>server.close(r));}
});
