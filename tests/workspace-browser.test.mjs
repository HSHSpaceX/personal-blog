import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const configured=process.env.BROWSER_TEST_MODULE&&process.env.BROWSER_TEST_EXECUTABLE;
const options={skip:!configured&&'Configure a real Chromium browser.'};
const uid='00000001-0000-4000-8000-000000000001',asset='00000002-0000-4000-8000-000000000002';
const sizes=[[1440,900],[1024,768],[768,1024],[375,812]];
async function serve(){const server=createServer(async(req,res)=>{try{const file=path.resolve(root,'.'+new URL(req.url,'http://localhost').pathname),relative=path.relative(root,file);if(relative.startsWith('..')||path.isAbsolute(relative))throw Error('Path');res.setHeader('Content-Type',({'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.jpg':'image/jpeg','.png':'image/png'})[path.extname(file)]||'application/octet-stream');res.end(await readFile(file));}catch{res.writeHead(404);res.end();}});await new Promise(r=>server.listen(0,'127.0.0.1',r));return {server,base:'http://127.0.0.1:'+server.address().port};}
async function fixtures(page,role='user',missing=false){
 await page.addInitScript(()=>{window.__editorEngine='legacy';});
 const profile={id:uid,username:'test_user',display_name:'测试作者',bio:'生活与创作',avatar_url:'assets/avatar-default.jpg'};
 const scripts={
 'auth.js':`window.__actor={id:'${uid}',email:'test@example.invalid'};window.__admin=${role==='admin'};window.BlogAuth={ready:async()=>{},user:()=>window.__actor,configured:()=>true,isAdmin:()=>!!window.__actor&&window.__admin,requireUser(){if(!this.user())throw Error('Login required');return this.user();},requireAdmin(){if(!this.isAdmin())throw Error('Admin required');return this.user();},signOut:async()=>{window.__actor=null;document.dispatchEvent(new Event('blog-auth-change'));},resetPassword:async()=>{}};`,
 'blog-data.js':`window.BlogData={getProfile:async()=>(${JSON.stringify(profile)}),notificationCount:async()=>3,dmUnreadCount:async()=>{${missing?"throw Object.assign(Error('Could not find the function public.dm_unread_count in the schema cache'),{code:'PGRST202'})":"return 2"};},messageUnreadCount:async()=>5,followerCount:async()=>4,following:async()=>false,toggleFollow:async()=>true,likes:async()=>({}),listComments:async()=>[],listLatestComments:async()=>[],listModeration:async()=>[],listNotifications:async()=>[],markNotificationsRead:async()=>{}};`,
 'community-data.js':`window.__revs=JSON.parse(sessionStorage.getItem('fixture-revs')||'{}');window.__items=JSON.parse(sessionStorage.getItem('fixture-items')||'{}');window.__saves=[];const persist=()=>{sessionStorage.setItem('fixture-revs',JSON.stringify(window.__revs));sessionStorage.setItem('fixture-items',JSON.stringify(window.__items));};const files=[{id:'${asset}',original_name:'我的图片.png',mime_type:'image/png',size_bytes:100,reference_count:0}];window.CommunityData={errorMessage:e=>e.code==='PGRST202'?'当前 Supabase 环境缺少表或 RPC，请站长执行 migrations 并核对项目。操作未完成。':e.message,listItems:async()=>{${missing?"throw Object.assign(Error('当前 Supabase 环境尚未部署，请站长执行 migrations。'),{code:'PGRST205'})":"return Object.values(window.__items).map(i=>({...i,content_revisions:Object.values(window.__revs).filter(r=>r.item_id===i.id).slice(-1)}))"};},listAssets:async()=>files,assetsPage:async()=>files,orphans:async()=>[],listReviews:async()=>[],trash:async()=>[],publishedArticles:async()=>[],siteSettings:async()=>[],saveSiteSettings:async()=>{window.__siteSaveRequests=(window.__siteSaveRequests||0)+1;if(window.__siteSaveError)throw Error('文案保存失败');return crypto.randomUUID();},create:async(type,slug,title,body)=>{const i={id:crypto.randomUUID(),author_id:window.__actor.id,content_type:type,slug};window.__items[i.id]=i;return window.CommunityData.save(i,title,body);},save:async(item,title,body)=>{window.__saveRequests=(window.__saveRequests||0)+1;if(window.__saveError)throw Error('RPC 拒绝保存');if(window.__invalidSave)return null;if(window.__delaySave)await new Promise(r=>window.__resolveSave=r);const id=crypto.randomUUID();window.__revs[id]={id,item_id:item.id,title,body:structuredClone(body),status:'draft',content_items:item};window.__saves.push(body);persist();return id;},getRevision:async id=>{if(window.__readError)throw Error('暂无法读取版本');if(!window.__revs[id])throw Error('无权访问');return structuredClone(window.__revs[id]);},submit:async id=>{if(window.__submitError)throw Error('RPC 拒绝提交审核');window.__revs[id].status=window.__admin?'approved':'pending';persist();},signedAsset:async()=>({asset:files[0],url:location.origin+'/assets/avatar-default.jpg',expiresAt:Date.now()+60000})};`,
 'comment-edit-data.js':`window.CommentEditData={mine:async()=>[],queue:async()=>[]};`,
 'public-profile-data.js':`window.PublicProfileData={profile:async()=>(${JSON.stringify(profile)}),counts:async()=>[4,2],legacy:()=>[],content:async(id,type,offset)=>Array.from({length:offset?1:20},()=>({kind:type,title:'公开作品',text:'已公开内容',target_path:'moments.html#moment-test',username:'test_user',display_name:'测试作者'})),followers:async()=>[${JSON.stringify(profile)}],following:async()=>[${JSON.stringify(profile)}],likes:async()=>[],resolveLegacy:r=>r};`,
 'message-data.js':`window.MessageData={threads:async()=>[],unsent:async()=>[],orphans:async()=>[],unread:async()=>2,uuid:id=>/^[0-9a-f-]{36}$/.test(id||'')};`,
 'github-credentials.js':`window.GitHubCredentials={get:()=>window.__admin?'fixture-only':'',clear(){},validate:async()=>{},connect:async()=>{}};`
 };
 await page.route('**/*',async route=>{const url=new URL(route.request().url());if(url.hostname!=='127.0.0.1'){await route.abort();return;}const script=scripts[url.pathname.split('/').at(-1)];if(script)await route.fulfill({contentType:'text/javascript',body:script});else await route.continue();});
}
async function layout(page,label){const result=await page.evaluate(()=>({width:document.documentElement.scrollWidth,viewport:innerWidth,visible:[...document.querySelectorAll('[data-workspace-panel]')].filter(p=>!p.hidden).map(p=>p.id)}));assert.ok(result.width<=result.viewport,label+' overflow: '+JSON.stringify(result));assert.equal(result.visible.length,1,label+' only one independent module');}
async function navigate(page,route){await page.evaluate(r=>window.AccountRoute.navigate(r),route);await page.waitForFunction(r=>document.getElementById('accountSections').dataset.activeModule===r,route);}

test('articles show only Vditor during a normal open and preserve the draft if loading fails',options,async()=>{
 const {server,base}=await serve();
 const {chromium}=await import(process.env.BROWSER_TEST_MODULE);
 const browser=await chromium.launch({executablePath:process.env.BROWSER_TEST_EXECUTABLE,headless:true});
 try{
  for(const failed of [false,true]){
   const page=await browser.newPage({viewport:{width:failed?375:1280,height:810}});
   const errors=[];
   page.on('pageerror',error=>errors.push(error.message));
   await fixtures(page);
   await page.addInitScript(()=>Object.defineProperty(window,'__editorEngine',{get:()=>undefined,set:()=>{}}));
   let finishLoad;
   const loading=new Promise(resolve=>{finishLoad=resolve;});
   await page.route('**/vendor/vditor/dist/index.min.js',async route=>{
    await loading;
    if(failed)await route.abort();
    else await route.continue();
   });
   await page.goto(base+'/account.html#articles',{waitUntil:'domcontentloaded'});
   await page.locator('[data-new-content="article"]').waitFor();
   await page.evaluate(()=>{
    const item={id:crypto.randomUUID(),author_id:window.__actor.id,content_type:'article',slug:'editor-loading'};
    const id=crypto.randomUUID();
    window.__items[item.id]=item;
    window.__revs[id]={id,item_id:item.id,content_items:item,status:'draft',title:'已有草稿',body:{text:'这段正文来自之前的草稿。',asset_ids:[]}};
    CommunityEditorUI.openDraft(id);
   });
   await page.getByText('正在加载文章编辑器…').waitFor();
   const oldEditor=page.locator('#communityRichEditor');
   const oldToolbar=page.locator('#communityLegacyToolbar');
   const sourceToggle=page.locator('#communitySourceToggle');
   for(const control of [oldEditor,oldToolbar,sourceToggle,page.locator('#communityText')])assert.equal(await control.isVisible(),false);
   finishLoad();
   if(failed){
    await oldEditor.waitFor();
    assert.equal(await oldToolbar.isVisible(),true);
    assert.equal(await sourceToggle.isVisible(),true);
    assert.match(await oldEditor.textContent(),/这段正文来自之前的草稿/);
    assert.equal(await page.locator('.vditor-mount').isVisible(),false);
   }else{
    await page.waitForFunction(()=>document.querySelector('.vditor-mount .vditor-ir .vditor-reset')?.textContent.includes('这段正文来自之前的草稿'));
    assert.equal(await oldEditor.isVisible(),false);
    assert.equal(await oldToolbar.isVisible(),false);
    assert.equal(await sourceToggle.isVisible(),false);
   }
   await page.locator('#communityTitle').fill('编辑并保留原正文');
   await page.locator('#communitySave').click();
   await page.waitForFunction(()=>window.__saves.length===1);
   assert.match(await page.evaluate(()=>window.__saves[0].text),/这段正文来自之前的草稿/);
   assert.deepEqual(errors,[]);
   await page.close();
  }
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});

test('real Chromium workspace: four widths, user/admin shared editor, routes/history/drafts, resource selection, saves, previews, themes and private clearing',options,async()=>{
 const {server,base}=await serve(),imported=await import(process.env.BROWSER_TEST_MODULE),browser=await imported.chromium.launch({executablePath:process.env.BROWSER_TEST_EXECUTABLE,headless:true});
 try{for(const role of ['user','admin'])for(const [width,height]of sizes){const page=await browser.newPage({viewport:{width,height}}),errors=[];page.on('pageerror',e=>errors.push(e.message));await fixtures(page,role);await page.goto(base+'/account.html#content');await page.waitForFunction(()=>document.getElementById('content').hidden===false);await layout(page,role+' '+width);
  assert.equal(await page.locator('#communityRichEditor').getAttribute('data-editor-core'),'shared-v1');
  assert.equal(await page.locator('#accountAdminNav a').count(),role==='admin'?7:0);
  await page.locator('#directoryToggle').click();assert.equal(await page.locator('#directoryToggle').getAttribute('aria-expanded'),'true');await page.locator('[data-workspace-route="assets"]').click();await page.waitForFunction(()=>!document.getElementById('assets').hidden);await layout(page,'assets');
  if(width===375)assert.equal(await page.locator('#directoryToggle').getAttribute('aria-expanded'),'false');
  await navigate(page,'articles');await page.evaluate(()=>window.CommunityEditorUI.openNew('article'));await page.locator('#communityTitle').fill('共享编辑器文章');await page.locator('#communityRichEditor').fill('未保存草稿 <script>window.compromised=1</script>');
  const beforeLeave=page.url();page.once('dialog',dialog=>dialog.dismiss());await page.evaluate(()=>window.AccountRoute.navigate('assets'));assert.equal(page.url(),beforeLeave);assert.equal(await page.locator('#communityEditor').isVisible(),true);assert.match(await page.locator('#communityRichEditor').textContent(),/未保存草稿/);
  await page.locator('#communitySave').click();await page.waitForFunction(()=>document.getElementById('communityEditor').dataset.dirty==='false');await navigate(page,'assets');await navigate(page,'articles');assert.match(await page.locator('#communityRichEditor').textContent(),/未保存草稿/);
  await page.goBack();await page.waitForFunction(()=>!document.getElementById('assets').hidden);await page.goForward();await page.waitForFunction(()=>!document.getElementById('content').hidden);
  await page.locator('#communityRichEditor').click();await page.keyboard.press('Control+a');await page.locator('[data-editor-tool="bold"]').click();
  if(!(await page.locator('#communityMeta').isVisible()))await page.locator('#communitySettingsToggle').click();await page.locator('#communityChooseAssets').click();await page.locator('#resourcePickerList button').first().click();assert.equal(await page.locator('#communityResourcePicker').evaluate(d=>d.open),false);
  await page.locator('#communityTextPreview').click();assert.ok((await page.locator('#communityPreviewBody').textContent()).includes('<script>'));assert.equal(await page.locator('#communityPreviewBody script, #communityPreviewBody [onerror]').count(),0);
  await page.locator('#communitySave').click();await page.waitForFunction(()=>document.getElementById('communityStatus').textContent.includes('草稿已保存'));const body=await page.evaluate(()=>window.__saves.at(-1));assert.equal(body.document.version,1);assert.equal(body.asset_ids[0],asset);assert.ok(body.document.blocks.some(b=>b.type==='asset'));
  await page.locator('#communitySubmit').click();await page.waitForFunction(()=>document.getElementById('communityStatus').textContent.includes('提交成功'));assert.match(await page.locator('#communityPreviewState').textContent(),role==='admin'?/approved/:/pending/);
  for(const type of ['moment','album']){await navigate(page,type==='moment'?'moments':'albums');await page.locator('[data-new-content="'+type+'"]').click();await page.waitForURL(type==='moment'?'**/moments.html':'**/gallery.html');assert.equal(await page.locator('#communityRichEditor').count(),0);await page.goto(base+'/account.html#articles');await page.waitForFunction(()=>!document.getElementById('content').hidden);}
  for(const route of ['my-comments','notifications','direct-messages','connections','security']){await navigate(page,route);await layout(page,route);}
  await navigate(page,'articles');await page.evaluate(()=>window.CommunityEditorUI.openNew('article'));await page.locator('#communityTitle').fill('主站统一编辑器');await page.locator('#communityRichEditor').fill('同一编辑器、资源中心与安全结构化正文。');await page.locator('#communitySave').click();await page.waitForFunction(()=>document.getElementById('communityEditor').dataset.dirty==='false');await page.locator('#themeToggle').click();await page.locator('#directoryToggle').click();await layout(page,'dark');
  if(process.env.GUI_EVIDENCE_DIR){await mkdir(process.env.GUI_EVIDENCE_DIR,{recursive:true});await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:path.join(process.env.GUI_EVIDENCE_DIR,role+'-'+width+'-dark.png'),fullPage:true});if(width===375)await page.keyboard.press('Escape');await page.locator('#themeToggle').click();await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:path.join(process.env.GUI_EVIDENCE_DIR,role+'-'+width+'-light.png'),fullPage:true});}
  await page.reload();await page.waitForFunction(()=>!document.getElementById('content').hidden);assert.equal(await page.evaluate(()=>document.querySelectorAll('[data-workspace-panel]:not([hidden])').length),1);
  await page.evaluate(()=>{window.__actor={id:'00000003-0000-4000-8000-000000000003'};window.__admin=false;document.dispatchEvent(new Event('blog-auth-change'));});await page.waitForFunction(()=>document.getElementById('communityRichEditor').textContent==='');assert.equal(await page.locator('#accountAdminNav a').count(),0);assert.equal(await page.evaluate(()=>window.compromised),undefined);assert.deepEqual(errors,[]);await page.close();
 }}finally{await browser.close();await new Promise(r=>server.close(r));}
});

test('real Chromium: missing backend leaves directory usable; legacy HTML converts in the same safe core',options,async()=>{
 const {server,base}=await serve(),imported=await import(process.env.BROWSER_TEST_MODULE),browser=await imported.chromium.launch({executablePath:process.env.BROWSER_TEST_EXECUTABLE,headless:true});
 try{const page=await browser.newPage({viewport:{width:1440,height:900}});await fixtures(page,'admin',true);await page.goto(base+'/account.html');await page.waitForFunction(()=>document.getElementById('accountStatus').textContent.includes('migrations'));await navigate(page,'articles');await page.waitForFunction(()=>document.getElementById('communityStatus').textContent.includes('尚未部署'));await layout(page,'backend unavailable');
 await page.goto(base+'/admin.html?preview=1');await page.waitForURL('**/account.html?preview=1#articles');assert.equal(await page.locator('iframe:not(#catFrame),[data-github-pat]').count(),0);assert.equal(await page.locator('#communityToolbar [data-editor-tool="bold"]').count(),1);
 const conversion=await page.evaluate(()=>window.LegacyContent.convert('<h2>历史标题</h2><p><strong>奥匈</strong>保留正文</p>',{DOMParser}));assert.equal(conversion.document.blocks[0].type,'heading');assert.ok(conversion.text.includes('奥匈'));assert.deepEqual(conversion.document.blocks[1].runs[0].marks,['bold']);await page.close();
 }finally{await browser.close();await new Promise(r=>server.close(r));}
});

test('real Chromium retired GitHub entry saves through the sole Supabase editor, no PAT or GitHub writes',options,async()=>{
 const {server,base}=await serve(),imported=await import(process.env.BROWSER_TEST_MODULE),browser=await imported.chromium.launch({executablePath:process.env.BROWSER_TEST_EXECUTABLE,headless:true});
 try{const page=await browser.newPage({viewport:{width:1440,height:900}});await fixtures(page,'admin');let githubRequests=0;await page.route('https://api.github.com/**',async route=>{githubRequests++;await route.abort();});await page.goto(base+'/admin.html');await page.waitForURL('**/account.html#articles');await page.evaluate(()=>window.CommunityEditorUI.openNew('article'));await page.locator('#communityTitle').fill('旧入口统一保存');await page.locator('#communityRichEditor').fill('保存原始文字 <script>不会执行</script>');await page.locator('#communityTextPreview').click();assert.equal(await page.locator('#communityPreviewBody script').count(),0);await page.locator('#communitySave').click();await page.waitForFunction(()=>document.getElementById('communityEditor').dataset.dirty==='false');assert.equal(await page.evaluate(()=>window.__saveRequests),1);assert.equal(githubRequests,0);assert.equal(await page.locator('[data-github-pat],iframe:not(#catFrame)').count(),0);assert.equal(await page.locator('#communityRichEditor').getAttribute('data-editor-core'),'shared-v1');await page.close();
 }finally{await browser.close();await new Promise(r=>server.close(r));}
});

test('real Chromium unsaved protection: fields, formatting, navigation cancellation/history, failed saves/submits and no duplicate revisions',options,async()=>{
 const {server,base}=await serve(),imported=await import(process.env.BROWSER_TEST_MODULE),browser=await imported.chromium.launch({executablePath:process.env.BROWSER_TEST_EXECUTABLE,headless:true});
 try{for(const width of [1440,375]){
  const page=await browser.newPage({viewport:{width,height:812}}),dialogs=[];
  await fixtures(page);await page.goto(base+'/account.html#articles');await page.waitForFunction(()=>!document.getElementById('content').hidden);
  page.on('dialog',async dialog=>{dialogs.push(dialog.type());await dialog.dismiss();});
  const dirty=()=>page.locator('#communityEditor').getAttribute('data-dirty');
  const unload=()=>page.evaluate(()=>{const event=new Event('beforeunload',{cancelable:true});window.dispatchEvent(event);return event.defaultPrevented;});
  await page.evaluate(()=>window.CommunityEditorUI.openNew('article'));assert.equal(await dirty(),'false');assert.equal(await unload(),false);
  await page.locator('#communityCloseEditor').click();assert.equal(dialogs.length,0);
  await navigate(page,'assets');await navigate(page,'articles');
  await page.evaluate(()=>window.CommunityEditorUI.openNew('article'));await page.locator('#communityTitle').fill('未保存保护');await page.locator('#communityRichEditor').fill('正文');
  assert.equal(await dirty(),'true');assert.equal(await unload(),true);
  const originalURL=page.url(),originalText=await page.locator('#communityRichEditor').innerHTML();
  if(width===375){await page.locator('#directoryToggle').click();await page.locator('[data-workspace-route="assets"]').click();assert.equal(await page.locator('#directoryToggle').getAttribute('aria-expanded'),'true');await page.keyboard.press('Escape');}
  else await page.evaluate(()=>window.AccountRoute.navigate('assets'));
  assert.equal(page.url(),originalURL);assert.equal(await page.locator('[data-workspace-route="articles"]').getAttribute('aria-current'),'page');assert.equal(await page.locator('#communityEditor').isVisible(),true);assert.equal(await page.locator('#communityRichEditor').innerHTML(),originalText);
  await page.locator('#communityCloseEditor').click();assert.equal(await page.locator('#communityEditor').isVisible(),true);assert.equal(page.url(),originalURL);
  // Cancelling traversal restores the original entry rather than adding an incorrect replacement.
  const backDialog=page.waitForEvent('dialog');await page.evaluate(()=>history.back());await backDialog;await page.waitForFunction(url=>location.href===url,originalURL);assert.equal(await page.locator('#communityEditor').isVisible(),true);
  await page.locator('#communitySave').click();await page.waitForFunction(()=>document.getElementById('communityEditor').dataset.dirty==='false');assert.equal(await unload(),false);
  const revision=await page.evaluate(()=>Object.keys(window.__revs)[0]),savedURL=page.url();
  await page.locator('#communitySettingsToggle').click();assert.equal(await dirty(),'false','settings view does not change body');
  for(const [id,value] of [['communityTitle','更改标题'],['communityCategory','软件设计'],['communitySummary','摘要'],['communityTags','test']]){
   await (id==='communityCategory'?page.locator('#'+id).selectOption(value):page.locator('#'+id).fill(value));assert.equal(await dirty(),'true',id);await page.locator('#communitySave').click();await page.waitForFunction(()=>document.getElementById('communityEditor').dataset.dirty==='false');
  }
  await page.locator('#communityRichEditor').click();await page.keyboard.press('Control+a');await page.locator('[data-editor-tool="bold"]').click();assert.equal(await dirty(),'true');await page.locator('#communitySave').click();await page.waitForFunction(()=>document.getElementById('communityEditor').dataset.dirty==='false');
  await page.locator('[data-asset-choice]').first().check();assert.equal(await dirty(),'true');await page.locator('#communitySave').click();await page.waitForFunction(()=>document.getElementById('communityEditor').dataset.dirty==='false');
  await page.locator('#communityCover').selectOption(asset);assert.equal(await dirty(),'true');await page.locator('#communitySave').click();await page.waitForFunction(()=>document.getElementById('communityEditor').dataset.dirty==='false');
  await page.locator('#communityChooseAssets').click();await page.locator('#resourcePickerList button').first().click();assert.equal(await dirty(),'true');await page.locator('#communitySave').click();await page.waitForFunction(()=>document.getElementById('communityEditor').dataset.dirty==='false');
  await page.locator('[data-asset-choice]').first().uncheck();assert.equal(await dirty(),'true');await page.locator('[data-asset-choice]').first().check();await page.locator('#communitySave').click();await page.waitForFunction(()=>document.getElementById('communityEditor').dataset.dirty==='false');
  await page.locator('#communityTextPreview').click();assert.equal(await dirty(),'false');assert.equal(await unload(),false);
  await page.locator('#communityTitle').fill('保存失败后仍保留');await page.evaluate(()=>window.__saveError=true);await page.locator('#communitySave').click();await page.waitForFunction(()=>document.getElementById('communityStatus').textContent.includes('RPC 拒绝保存'));assert.equal(await dirty(),'true');assert.equal(await unload(),true);assert.equal(await page.locator('#communityTitle').inputValue(),'保存失败后仍保留');
  await page.evaluate(()=>{window.__saveError=false;window.__invalidSave=true;});await page.locator('#communitySave').click();await page.waitForFunction(()=>document.getElementById('communityStatus').textContent.includes('保存未确认'));assert.equal(await dirty(),'true');assert.equal(await unload(),true);await page.evaluate(()=>{window.__invalidSave=false;window.__submitError=true;});await page.locator('#communitySubmit').click();await page.waitForFunction(()=>document.getElementById('communityStatus').textContent.includes('草稿已保存；提交审核失败'));assert.equal(await dirty(),'false');assert.equal(await unload(),false);assert.match(await page.locator('#communityEditorState').textContent(),/草稿.*审核提交失败/);assert.equal(await page.evaluate(()=>Object.values(window.__revs).at(-1).status),'draft');
  const count=await page.evaluate(()=>Object.keys(window.__revs).length);await page.evaluate(()=>window.__submitError=false);await page.locator('#communitySubmit').click();await page.waitForFunction(()=>document.getElementById('communityStatus').textContent.includes('提交成功'));assert.equal(await page.evaluate(()=>Object.keys(window.__revs).length),count,'submit retry reuses the saved revision');assert.equal(await unload(),false);
  await page.locator('#communityCloseEditor').evaluate(b=>b.click());await page.evaluate(()=>window.CommunityEditorUI.openNew('article'));await page.locator('#communityTitle').fill('丢弃测试');await page.locator('#communityRichEditor').fill('只在当前会话存在的正文');
  const beforeDiscard=await page.evaluate(()=>Object.keys(window.__revs).length);page.removeAllListeners('dialog');page.once('dialog',dialog=>dialog.accept());await navigate(page,'assets');assert.equal(await page.locator('#communityRichEditor').textContent(),'');assert.equal(await page.evaluate(()=>Object.keys(window.__revs).length),beforeDiscard);assert.equal(await unload(),false);
  await page.evaluate(()=>history.back());await page.waitForFunction(()=>!document.getElementById('content').hidden);
  await page.evaluate(()=>window.CommunityEditorUI.openNew('article'));await page.locator('#communityTitle').fill('前进取消测试');const beforeForward=page.url();page.once('dialog',dialog=>dialog.dismiss());const forwardDialog=page.waitForEvent('dialog');await page.evaluate(()=>history.forward());await forwardDialog;await page.waitForFunction(url=>location.href===url,beforeForward);assert.equal(await page.locator('#communityTitle').inputValue(),'前进取消测试');assert.equal(await page.locator('#communityEditor').isVisible(),true);
  page.once('dialog',dialog=>dialog.accept());await page.evaluate(()=>history.forward());await page.waitForFunction(()=>!document.getElementById('assets').hidden);assert.equal(await page.locator('#communityRichEditor').textContent(),'');
  await page.goto(savedURL);await page.waitForFunction(()=>!document.getElementById('communityPreview').hidden);assert.equal(await unload(),false);assert.ok(await page.evaluate(id=>!!window.__revs[id],revision));
  await page.close();
 }}finally{await browser.close();await new Promise(r=>server.close(r));}
});

test('real Chromium unsaved session: edits during save, read failure recovery, actual beforeunload and account clearing',options,async()=>{
 const {server,base}=await serve(),imported=await import(process.env.BROWSER_TEST_MODULE),browser=await imported.chromium.launch({executablePath:process.env.BROWSER_TEST_EXECUTABLE,headless:true});
 try{const page=await browser.newPage({viewport:{width:375,height:812}});await fixtures(page);await page.goto(base+'/account.html#articles');await page.waitForFunction(()=>!document.getElementById('content').hidden);
  await page.evaluate(()=>window.CommunityEditorUI.openNew('article'));await page.locator('#communityTitle').fill('保存会话');await page.locator('#communityRichEditor').fill('初始正文');await page.locator('#communitySave').click();await page.waitForFunction(()=>document.getElementById('communityEditor').dataset.dirty==='false');await page.locator('#communityRichEditor').fill('修改正文');
  await page.evaluate(()=>{delete window.__resolveSave;window.__delaySave=true;});await page.locator('#communitySave').click();await page.waitForFunction(()=>typeof window.__resolveSave==='function');await page.locator('#communityRichEditor').fill('保存途中继续输入');await page.evaluate(()=>{window.__delaySave=false;window.__resolveSave();});await page.waitForFunction(()=>document.getElementById('communityStatus').textContent.includes('草稿已保存'));assert.equal(await page.locator('#communityRichEditor').textContent(),'保存途中继续输入');assert.equal(await page.locator('#communityEditor').getAttribute('data-dirty'),'true');
  // A real same-tab navigation invokes Chromium's native beforeunload dialog.
  const currentURL=page.url();let sawUnload=false;page.once('dialog',async dialog=>{assert.equal(dialog.type(),'beforeunload');sawUnload=true;await dialog.dismiss();});await page.locator('.header-actions a[href="index.html"]').click();assert.equal(sawUnload,true);assert.equal(page.url(),currentURL);assert.equal(await page.locator('#communityRichEditor').textContent(),'保存途中继续输入');
  await page.evaluate(()=>{window.__actor={id:'00000003-0000-4000-8000-000000000003'};document.dispatchEvent(new Event('blog-auth-change'));});await page.waitForFunction(()=>document.getElementById('communityRichEditor').textContent==='');assert.equal(await page.locator('#communityEditor').getAttribute('data-dirty'),'false');assert.equal(await page.locator('#communityPreviewAssets a').count(),0);
  await navigate(page,'articles');await page.evaluate(()=>window.CommunityEditorUI.openNew('article'));await page.locator('#communityTitle').fill('读取失败恢复');await page.locator('#communityRichEditor').fill('后端已保存');await page.evaluate(()=>window.__readError=true);await page.locator('#communitySave').click();await page.waitForFunction(()=>document.getElementById('communityStatus').textContent.includes('草稿已保存；暂无法读取'));assert.equal(await page.locator('#communityEditor').getAttribute('data-dirty'),'false');const count=await page.evaluate(()=>Object.keys(window.__revs).length);await page.evaluate(()=>window.__readError=false);await page.locator('#communitySave').click();await page.waitForFunction(()=>document.getElementById('communityStatus').textContent==='草稿已保存。');assert.equal(await page.evaluate(()=>Object.keys(window.__revs).length),count,'successful create followed by failed read does not create a duplicate revision');
  await page.locator('#communityTitle').fill('异步保存期间切换账号');await page.locator('#communityRichEditor').fill('不得在新账号复现');await page.evaluate(()=>window.__delaySave=true);await page.locator('#communitySave').click();await page.waitForFunction(()=>typeof window.__resolveSave==='function');await page.evaluate(()=>{window.__oldSave=window.__resolveSave;window.__actor={id:'00000004-0000-4000-8000-000000000004'};document.dispatchEvent(new Event('blog-auth-change'));});await page.waitForFunction(()=>document.getElementById('communityRichEditor').textContent==='');assert.equal(await page.locator('#communityEditor').getAttribute('data-dirty'),'false');assert.equal(await page.locator('#communityPreviewAssets a').count(),0);
  await navigate(page,'articles');await page.evaluate(()=>window.CommunityEditorUI.openNew('article'));await page.locator('#communityTitle').fill('新账号保存');await page.locator('#communityRichEditor').fill('B 账号草稿');await page.locator('#communitySave').click();await page.waitForFunction(()=>window.__resolveSave!==window.__oldSave);await page.evaluate(()=>window.__oldSave());await page.waitForFunction(()=>window.__saves.at(-1).text.trim()==='不得在新账号复现');assert.equal(await page.locator('#communitySave').isDisabled(),true,'old completion cannot unlock the new session save');assert.equal(await page.locator('#communityRichEditor').textContent(),'B 账号草稿');await page.evaluate(()=>{window.__delaySave=false;window.__resolveSave();});await page.waitForFunction(()=>document.getElementById('communityEditor').dataset.dirty==='false');assert.equal(await page.evaluate(()=>window.__saves.filter(b=>(b.text||'').trim()==='B 账号草稿').length),1);
  assert.equal(await page.evaluate(()=>Object.values(history.state||{}).some(v=>typeof v==='string'&&v.includes('不得在新账号复现'))),false);
  await page.close();
 }finally{await browser.close();await new Promise(r=>server.close(r));}
});

test('real Chromium unified management: safe source, caret insertion, formula preview, shared resource cards and role-gated modules',options,async()=>{
 const {server,base}=await serve(),imported=await import(process.env.BROWSER_TEST_MODULE),browser=await imported.chromium.launch({executablePath:process.env.BROWSER_TEST_EXECUTABLE,headless:true});
 try{for(const role of ['user','admin']){const page=await browser.newPage({viewport:{width:375,height:812}}),errors=[];page.on('pageerror',e=>errors.push(e.message));await fixtures(page,role);await page.goto(base+'/account.html#articles');await page.waitForFunction(()=>!document.getElementById('content').hidden);
  await page.evaluate(()=>window.CommunityEditorUI.openNew('article'));await page.locator('#communityTitle').fill('统一管理验收');await page.locator('#communityRichEditor').fill('前半后半');await page.locator('#communityRichEditor').evaluate(el=>{const range=document.createRange();range.setStart(el.firstChild,2);range.collapse(true);const selection=getSelection();selection.removeAllRanges();selection.addRange(range);el.dispatchEvent(new MouseEvent('mouseup'));});
  await page.locator('[data-editor-tool="insertLocalImage"]').click();await page.waitForSelector('#resourcePickerList .rm-item');assert.equal(await page.locator('#resourcePickerList .rm-thumb img').count(),1);await page.locator('#resourcePickerList button').first().click();assert.equal(await page.locator('#communityRichEditor [data-content-asset]').count(),1);
  const contents=await page.locator('#communityRichEditor').evaluate(el=>[...el.children].map(n=>n.dataset.contentAsset?'asset':n.textContent));assert.deepEqual(contents,['前半','asset','后半'],await page.locator('#communityRichEditor').innerHTML());
  await page.locator('#communitySourceToggle').click();const source=await page.locator('#communitySource').inputValue();assert.match(source,/data-content-asset/);await page.locator('#communitySource').fill('<iframe src="javascript:x"></iframe>');await page.locator('#communitySave').click();await page.waitForFunction(()=>document.getElementById('communityStatus').classList.contains('err'));assert.equal(await page.locator('#communityEditor').getAttribute('data-dirty'),'true');assert.equal(await page.evaluate(()=>window.__saveRequests||0),0);
  await page.locator('#communitySource').fill(source+'<p>$x^2$</p>');await page.locator('#communitySourceToggle').click();await page.locator('#communityTextPreview').click();assert.ok(await page.locator('#communityPreviewBody .katex').count());await page.locator('#communitySave').click();await page.waitForFunction(()=>document.getElementById('communityEditor').dataset.dirty==='false');
  await navigate(page,'assets');assert.equal(await page.locator('#assetCenterList .rm-item').count(),1);assert.ok(await page.locator('#assetCenterList .rm-thumb img').count());await page.locator('#assetCenterList .rm-actions button').filter({hasText:'重命名'}).click({trial:true});await layout(page,'shared resource card');
  for(const route of ['featured-management','site-settings','comment-moderation','review-center','review-policies','trash']){await page.evaluate(r=>window.AccountRoute.navigate(r),route);await page.waitForFunction(()=>!!document.querySelector('[data-workspace-panel]:not([hidden])'));assert.equal(await page.evaluate(()=>document.getElementById('accountSections').dataset.activeModule),role==='user'&&route!=='trash'?'overview':route);await layout(page,route+' '+role);}
  if(role==='admin'){await navigate(page,'site-settings');await page.waitForSelector('#siteSetting_introText');assert.equal(await page.locator('#siteSettingsFields textarea').count(),2);await page.locator('#siteSetting_introText').fill('文案未保存');const siteUrl=page.url();page.once('dialog',d=>d.dismiss());await page.evaluate(()=>window.AccountRoute.navigate('assets'));assert.equal(page.url(),siteUrl);assert.equal(await page.locator('#siteSetting_introText').inputValue(),'文案未保存');await page.evaluate(()=>window.__siteSaveError=true);await page.locator('#siteSettingsSave').click();await page.waitForFunction(()=>document.getElementById('managementStatus').textContent.includes('文案保存失败'));assert.equal(await page.evaluate(()=>window.CommunityManagement.isDirty()),true);await page.evaluate(()=>window.__siteSaveError=false);await page.locator('#siteSettingsSave').click();await page.waitForFunction(()=>!window.CommunityManagement.isDirty());assert.equal(await page.evaluate(()=>window.__siteSaveRequests),2);await navigate(page,'assets');}
  assert.equal(await page.locator('iframe:not(#catFrame),[data-github-pat]').count(),0);assert.deepEqual(errors,[]);await page.close();
 }}finally{await browser.close();await new Promise(r=>server.close(r));}
});


test('real Chromium social pages: four widths, user/admin DM history, image preview, retry identity, read state, back navigation and public profile tabs',options,async()=>{
 const {server,base}=await serve(),imported=await import(process.env.BROWSER_TEST_MODULE),browser=await imported.chromium.launch({executablePath:process.env.BROWSER_TEST_EXECUTABLE,headless:true});
 try{for(const role of ['user','admin'])for(const [width,height] of sizes){const page=await browser.newPage({viewport:{width,height}}),errors=[];page.on('pageerror',e=>errors.push(e.message));await fixtures(page,role);
  await page.route('**/js/message-data.js*',r=>r.fulfill({contentType:'text/javascript',body:
   'const tid="00000004-0000-4000-8000-000000000004",peer={id:"00000003-0000-4000-8000-000000000003",username:"other_user",display_name:"会话对方",bio:"公开简介",avatar_url:"assets/avatar-default.jpg"};window.__chatRows=Array.from({length:21},(_,i)=>({id:crypto.randomUUID(),message_no:21-i,sender_id:i%2?window.__actor.id:peer.id,body:"消息 "+(21-i),created_at:"2026-10-11T10:00:00Z",assets:i===0?[{id:"'+asset+'",original_name:"会话图片.png"}]:[]}));window.__chatCalls=[];window.__lostOnce=true;const seen=new Map();window.MessageData={uuid:v=>/^[0-9a-f-]{36}$/.test(v||""),threads:async()=>[{...peer,id:tid,unread_count:1,last_message_at:"2026-10-11T10:00:00Z"}],threadInfo:async()=>({id:tid,peer,peer_read_no:100}),messages:async(id,before)=>window.__chatRows.filter(m=>!before||m.message_no<before).slice(0,20),markRead:async()=>{},unread:async()=>0,unsent:async()=>[],orphans:async()=>[],signedAsset:async()=>({url:location.origin+"/assets/avatar-default.jpg",expiresAt:Date.now()+60000}),upload:async f=>({id:"'+asset+'",original_name:f.name}),send:async(id,body,ids,nonce)=>{window.__chatCalls.push(nonce);if(seen.has(nonce))return seen.get(nonce);const mid=crypto.randomUUID();seen.set(nonce,mid);window.__chatRows.unshift({id:mid,message_no:22,sender_id:window.__actor.id,body,created_at:"2026-10-11T10:01:00Z",assets:ids.map(id=>({id,original_name:"发送图片.png"}))});if(window.__lostOnce){window.__lostOnce=false;throw Error("响应丢失");}return mid;}};'}));
  await page.goto(base+'/messages.html?tab=dm');await page.waitForSelector('#dmThreads button');
  assert.equal(await page.locator('#dmPlaceholder').isVisible(),width>650);
  const threadButton=page.locator('#dmThreads button').first();
  assert.equal(await threadButton.locator('.dm-unread').getAttribute('aria-label'),'1 条未读');
  await threadButton.focus();await threadButton.press('Enter');await page.waitForSelector('#dmHistory .dm-image');
  assert.equal(await page.locator('.dm-conversations').isVisible(),width>650);
  assert.equal(await page.locator('#dmPlaceholder').isVisible(),false);
  assert.equal(await page.evaluate(()=>document.activeElement.id),'dmPeer');
  assert.equal(await page.locator('#dmThreads [aria-current="true"]').count(),1);assert.ok((await page.locator('#dmHistory').textContent()).includes('已读'));assert.ok(await page.locator('#dmPeer a').count());assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.locator('#dmHistory .dm-image').first().click();assert.equal(await page.locator('#dmImagePreview').evaluate(d=>d.open),true);await page.locator('#dmImageClose').click();await page.locator('#dmOlder').click();assert.equal(await page.locator('#dmHistory .dm-message').count(),21);
  await page.locator('#dmImages').setInputFiles({name:'发送图片.png',mimeType:'image/png',buffer:await readFile(path.join(root,'assets/icon-dark.png'))});await page.waitForSelector('#dmAttachments .dm-image');await page.locator('#dmBody').fill('只发送一次 <script>危险字符串</script>');await page.locator('#dmSend').click();await page.waitForFunction(()=>document.getElementById('dmChatStatus').textContent.includes('发送未确认'));assert.match(await page.locator('#dmBody').inputValue(),/只发送一次/);await page.locator('#dmSend').click();await page.waitForFunction(()=>document.getElementById('dmChatStatus').textContent==='已发送。');assert.equal(await page.locator('#dmHistory .dm-message').count(),22);const calls=await page.evaluate(()=>window.__chatCalls);assert.equal(calls.length,2);assert.equal(calls[0],calls[1]);assert.equal(await page.locator('#dmHistory script,#dmHistory [onerror]').count(),0);
  if(process.env.GUI_EVIDENCE_DIR){await mkdir(process.env.GUI_EVIDENCE_DIR,{recursive:true});await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:path.join(process.env.GUI_EVIDENCE_DIR,'chat-'+role+'-'+width+'-light.png'),fullPage:true});await page.locator('#themeToggle').click();await page.screenshot({path:path.join(process.env.GUI_EVIDENCE_DIR,'chat-'+role+'-'+width+'-dark.png'),fullPage:true});await page.locator('#themeToggle').click();}
  if(width===375){
   await page.evaluate(()=>{
    document.getElementById('dmHistory').scrollTop=0;
    window.__chatRows.unshift({...window.__chatRows[0],id:crypto.randomUUID(),message_no:23,body:'新收到的私信',assets:[]});
   });
   await page.locator('#dmChatRefresh').click();await page.waitForSelector('#dmNewMessages');
   assert.equal(await page.locator('#dmHistory').evaluate(scroll=>scroll.scrollTop),0);
   await page.locator('#dmNewMessages').click();assert.equal(await page.locator('#dmNewMessages').isVisible(),false);
   await page.locator('#dmBack').click();assert.equal(new URL(page.url()).searchParams.has('thread'),false);assert.equal(await page.locator('#dmChat').isVisible(),false);
   assert.equal(await threadButton.evaluate(button=>document.activeElement===button),true);
   await page.goBack();await page.waitForSelector('#dmHistory .dm-message');
  }
  await page.goto(base+'/profile.html?id='+uid+'&tab=article');await page.waitForSelector('#profileCards .public-content-card');assert.equal(new URL(page.url()).searchParams.get('tab'),'article');await page.locator('#profileFollowers').click();await page.waitForSelector('#profileCards .public-user-card');assert.equal(new URL(page.url()).searchParams.get('tab'),'followers');await page.goBack();await page.waitForSelector('#profileCards .public-content-card');assert.equal(new URL(page.url()).searchParams.get('tab'),'article');assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));assert.deepEqual(errors,[]);await page.close();
 }}finally{await browser.close();await new Promise(r=>server.close(r));}
});
