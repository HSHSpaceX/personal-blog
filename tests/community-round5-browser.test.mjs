import {Fixture_CopySite} from './helpers/site-fixture.mjs';
import {tmpdir} from 'node:os';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import schema from '../js/community-schema.js';
import {reconcile} from '../scripts/sync-community-public.mjs';
import {fixture,ids,attack} from './fixtures/community-publish/source.mjs';
const options={skip:!(process.env.BROWSER_TEST_MODULE&&process.env.BROWSER_TEST_EXECUTABLE)&&'Configure real Chrome mobile tests.'};
async function safeMobile(page,label){const result=await page.evaluate(()=>({width:document.documentElement.scrollWidth,viewport:innerWidth,offenders:[...document.querySelectorAll('body *')].filter(e=>e.getBoundingClientRect().right>innerWidth+1).slice(0,8).map(e=>e.id||e.className)}));assert.ok(result.width<=375,label+JSON.stringify(result));assert.equal(await page.evaluate(()=>window.compromised),undefined);}
test('Round 5 actual Chrome 375px: Community/static/legacy authors, article text/media/social identity, moment anchors, album/lightbox/discussion, search',options,async()=>{
 const directory=await mkdtemp(path.join(tmpdir(),'community-round5-browser-')),f=fixture();
 const completeSummary='摘要第一段较长的内容。'.repeat(24)+'\n\n摘要末段。';
 const article=f.rows.find(row=>row.id===ids.article);
 article.body.summary=completeSummary;
 article.body.document={version:1,blocks:[{type:'paragraph',runs:[{text:article.body.text}]},...Array.from({length:18},(_,i)=>({type:'heading',level:2,runs:[{text:`目录章节 ${i+1}`}]}))]};
 article.body.text=schema.documentText(article.body.document);
 await Fixture_CopySite(new URL('../',import.meta.url),directory);await reconcile({adapter:f.adapter,directory});execFileSync(process.execPath,['scripts/generate-site.mjs'],{cwd:directory,stdio:'pipe'});
 assert.ok((await readFile(directory+'/posts/community-first-article.html','utf8')).includes(`<p id="postSummary">${completeSummary}</p>`));
 const server=createServer(async(req,res)=>{try{const u=new URL(req.url,'http://localhost'),file=path.resolve(directory,'.'+u.pathname);if(path.relative(directory,file).startsWith('..')||path.isAbsolute(path.relative(directory,file)))throw Error('Path');res.setHeader('Content-Type',({'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.jpg':'image/jpeg','.png':'image/png'})[path.extname(file)]||'application/octet-stream');res.end(await readFile(file));}catch{res.writeHead(404);res.end();}});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const imported=await import(process.env.BROWSER_TEST_MODULE),chromium=imported.chromium||imported.default.chromium,base='http://127.0.0.1:'+server.address().port;
 let browser;
 try{browser=await chromium.launch({executablePath:process.env.BROWSER_TEST_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});const page=await browser.newPage({viewport:{width:375,height:812}}),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.addInitScript(()=>{window.__editorEngine='legacy';});
 const scripts={
 'auth.js':`window.BlogAuth={ready:async()=>{},configured:()=>false,user:()=>({id:'${ids.author}'}),isAdmin:()=>false,requireUser(){return this.user();},requireAdmin(){throw Error('Admin required');},signOut:async()=>{},client:()=>({rpc:async()=>({data:[{id:'40000009-0000-4000-8000-000000000009',username:'member_user',display_name:'投稿作者',content:${JSON.stringify(attack+'x'.repeat(600))},created_at:'2026-10-07',author_id:'${ids.author}'}]})})};`,
 'blog-data.js':`window.__social=[];window.BlogData={getProfile:async()=>({username:'member_user',display_name:'投稿作者'}),likes:async(type,ids)=>Object.fromEntries(ids.map(id=>[id,{count:1,liked:false}])),toggleLike:async(type,id)=>{window.__social.push(['like',type,id]);return true;},addComment:async(slug,body,parent)=>window.__social.push(['comment',slug,body,parent]),listComments:async()=>[],listLatestComments:async()=>[],listModeration:async()=>[],notificationCount:async()=>0,dmUnreadCount:async()=>0,messageUnreadCount:async()=>0};`,
 'public-profile-data.js':`window.PublicProfileData={facts:async query=>{window.__factsQuery=query;return {username:'member_user',display_name:'投稿作者',bio:'简介中的 <示例> 文字',points:2,level:5,published_count:8,last_visit_at:window.__updatedVisit||'2026-10-07T03:40:00.000Z'};}};`
 };
 await page.route('**/*',async route=>{const url=new URL(route.request().url()),script=scripts[url.pathname.split('/').at(-1)];if(script){await route.fulfill({contentType:'text/javascript',body:script});return;}if(url.hostname==='fixture.supabase.invalid'){await route.fulfill({contentType:'image/jpeg',body:await readFile(directory+'/assets/avatar-default.jpg')});return;}if(url.hostname!=='127.0.0.1'){await route.abort();return;}await route.continue();});
 for(const route of ['index.html','archive.html?category='+encodeURIComponent('测试分类'),'timeline.html']){await page.goto(base+'/'+route);await page.waitForFunction(()=>document.body.textContent.includes('投稿作者'),null,{timeout:5000}).catch(async e=>{throw Error(route+': '+JSON.stringify(errors)+' '+await page.evaluate(()=>JSON.stringify({items:window.COMMUNITY_PUBLIC&&window.COMMUNITY_PUBLIC.items.length,text:document.body.textContent.slice(-200)})));});await safeMobile(page,route);assert.ok(await page.locator('a[href="posts/community-first-article.html"]').count());}
 await page.goto(base+'/posts/community-first-article.html');await page.waitForFunction(()=>document.getElementById('postContent').textContent.includes('window.compromised'));await safeMobile(page,'article');assert.equal(await page.locator('#postContent script, #postContent [onerror]').count(),0);assert.match(await page.locator('#postAuthor').textContent(),/member_user/);assert.equal(await page.locator('#commentsSection').getAttribute('data-slug'),'community-'+ids.article);await page.locator('#likeBtn').click();assert.deepEqual(await page.evaluate(()=>window.__social[0]),['like','content',ids.article]);
 await page.locator('#postAuthorFacts').waitFor();
 assert.deepEqual(await page.evaluate(()=>window.__factsQuery),{itemId:ids.article});
 assert.equal(await page.locator('#postAuthorBio').textContent(),'简介中的 <示例> 文字');
 assert.equal(await page.locator('#postAuthorBio').locator('*').count(),0);
 assert.equal(await page.locator('#postAuthorLevel [data-level="5"]').count(),1);
 assert.equal(await page.locator('#postAuthorCount').textContent(),'8 项内容');
 assert.equal(await page.locator('#postAuthorActivity time').getAttribute('datetime'),'2026-10-07T03:40:00.000Z');
 await page.evaluate(()=>{
  window.__updatedVisit='2026-12-04T03:00:00.000Z';
  window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
 });
 await page.locator('#postAuthorActivity time[datetime="2026-12-04T03:00:00.000Z"]').waitFor();
 assert.equal(await page.locator('#postAuthorCard + .like-box').count(),1);
 assert.equal(await page.locator('.post-meta .reading-time + .meta-dot + .views-chip + #postAuthor').count(),1);
 assert.equal(await page.locator('#postSummary').textContent(),completeSummary);
 assert.equal(await page.locator('#postTagsCard .tag-chip').textContent(),'测试标签');
 await safeMobile(page,'article author card');
 await page.setViewportSize({width:1280,height:1440});
 await page.waitForFunction(()=>getComputedStyle(document.querySelector('.post-toc-card')).position==='sticky');
 assert.equal(await page.locator('#postTocScrollHint').isVisible(),false);
 assert.ok((await page.locator('.post-aside').boundingBox()).width>264);
 await page.setViewportSize({width:1280,height:430});
 await page.locator('#postTocScrollHint').waitFor();
 const tocRegion=page.locator('#toc');
 const tocCard=page.locator('.post-toc-card');
 await tocCard.evaluate(card=>{
  const gap=parseFloat(getComputedStyle(card.parentElement).rowGap);
  const top=parseFloat(getComputedStyle(card).top);
  const likeBottom=card.previousElementSibling.getBoundingClientRect().bottom;
  window.scrollTo({top:scrollY+likeBottom+gap-top+10,behavior:'instant'});
 });
 const sideLayout=await tocCard.evaluate(card=>{
  const header=document.querySelector('.site-header');
  const rect=card.getBoundingClientRect();
  const rail=card.closest('.post-aside').getBoundingClientRect();
  return {top:rect.top,bottom:rect.bottom,header:header.getBoundingClientRect().bottom,railBottom:rail.bottom,position:getComputedStyle(card).position};
 });
 assert.ok(sideLayout.top>=sideLayout.header && sideLayout.bottom<=430,'The TOC card follows the page below the header: '+JSON.stringify(sideLayout));
 const share=await page.locator('#postShare').boundingBox();
 assert.ok(share.y>=sideLayout.top&&share.y+share.height<=sideLayout.bottom,'Sharing remains visible below a long TOC.');
 assert.equal(await tocRegion.getAttribute('tabindex'),'0');
 assert.equal(await tocRegion.getAttribute('aria-describedby'),'postTocScrollHint');
 assert.ok(await tocRegion.evaluate(toc=>toc.scrollHeight>toc.clientHeight));
 const lastTocLink=page.locator('#toc .toc-link').last();
 await lastTocLink.focus();
 const focusLayout=await lastTocLink.evaluate(link=>{
  const toc=link.closest('#toc');
  return {innerScroll:toc.scrollTop,linkBottom:link.getBoundingClientRect().bottom,navBottom:toc.getBoundingClientRect().bottom};
 });
 assert.ok(focusLayout.innerScroll>0&&focusLayout.linkBottom<=focusLayout.navBottom+1,'Tabbing reveals links inside the scrolling TOC.');
 await lastTocLink.press('Enter');
 await page.waitForFunction(()=>location.hash==='#sec-17'&&document.getElementById('sec-17').getBoundingClientRect().top>=document.querySelector('.site-header').getBoundingClientRect().bottom);
 for(const [width,height] of [[844,390],[667,375]]){
  await page.setViewportSize({width,height});
  await page.locator('#postTocScrollHint').waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Landscape has no horizontal overflow.');
 }
 await page.setViewportSize({width:375,height:812});
 assert.notEqual(await tocCard.evaluate(card=>getComputedStyle(card).position),'sticky');
 await page.locator('#postTocScrollHint').waitFor({state:'hidden'});
 await safeMobile(page,'article sidebar on mobile');
 await page.locator('#commentContent').fill('new approved-target comment');await page.locator('#commentForm button[type=submit]').click();await page.waitForFunction(()=>window.__social.some(c=>c[0]==='comment'));assert.equal((await page.evaluate(()=>window.__social.find(c=>c[0]==='comment')))[1],'community-'+ids.article);
 await page.goto(base+'/moments.html');
 await page.waitForSelector('#community-'+ids.moment);
 assert.match(await page.locator('.moment-name').last().textContent(),/hshspacex/);
 await page.locator('#community-'+ids.moment+' .moment-text').click();
 assert.equal(new URL(page.url()).searchParams.get('moment'),'community-'+ids.moment);
 assert.equal(await page.locator('.moment-card').count(),1);
 await page.waitForSelector('#comments-'+ids.moment+' textarea');
 await page.goBack();
 assert.ok(await page.locator('.moment-card').count()>1);
 await page.goto(base+'/moments.html#community-'+ids.moment);await page.waitForSelector('#community-'+ids.moment);await safeMobile(page,'moment');assert.match(await page.locator('#community-'+ids.moment+' .moment-name').textContent(),/member_user/);assert.equal(await page.locator('.moment-card').count(),1);await page.locator('#community-'+ids.moment+' [data-like]').click();assert.equal((await page.evaluate(()=>window.__social[0]))[1],'content');await page.locator('#community-'+ids.moment+' [data-comments]').click();await page.waitForSelector('#comments-'+ids.moment+' textarea');await safeMobile(page,'moment comments');
 await page.goto(base+'/gallery.html');await page.waitForSelector('.album-card');await safeMobile(page,'album cards');assert.match(await page.locator('.album-card').textContent(),/member_user/);assert.equal(await page.locator('.album-cover-link').getAttribute('href'),'gallery.html?community='+ids.album);await page.locator('.album-cover-link').click();await page.waitForSelector('#communityDiscussion .comment-item');await safeMobile(page,'album discussion');await page.locator('[data-photo-index="0"]').click();await page.waitForFunction(()=>!document.getElementById('lightbox').hidden);await safeMobile(page,'lightbox');assert.ok((await page.locator('#lightboxCaption').textContent()).includes('<script>'));await page.keyboard.press('Escape');
 await page.goto(base+'/search.html?q='+encodeURIComponent('测试分类'));await page.waitForSelector('a[href="posts/community-first-article.html"]');await safeMobile(page,'search');assert.ok((await page.locator('body').textContent()).includes('社区文章'));assert.deepEqual(errors,[]);await page.close();
 }finally{if(browser)await browser.close();await new Promise(r=>server.close(r));await rm(directory,{recursive:true,force:true});}
});
