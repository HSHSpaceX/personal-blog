import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {serve,fixtures,uid,asset,options} from './helpers/release-browser.mjs';

test('Member cards, owner cover, ranking and direct moment editing on mobile',options,async t=>{
 const {server,base}=await serve(),{chromium}=await import(process.env.BROWSER_TEST_MODULE);
 t.after(()=>server.close());
 const browser=await chromium.launch({executablePath:process.env.BROWSER_TEST_EXECUTABLE,headless:true});
 t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:375,height:812}});
 page.setDefaultTimeout(15000);
 async function capture(name){
  if(process.env.GUI_EVIDENCE_DIR)await page.screenshot({path:process.env.GUI_EVIDENCE_DIR+'/'+name+'.png'});
 }
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await fixtures(page);
 await page.route('**/rest/v1/profiles?*',async route=>{
  const query=new URL(route.request().url()).searchParams;
  if(!query.get('select').includes('created_at'))return route.fulfill({json:[]});
  const offset=Number(query.get('offset'));
  const people=Array.from({length:25},(_,n)=>({username:'writer_'+n,display_name:'作者 '+n,
    avatar_url:'assets/icon.jpg',bio:'<img onerror=alert(1)>'.repeat(6),created_at:'2026-12-01T18:00:00.000Z'}));
  await route.fulfill({json:people.slice(offset,offset+Number(query.get('limit')))});
 });
 await page.goto(base+'/about.html');
 await page.locator('a[href="members.html"]').click();
 await page.waitForSelector('.member-card');
 await capture('members');
 assert.equal(await page.locator('.member-card').count(),24);
 assert.match(await page.locator('.member-card time').first().innerText(),/2026年12月2日/);
 assert.equal(await page.locator('.member-bio img').count(),0);
 await page.locator('#memberMore').click();
 await page.waitForSelector('#memberMore',{state:'hidden'});
 assert.equal(await page.locator('.member-card').count(),25);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await page.locator('.member-card').first().click();
 await page.waitForSelector('#profileEdit');
 await page.evaluate(()=>{
  const mock={upload:async(path,file)=>{window.coverUpload=[path,file.type];return {};},remove:async paths=>{window.removals=paths;return {};}};
  window.BlogAuth.client=()=>({storage:{from:()=>mock}});
  const original=window.PublicProfileData.profile;
  window.PublicProfileData.profile=async()=>({...await original(),...window.savedProfile});
  window.BlogData.saveProfile=async p=>{window.savedProfile=p;};
 });
 const bytes=await readFile(new URL('../assets/icon-light.png',import.meta.url));
 await page.route('**/storage/v1/object/public/avatars/**',r=>r.fulfill({body:bytes,contentType:'image/png'}));
 await page.locator('#profileEdit').click();
 await page.locator('#profileBackgroundInput').setInputFiles({name:'cover.png',mimeType:'image/png',buffer:bytes});
 await page.waitForSelector('#profileBackgroundPreview');
 await page.locator('#profileSave').click();
 await page.waitForSelector('#profileBackdrop');
 await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
 await capture('profile-bg');
 const upload=await page.evaluate(()=>window.coverUpload);
 assert.ok(upload[0].startsWith(uid+'/cover-'));
 assert.ok((await page.locator('#profileBackdrop').getAttribute('src')).endsWith(upload[0]));
 await page.locator('#profileEdit').click();
 await page.locator('#profileBackgroundReset').click();
 await page.locator('#profileSave').click();
 await page.waitForSelector('#profileBackdrop',{state:'hidden'});
 assert.deepEqual(await page.evaluate(()=>window.removals),[upload[0]]);

 const posts=Array.from({length:6},(_,i)=>({slug:'post-'+i,title:'标题 '+i,date:'2026-12-0'+(i+1),readingTime:1,
   featured:i===3||i===4,category:'杂谈',cover:'assets/icon.jpg'}));
 await page.route('**/js/posts.js*',route=>route.fulfill({contentType:'text/javascript',body:'window.BLOG_POSTS='+JSON.stringify(posts)}));
 await page.addInitScript(()=>{
  const interval=window.setInterval;
  window.setInterval=(fn,ms,...args)=>{if(ms===5000&&fn.toString().includes('rail.scrollLeft'))window.advanceRail=fn;return interval(fn,ms,...args);};
  let auth;
  Object.defineProperty(window,'BlogAuth',{get:()=>auth,set(v){
   auth=v;v.publicClient=()=>({rpc:async(name,args)=>name==='community_article_stats'?{data:args.p_slugs.map(slug=>({slug,has_points:slug==='post-0',views:5-Number(slug.slice(5))}))}:{data:[]}});
  }});
 });
 await page.goto(base+'/index.html');
 await page.waitForFunction(()=>document.querySelector('.rail-card h3')?.textContent==='标题 0');
 assert.deepEqual(await page.locator('.rail-card h3').allTextContents(),['标题 0','标题 3','标题 4','标题 1']);
 await page.mouse.move(1,1);
 await page.emulateMedia({reducedMotion:'no-preference'});
 await capture('rail');
 await page.evaluate(()=>window.advanceRail());
 await page.waitForFunction(()=>document.getElementById('featuredRail').scrollLeft>10);
 await page.locator('a[href="featured.html?mode=recommended"]').click();
 await page.waitForFunction(()=>document.querySelector('#featuredGrid h3')?.textContent==='标题 0');
 assert.equal(await page.locator('#featuredGrid article').count(),6);

 const revision='00000003-0000-4000-8000-000000000003';
 const moment={id:asset,content_type:'moment',revision_id:revision,slug:'my-status',title:'动态',body:{text:'今日动态',asset_ids:[]},
  author:{username:'test_user',display_name:'测试作者'},assets:[],published_at:'2026-12-15T00:00:00Z'};
 await page.route('**/js/community-published.js*',route=>route.fulfill({contentType:'text/javascript',body:'window.COMMUNITY_PUBLIC='+JSON.stringify({version:1,items:[moment]})}));
 await page.evaluate(({uid,revision,moment})=>{
  sessionStorage.setItem('fixture-items',JSON.stringify({[moment.id]:{...moment,author_id:uid,published_revision_id:revision}}));
  sessionStorage.setItem('fixture-revs',JSON.stringify({[revision]:{id:revision,item_id:moment.id,body:moment.body,status:'approved',title:moment.title}}));
 },{uid,revision,moment});
 await page.goto(base+'/moments.html');
 await page.locator('.moment-card [data-compose-edit]').click();
 await page.waitForFunction(()=>document.getElementById('composeText').value==='今日动态');
 assert.equal(new URL(page.url()).searchParams.get('moment'),'community-'+asset);
 assert.equal(await page.locator('.moment-card').count(),1);
 assert.ok(await page.locator('.moment-comments').isVisible());
 await page.reload();
 await page.waitForSelector('.moment-comments form');
 await capture('moment');
 assert.equal(await page.locator('.moment-card').count(),1);
 assert.deepEqual(errors,[]);
});
