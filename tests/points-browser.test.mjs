import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixtures, options, serve } from './helpers/release-browser.mjs';

const album='10000001-0000-4000-8000-000000000001';
const comment='10000001-0000-4000-8000-000000000002';
const reader='10000001-0000-4000-8000-000000000003';
const pending='10000001-0000-4000-8000-000000000004';
const timestamp='2026-12-03T08:00:00.000Z';
const author={username:'Score_Reader',display_name:'拾光读者',avatar_url:'assets/icon.jpg'};

async function Points_Browser(run) {
  const {server,base}=await serve();
  const {chromium}=await import(process.env.BROWSER_TEST_MODULE);
  const browser=await chromium.launch({executablePath:process.env.BROWSER_TEST_EXECUTABLE,headless:true});
  try{await run(browser,base);}
  finally{await browser.close();server.close();}
}

async function Points_Fixture(page,role) {
  await fixtures(page,role);
  const photo='10000002-0000-4000-8000-000000000001',revision='10000002-0000-4000-8000-000000000002';
  const assetUrl=`https://fixture.supabase.invalid/storage/v1/object/public/published-media/community/${album}/${revision}/${photo}.jpg`;
  const items=[{id:album,revision_id:revision,slug:'points-travel',content_type:'album',title:'冬日漫游',published_at:timestamp,author,
    body:{description:'照片来自山间。',photos:[{asset_id:photo,caption:'冬日山间'}]},assets:[{id:photo,mime_type:'image/jpeg',name:'山间.jpg',url:assetUrl}]}];
  await page.route('**/js/community-published.js*',route=>route.fulfill({contentType:'text/javascript',body:'window.COMMUNITY_PUBLIC='+JSON.stringify({version:1,items})}));
  await page.addInitScript(({author,reader,comment,pending,timestamp})=>{
    const comments=[{id:comment,status:'approved',profileId:reader,slug:'post-austria-history',nick:'拾光读者',time:'2026-12-03',content:'公开留言'},
      {id:pending,status:'pending',profileId:reader,slug:'post-austria-history',nick:'读者',time:'2026-12-03',content:'审核中的留言'}];
    const records=()=>JSON.parse(sessionStorage.getItem('test-points-records')||'[]');
    const page=(kind,id,before)=>({available:true,entries:records().filter(entry=>entry.target_kind===kind&&entry.target_id===id&&(!before||entry.id!==before.id)).slice(0,6)});
    let blog,auth;
    window.pointAttempts=[];
    window.commentPointCalls=[];
    Object.defineProperty(window,'BlogAuth',{get:()=>auth,set(value){
      value.client=()=>({rpc:async name=>({data:(name==='community_public_comments'||name==='community_public_comments_v2')?
        [{id:comment,author_id:reader,username:author.username,display_name:author.display_name,avatar_url:author.avatar_url,content:'图册讨论',created_at:timestamp}]:[]})});
      auth=value;
    }});
    Object.defineProperty(window,'BlogData',{get:()=>blog,set(value){
      value.listComments=async()=>comments;
      value.listLatestComments=async()=>comments.filter(item=>item.status==='approved');
      value.targetPoints=async(kind,id,before)=>page(kind,id,before);
      value.commentPoints=async ids=>{
        window.commentPointCalls.push(ids);
        return Object.fromEntries(ids.map(id=>[id,page('comment',id)]));
      };
      value.pointsRecipients=async()=>[author];
      value.pointsSent=async before=>{
        if(window.holdPointsSent)await new Promise(resolve=>{window.releasePointsSent=resolve;});
        return {entries:records().filter(entry=>!before||entry.id!==before.id),has_more:false};
      };
      value.grantPoints=async(kind,target,amount,reason,id)=>{
        assertAdmin();window.pointAttempts.push({kind,target,amount,reason,id});
        const all=records();
        if(!all.some(entry=>entry.id===id)){
          all.unshift({target_kind:kind,target_id:target,id,amount,reason,created_at:timestamp,recipient:author,
            sender:{username:'test_user',display_name:'站点管理员',avatar_url:'assets/icon.jpg'}});
          sessionStorage.setItem('test-points-records',JSON.stringify(all));
          if(window.dropPointResponse){window.dropPointResponse=false;throw Error('响应中断，可重试。');}
        }
        return {id,points:amount,level:amount>=5?7:4};
      };
      blog=value;
    }});
    function assertAdmin(){if(!window.BlogAuth.isAdmin())throw Error('仅管理员可以发放。');}
  },{author,reader,comment,pending,timestamp});
}

async function Points_Give(page,button,amount,reason) {
  await button.click();
  const dialog=page.locator('#pointsGrantDialog');
  await dialog.getByLabel('分数',{exact:true}).fill(String(amount));
  await dialog.getByLabel('发放理由').fill(reason);
  await dialog.getByRole('button',{name:'确认发放'}).click();
  return dialog;
}

test('Chromium points controls follow admin auth and render escaped article, album, and comment capsules after grant',options,async()=>{
  await Points_Browser(async(browser,base)=>{
    const page=await browser.newPage({viewport:{width:375,height:812}});
    await Points_Fixture(page,'user');
    await page.goto(base+'/posts/post-austria-history.html');
    const article=page.locator('#postActions [data-points-grant="article"]');
    await article.waitFor({state:'attached'});
    assert.equal(await article.isVisible(),false);
    await page.evaluate(()=>{window.__admin=true;document.dispatchEvent(new Event('blog-auth-change'));window.dropPointResponse=true;});

    const reason='<b>拾光文章</b>';
    const dialog=await Points_Give(page,article,3,reason);
    await dialog.getByText('响应中断，可重试。').waitFor();
    await dialog.getByRole('button',{name:'确认发放'}).click();
    await dialog.getByText('已发放 3 拾光分。').waitFor();
    await page.keyboard.press('Escape');
    const capsule=page.locator('#postPoints .points-card');
    await capsule.waitFor();
    assert.equal(await capsule.count(),1);
    assert.equal(await capsule.locator('p').textContent(),reason);
    assert.equal(await capsule.locator('p b').count(),0);
    assert.equal(await capsule.locator('time').getAttribute('datetime'),timestamp);
    assert.equal(await capsule.locator('.points-amount').textContent(),'3 拾光分');
    assert.deepEqual(...await page.evaluate(()=>window.pointAttempts));
    assert.equal(await page.locator('.comment-item').filter({hasText:'审核中的留言'}).locator('[data-points-grant]').count(),0);
    assert.deepEqual(await page.evaluate(()=>[...new Set(window.commentPointCalls.flat())]),[comment]);

    await page.evaluate(()=>{window.__actor=null;document.dispatchEvent(new Event('blog-auth-change'));});
    assert.equal(await article.isVisible(),false);
    assert.equal(await capsule.isVisible(),true);
    await page.goto(base+'/gallery.html?community='+album);
    const albumButton=page.locator('#albumActions [data-points-grant="album"]');
    assert.equal(await albumButton.isVisible(),false);
    await page.evaluate(()=>{window.__admin=true;document.dispatchEvent(new Event('blog-auth-change'));});
    await page.locator('#albumActions .comment-more-btn').click();
    await Points_Give(page,albumButton,2,'冬日图册');
    await dialog.getByText('已发放 2 拾光分。').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('#albumPoints').getByText('冬日图册').waitFor();
    const galleryComment=page.locator('#communityDiscussion .comment-item').filter({hasText:'图册讨论'});
    await galleryComment.locator('.comment-more-btn').click();
    const commentButton=galleryComment.locator('[data-points-grant="comment"]');
    await Points_Give(page,commentButton,1,'图册评论有帮助');
    await dialog.getByText('已发放 1 拾光分。').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('#communityDiscussion [data-points-records="comment"]').getByText('图册评论有帮助').waitFor();
    assert.deepEqual(await page.evaluate(()=>window.pointAttempts.map(item=>[item.kind,item.target,item.amount])),[['album','item:'+album,2],['comment',comment,1]]);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));

    await page.route('**/js/community-published.js*',route=>route.abort());
    await page.goto(base+'/posts/post-austria-history.html');
    await article.waitFor({state:'attached'});
    await page.evaluate(()=>{window.__admin=true;document.dispatchEvent(new Event('blog-auth-change'));});
    await article.waitFor();
    assert.equal(await article.getAttribute('data-points-id'),'post-austria-history');
    await page.locator('#postPoints .points-card').getByText(reason,{exact:true}).waitFor();
  });
});

test('Chromium admin account selects a username and clears outgoing points when the role changes',options,async()=>{
  await Points_Browser(async(browser,base)=>{
    const page=await browser.newPage({viewport:{width:1280,height:810}});
    await Points_Fixture(page,'admin');
    await page.goto(base+'/account.html#points');
    const panel=page.locator('#points');
    await panel.waitFor();
    await panel.getByLabel('查找用户名').fill('Score');
    await panel.getByRole('button',{name:'查找',exact:true}).click();
    await panel.getByLabel('收分用户').selectOption(author.username);
    await panel.getByLabel('分数',{exact:true}).fill('5');
    await panel.getByLabel('发放理由').fill('直接发放的私有原因');
    await panel.getByRole('button',{name:'确认发放'}).click();
    await panel.getByText('已向 @Score_Reader 发放 5 拾光分。').waitFor();
    await panel.locator('#pointsSentList').getByText('直接发放的私有原因').waitFor();
    assert.equal(await panel.locator('#pointsSentList').getByText('通过用户名直接发放').count(),1);
    assert.deepEqual(await page.evaluate(()=>window.pointAttempts.map(entry=>[entry.kind,entry.target,entry.amount])),[['username',author.username,5]]);
    assert.equal(await page.evaluate(()=>Object.keys(sessionStorage).some(key=>key.startsWith('blog-points:'))),false);

    await page.evaluate(()=>{window.holdPointsSent=true;});
    await panel.getByRole('button',{name:'刷新记录'}).click();
    await page.waitForFunction(()=>typeof window.releasePointsSent==='function');
    await page.evaluate(()=>{window.__admin=false;document.dispatchEvent(new Event('blog-auth-change'));window.releasePointsSent();});
    await panel.waitFor({state:'hidden'});
    assert.equal(await panel.locator('#pointsSentList').textContent(),'');
    assert.equal(await page.locator('#accountAdminNav [data-workspace-route="points"]').count(),0);
  });
});
