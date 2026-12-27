import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fixtures,options,serve,uid} from './helpers/release-browser.mjs';

const slug='post-austria-history';
const article='/posts/'+slug+'.html';
const parent='10000000-0000-4000-8000-000000000001';
const other='10000000-0000-4000-8000-000000000002';
const reader='10000000-0000-4000-8000-000000000003';
const row=(id,content,fields={})=>({id,content,post_slug:slug,parent_id:null,user_id:reader,
  status:'approved',created_at:'2026-11-30T08:00:00Z',...fields});

async function browse(work,role='user') {
  const {server,base}=await serve();
  const {chromium}=await import(process.env.BROWSER_TEST_MODULE);
  const browser=await chromium.launch({executablePath:process.env.BROWSER_TEST_EXECUTABLE,headless:true});
  try {
    const page=await browser.newPage({viewport:{width:375,height:812}});
    await fixtures(page,role);
    await work(page,base);
  } finally {
    await browser.close();
    server.close();
  }
}

async function mockComments(page,initial) {
  await page.addInitScript(settings=>{
    window.commentFixture={...settings,reads:[],writes:[]};
    if(settings.vditor) Object.defineProperty(window,'__editorEngine',{get:()=> 'vditor',set:()=>{}});
  },initial);
  await page.route('**/js/blog-data.js?*',route=>route.continue());
  await page.route('**/js/auth.js?*',route=>route.fulfill({contentType:'text/javascript',body:`
    (()=>{
      const test=window.commentFixture, user=()=>{
        const id=sessionStorage.getItem('fixture-comment-actor') ?? test.actor;
        return test.failAuth || !id ? null : {id};
      };
      function client(anonymous){return {
        rpc:async name=>({data:name==='like_counts'?[]:0}),
        from(table){
          let first=0,last=Infinity,fields={},body=null;
          return {select(){return this;},eq(key,value){fields[key]=[value];return this;},in(key,values){fields[key]=values;return this;},
            order(){return this;},abortSignal(){return this;},range(start,end){first=start;last=end;return this;},
            insert(value){body=value;return this;},single(){return this;},
            async then(resolve,reject){
              try{
                if(table==='profiles') {
                  resolve(test.failProfiles?{error:{message:'profiles unavailable'}}:{data:[{id:'${reader}',username:'test_reader',display_name:'测试读者'}]});
                } else if(table!=='comments') resolve({data:[]});
                else if(body) {
                  test.writes.push(body);
                  if(test.failSubmission) {resolve({error:{message:'回复提交中断'}});return;}
                  const saved={...body,id:crypto.randomUUID(),created_at:'2026-11-30T09:00:00Z'};
                  test.rows.push(saved); resolve({data:saved});
                } else {
                  test.reads.push({anonymous,first,last,fields});
                  if(test.failComments) {resolve({error:{message:'评论请求中断'}});return;}
                  const visible=test.rows.filter(row=>row.status==='approved'||!anonymous&&row.user_id===user()?.id)
                    .filter(row=>Object.keys(fields).every(key=>fields[key].includes(row[key])));
                  resolve({data:visible.slice(first,last+1)});
                }
              } catch(error) {reject(error);}
            }
          };
        }
      };}
      window.BlogAuth={ready:async()=>{if(test.failAuth)throw Error('验证服务不可用');},configured:()=>true,user,
        isAdmin:()=>false,requireUser(){if(!user())throw Error('请先登录。');return user();},client:()=>client(false),publicClient:()=>client(true)};
    })();
  `}));
}

test('article comments retry a failed read, survive missing snapshot and profiles, and include visible replies whose parent is hidden', options, async () => {
  await browse(async (page,base) => {
    const records=[row(parent,'保留已经公开的评论'),row(other,'原评论不可见的公开回复',{parent_id:'not-visible'}),
      ...Array.from({length:199},(_,index)=>row('public-'+index,`第 ${index+1} 条历史评论`)),
      row('private','私人待审正文',{status:'pending',user_id:uid})];
    await mockComments(page,{actor:uid,rows:records,failAuth:true,failProfiles:true,failComments:true});
    await page.route('**/js/community-published.js?*',route=>route.abort());
    await page.goto(base+article);
    const retry=page.getByRole('button',{name:'重新加载评论'});
    await retry.waitFor();
    assert.notEqual(await page.locator('#postTitle').textContent(),'未找到这篇文章');
    assert.equal(await page.locator('#commentsSection').getAttribute('data-slug'),slug);
    await page.evaluate(()=>{window.commentFixture.failComments=false;});
    await retry.click();
    await page.getByText('第 199 条历史评论',{exact:true}).waitFor();
    assert.equal(await page.locator('#commentList .comment-item').count(),201);
    assert.equal(await page.getByText('原评论不可见的公开回复',{exact:true}).isVisible(),true);
    assert.equal(await page.getByText('私人待审正文',{exact:true}).count(),0);
    assert.equal(await retry.isHidden(),true);
    const requests=await page.evaluate(()=>window.commentFixture.reads.filter(request=>request.fields.post_slug));
    assert.deepEqual(requests.map(request=>request.first),[0,0,200]);
    assert.ok(requests.every(request=>request.anonymous&&request.fields.status.join()==='approved'));
  });
});

test('real comment editor restores the old draft and saves the reply target before an immediate reload', options, async () => {
  await browse(async (page,base) => {
    await mockComments(page,{actor:uid,rows:[row(parent,'要回复的公开评论')],vditor:true});
    const previousKey=`blog-draft:v1:comment:posts-${slug}-html:commentContent:${uid}`;
    const draftKey=`blog-draft:v1:comment:${slug}:${uid}`;
    await page.addInitScript(key=>{
      if(sessionStorage.getItem('comment-fixture-seeded')) return;
      sessionStorage.setItem('comment-fixture-seeded','true');
      localStorage.setItem(key,JSON.stringify({v:1,savedAt:Date.now(),payload:{text:'旧版未发送的评论'}}));
    },previousKey);
    let allowEditor;
    const editorDelay=new Promise(resolve=>{allowEditor=resolve;});
    await page.route('**/vendor/vditor/dist/index.min.js',async route=>{await editorDelay;await route.continue();},{times:1});
    await page.goto(base+article,{waitUntil:'domcontentloaded'});
    const textarea=page.locator('#commentContent');
    const input=page.locator('#commentForm .vditor-ir [contenteditable="true"]');
    try {
      await page.waitForFunction(()=>document.getElementById('commentContent').value==='旧版未发送的评论');
      await page.locator(`[data-reply-id="${parent}"]`).click();
      assert.equal(await textarea.isVisible(),true);
      assert.ok((await textarea.boundingBox()).height >= 180, 'the input remains spacious while Vditor loads');
      await textarea.fill('重新打开前输入的回复');
    } finally { allowEditor(); }
    await input.waitFor();
    assert.ok((await page.locator('#commentForm .vditor-comment').boundingBox()).height >= 240);
    assert.match(await input.innerText(),/重新打开前输入的回复/);
    await input.fill('立即刷新也要保留的回复');
    await page.reload();
    await input.waitFor();
    assert.match(await input.innerText(),/立即刷新也要保留的回复/);
    await page.getByText('回复 @测试读者',{exact:false}).waitFor();
    const submit=page.getByRole('button',{name:'提交评论',exact:true});
    await page.evaluate(()=>{window.commentFixture.failSubmission=true;});
    await submit.click();
    await page.getByText('提交失败：回复提交中断',{exact:true}).waitFor();
    assert.match(await input.innerText(),/立即刷新也要保留的回复/);
    await page.evaluate(()=>{window.commentFixture.failSubmission=false;});
    await submit.click();
    await page.getByText('评论已提交，审核通过后公开可见。',{exact:true}).waitFor();
    const reply=page.locator('#commentList').getByText('立即刷新也要保留的回复',{exact:true});
    await reply.waitFor();
    assert.equal(await reply.locator('xpath=ancestor::div[contains(@class,"comment-replies")]').count(),1);
    const recorded=await page.evaluate(({draftKey,previousKey})=>({
      attempt:window.commentFixture.writes.at(-1),draft:localStorage.getItem(draftKey),old:localStorage.getItem(previousKey)
    }),{draftKey,previousKey});
    assert.equal(recorded.attempt.parent_id,parent);
    assert.equal(recorded.attempt.post_slug,slug);
    assert.equal(recorded.draft,null);
    assert.equal(recorded.old,null);
  });
});

test('a guest can reply with name and email, and the name and email are remembered on the next visit', options, async () => {
  await browse(async (page,base) => {
    await mockComments(page,{actor:'',rows:[row(parent,'登录后可以回复')]});
    let posted=null;
    await page.route('**/api/guest-comment', async route=>{
      posted=JSON.parse(route.request().postData()||'{}');
      await route.fulfill({status:201,contentType:'application/json',body:JSON.stringify({comment:{id:'20000000-0000-4000-8000-000000000001',slug:posted.slug,nick:posted.nick,content:posted.content,status:'pending',guest:true,token:'a'.repeat(64),provider:'email',guest_id:'30000000-0000-4000-8000-000000000001',email_hint:'gu***@example.com'}})});
    });
    await page.goto(base+article);
    await page.locator(`[data-reply-id="${parent}"]`).click();
    await page.locator('#commentContent').fill('访客也能回复了');
    await page.getByRole('button',{name:'提交评论',exact:true}).click();
    await page.getByText('请填写你的名字。',{exact:true}).waitFor();
    assert.equal(await page.locator('#commentNick').isVisible(),true);
    assert.equal(await page.locator('#commentEmail').isVisible(),true);
    assert.equal(await page.locator('.guest-github-btn').isVisible(),true);
    await page.locator('#commentNick').fill('访客甲');
    await page.locator('#commentEmail').fill('guest@example.com');
    await page.getByRole('button',{name:'提交评论',exact:true}).click();
    await page.getByText('评论已提交，审核通过后公开可见。',{exact:true}).waitFor();
    assert.equal(posted.slug,slug);
    assert.equal(posted.parentId,parent);
    assert.equal(posted.nick,'访客甲');
    assert.equal(posted.email,'guest@example.com');
    const remembered=await page.evaluate(()=>({name:localStorage.getItem('blog-guest-name'),email:localStorage.getItem('blog-guest-email'),token:localStorage.getItem('blog-guest-token')}));
    assert.equal(remembered.name,'访客甲');
    assert.equal(remembered.email,'guest@example.com');
    assert.equal(remembered.token,'a'.repeat(64));
    await page.reload();
    await page.waitForFunction(()=>document.getElementById('commentNick').value==='访客甲');
    assert.equal(await page.locator('#commentEmail').inputValue(),'guest@example.com');
  });
});

test('restoring a moderated comment edit survives a same-account Auth refresh', options, async () => {
  await browse(async (page,base) => {
    await page.goto(base+'/account.html#review-center');
    await page.evaluate(id=>{
      const entry={id,kind:'comment_edit',type:'comment',status:'trashed',title:'回收站评论修改',
        author:{username:'test_reader'},body:{text:'待作者重新编辑'},previous_body:{text:'原公开评论'}};
      window.BlogAuth.client=()=>({rpc:async(name,args)=>{
        if(name==='community_capabilities') return new Promise(resolve=>{window.completeRestoreCheck=()=>resolve({data:{version:20261013}});});
        if(name==='community_review_queue') return {data:args.p_status===entry.status?[entry]:[]};
        if(name==='community_restore_comment') {
          window.restoredComment=args;
          entry.status='returned';
        }
        return {data:null};
      }});
    },parent);
    await page.locator('#reviewFilter').selectOption('trashed');
    await page.locator('#reviewRefresh').click();
    await page.getByRole('button',{name:/回收站评论修改/}).click();
    await page.locator('#reviewRestore').click();
    await page.waitForFunction(()=>typeof window.completeRestoreCheck==='function');
    assert.equal(await page.locator('#reviewRestore').isDisabled(),true);
    await page.evaluate(()=>{
      document.dispatchEvent(new Event('blog-auth-change'));
      window.completeRestoreCheck();
    });
    await page.getByText('已恢复编辑权限。作者可以在「我的评论」中修改并重新提交。',{exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(()=>window.restoredComment),{p_kind:'comment_edit',p_id:parent});
    assert.equal(await page.getByRole('button',{name:/回收站评论修改/}).count(),0);
  },'admin');
});

test('editing a different account comment keeps each unsent version with its own comment', options, async () => {
  await browse(async (page,base) => {
    await page.goto(base+'/account.html#my-comments');
    await page.evaluate(({parent,other,slug})=>{
      const comments=[{id:parent,post_slug:slug,content:'第一条原评论',status:'rejected',created_at:'2026-11-30'},
        {id:other,post_slug:slug,content:'第二条原评论',status:'rejected',created_at:'2026-11-30'}];
      window.CommentEditData.mine=async()=>comments;
      return window.AccountComments.refresh();
    },{parent,other,slug});
    const rows=page.locator('#accountCommentsList article'),textarea=page.locator('#accountCommentText');
    await rows.filter({hasText:'第一条原评论'}).getByRole('button',{name:'编辑我的评论'}).click();
    await textarea.fill('第一条未提交的修改');
    await rows.filter({hasText:'第二条原评论'}).getByRole('button',{name:'编辑我的评论'}).click();
    assert.equal(await textarea.inputValue(),'第二条原评论');
    await textarea.fill('第二条未提交的修改');
    await rows.filter({hasText:'第一条原评论'}).getByRole('button',{name:'编辑我的评论'}).click();
    assert.equal(await textarea.inputValue(),'第一条未提交的修改');
    await rows.filter({hasText:'第二条原评论'}).getByRole('button',{name:'编辑我的评论'}).click();
    assert.equal(await textarea.inputValue(),'第二条未提交的修改');
  });
});
