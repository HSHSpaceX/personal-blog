import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,readFile} from 'node:fs/promises';
import path from 'node:path';
import {fixtures,options,serve} from './helpers/release-browser.mjs';

async function browse(work) {
  const {server,base}=await serve();
  const {chromium}=await import(process.env.BROWSER_TEST_MODULE);
  const browser=await chromium.launch({executablePath:process.env.BROWSER_TEST_EXECUTABLE,headless:true});
  try { await work(browser,base); }
  finally { await browser.close(); server.close(); }
}

async function screenshot(page,name) {
  const directory=process.env.GUI_EVIDENCE_DIR;
  if(!directory)return;
  await mkdir(directory,{recursive:true});
  await page.screenshot({path:path.join(directory,name+'.png')});
}

test('article share and virtual encouragement render a safe, dated capsule after a response-lost retry', options, async () => {
  await browse(async (browser,base) => {
    const page=await browser.newPage({viewport:{width:375,height:812}});
    await fixtures(page);
    await page.route('**/js/community-published.js*',route=>{
      const published_at='2026-11-29T16:00:00Z';
      const snapshot={version:1,items:[{id:'10000001-0000-4000-8000-000000000001',
        slug:'post-austria-history',content_type:'article',title:'没有目录的短文章',published_at,
        body:{text:'只有一段正文，仍然可以分享和鼓励。'},assets:[],
        author:{username:'test_user',display_name:'测试作者'},legacy:{target_id:'post-austria-history',published_at}}]};
      return route.fulfill({contentType:'text/javascript',body:'window.COMMUNITY_PUBLIC='+JSON.stringify(snapshot)});
    });
    await page.addInitScript(() => {
      Object.defineProperty(navigator,'share',{value:undefined});
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async url=>{window.copiedArticle=url;}}});
      localStorage.setItem('blog-theme','dark');
      let blog;
      const entries=[];
      window.coinAttempts=[];
      Object.defineProperty(window,'BlogData',{
        get:()=>blog,
        set(data){
          data.listComments=async()=>[{id:'00000001-0000-4000-8000-000000000001',nick:'读者',time:'2026-11-30',content:'自己的评论',status:'approved',own:true}];
          data.coinBalance=async()=>12;
          data.articleEncouragements=async()=>({available:true,own_article:false,entries});
          data.sendEncouragement=async(slug,amount,reason,id)=>{
            window.coinAttempts.push({slug,amount,reason,id});
            if(entries.length===0){
              entries.unshift({id,amount,reason,created_at:'2026-11-29T16:20:00.000Z',
                sender:{username:'test_user',display_name:'读者甲',avatar_url:'/assets/icon.jpg'}});
              throw Error('响应中断，可重试。');
            }
            return {id,balance:12-amount};
          };
          blog=data;
        }
      });
    });
    await page.goto(base+'/posts/post-austria-history.html');
    await page.locator('#postShare').click();
    assert.match(await page.evaluate(()=>window.copiedArticle),/\/posts\/post-austria-history$/);
    assert.equal(await page.locator('#postActions').evaluate(actions=>actions.previousElementSibling.id),'toc');
    assert.equal(await page.locator('#toc').isHidden(),true);
    const icon=await page.locator('#postEncourage .coin-icon').evaluate(node=>({
      mask:getComputedStyle(node,'::after').maskImage,radius:getComputedStyle(node).borderRadius,width:node.clientWidth
    }));
    assert.match(icon.mask,/icon-dark\.png/);
    assert.equal(icon.radius,'50%');
    assert.ok(icon.width>10);
    await page.locator('#postEncourage').click();
    await page.waitForFunction(()=>document.getElementById('postCoinBalance').textContent==='12');
    await page.locator('#postCoinAmount').fill('5');
    const reason='<img src=x onerror=alert(1)>';
    await page.locator('#postCoinReason').fill(reason);
    await page.getByRole('button',{name:'送出鼓励'}).click();
    await page.getByText('响应中断，可重试。',{exact:true}).waitFor();
    await page.getByRole('button',{name:'送出鼓励'}).click();
    const capsule=page.locator('.encouragement-card');
    await capsule.waitFor();
    assert.equal(await capsule.count(),1);
    assert.equal(await capsule.locator('.encouragement-amount').textContent(),'5 枚拾光币');
    assert.match(await capsule.locator('.encouragement-sender').textContent(),/读者甲/);
    assert.equal(await capsule.locator('time').getAttribute('datetime'),'2026-11-29T16:20:00.000Z');
    assert.equal(await capsule.locator('p').textContent(),reason);
    assert.equal(await capsule.locator('p img,p script').count(),0);
    assert.match(await capsule.locator('.encouragement-avatar').getAttribute('src'),/\/assets\/icon\.jpg$/);
    assert.equal(await capsule.getByRole('link',{name:'读者甲'}).getAttribute('href'),'profile.html?username=test_user');
    const attempts=await page.evaluate(()=>window.coinAttempts);
    assert.equal(attempts.length,2);
    assert.deepEqual(attempts[0],attempts[1]);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await capsule.scrollIntoViewIfNeeded();
    await screenshot(page,'article-encouragement-dark');
    await page.locator('.comment-list .comment-more-btn').first().waitFor();
    await page.locator('.comment-list .comment-more-btn').first().click();
    await page.locator('.comment-list .comment-more-item').filter({hasText:'修改'}).first().waitFor();
  });
});

test('compact album, moment and comment buttons share the article icons and use the correct targets',options,async()=>{
  await browse(async (browser,base)=>{
    const page=await browser.newPage({viewport:{width:375,height:812}});
    await fixtures(page);
    const album='10000001-0000-4000-8000-000000000001',moment='10000001-0000-4000-8000-000000000002';
    const comment='10000001-0000-4000-8000-000000000003',reader='10000001-0000-4000-8000-000000000004';
    const revision='10000002-0000-4000-8000-000000000001',photo='10000002-0000-4000-8000-000000000002';
    const published_at='2026-11-29T08:00:00Z';
    const updated_at='2026-12-02T16:05:00Z';
    const author={username:'travel_reader',display_name:'旅行读者',avatar_url:'/assets/icon.jpg'};
    const assetUrl=`https://fixture.supabase.invalid/storage/v1/object/public/published-media/community/${album}/${revision}/${photo}.jpg`;
    const items=[
      {id:album,revision_id:revision,slug:'travel',content_type:'album',title:'山路与冬日光线',published_at,updated_at,author,
        body:{description:'出发那天，山间的光刚好穿过云层。',photos:[{asset_id:photo,caption:'山间的漫游'}]},
        assets:[{id:photo,mime_type:'image/jpeg',name:'旅行照片',url:assetUrl}]},
      {id:moment,revision_id:revision,slug:'update',content_type:'moment',title:'最新动态',published_at,author,
        body:{text:'今天适合看看照片。'},assets:[]}
    ];
    await page.route('**/js/community-published.js*',route=>route.fulfill({contentType:'text/javascript',body:'window.COMMUNITY_PUBLIC='+JSON.stringify({version:1,items})}));
    await page.route('**/js/albums.js*',route=>route.fulfill({contentType:'text/javascript',body:'window.SITE_ALBUMS=[{id:"static",title:"静态图册",created:"2026-12-02",visibility:"public",photos:[]}]'}));
    await page.route('https://fixture.supabase.invalid/**',async route=>route.fulfill({contentType:'image/jpeg',body:await readFile(new URL('../assets/covers/cover-travel.jpg',import.meta.url))}));
    await page.addInitScript(({comment,reader})=>{
      Object.defineProperty(navigator,'share',{value:undefined});
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async url=>{window.copiedLink=url;}}});
      const entries=()=>JSON.parse(sessionStorage.getItem('fixture-encouragements')||'[]');
      const avatar='/assets/icon.jpg';
      const comments=[{id:comment,status:'approved',profileId:reader,nick:'旅行读者',time:'2026-11-30',content:'公开留言'},
        {id:reader,status:'pending',profileId:reader,nick:'读者',time:'2026-11-30',content:'待审留言'}];
      let blog,auth;
      Object.defineProperty(window,'BlogAuth',{get:()=>auth,set(value){
        value.client=()=>({rpc:async name=>({data:(name==='community_public_comments'||name==='community_public_comments_v2')?[{
          id:comment,author_id:reader,username:'travel_reader',display_name:'旅行读者',avatar_url:avatar,
          content:'图册讨论',created_at:'2026-11-29T08:00:00Z'
        }]:[]})});
        auth=value;
      }});
      Object.defineProperty(window,'BlogData',{get:()=>blog,set(value){
        value.listComments=async()=>comments;
        value.articleEncouragements=async()=>({available:true,entries:[]});
        value.coinBalance=async()=>30-entries().reduce((sum,entry)=>sum+entry.amount,0);
        value.targetEncouragements=async(kind,id)=>({available:true,own_target:false,entries:entries().filter(entry=>entry.kind===kind&&entry.target===id)});
        value.sendTargetEncouragement=async(kind,target,amount,reason,id)=>{
          sessionStorage.setItem('fixture-encouragements',JSON.stringify([...entries(),{kind,target,id,amount,reason,
            created_at:'2026-11-30T07:20:00.000Z',sender:{username:'test_user',display_name:'支持者',avatar_url:avatar}}]));
          return {id,balance:await value.coinBalance()};
        };
        blog=value;
      }});
    },{comment,reader});
    const shareMask=locator=>locator.evaluate(node=>getComputedStyle(node).maskImage);
    const noOverflow=()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth);
    await page.goto(base+'/posts/post-austria-history.html');
    const articleShare=page.locator('#postShare');await articleShare.waitFor();
    const mask=await shareMask(articleShare.locator('.share-icon'));
    assert.match(mask,/data:image\/svg\+xml/);
    assert.equal(await articleShare.evaluate(node=>getComputedStyle(node).borderRadius),'999px');
    assert.match(await articleShare.evaluate(node=>getComputedStyle(node).backdropFilter),/blur/);
    assert.equal(await page.locator('.comment-item').filter({hasText:'待审留言'}).locator('[data-encourage-kind]').count(),0);

    async function give(button,kind,id,reason) {
      await button.waitFor();
      if (await button.evaluate(node=>node.classList.contains('comment-more-item'))) {
        assert.equal((await button.innerText()).trim(),'鼓励');
      } else {
        assert.equal((await button.innerText()).trim(),'');
        const box=await button.boundingBox();assert.ok(box.width<=38&&box.height<=38);
        const stamp=await button.locator('.coin-icon').boundingBox();assert.ok(stamp.width>12&&stamp.height>12);
      }
      await button.click();
      const modal=page.locator('#postEncourageDialog');
      assert.equal(await modal.isVisible(),true);
      await modal.getByLabel('鼓励金额').fill('3');
      await modal.getByLabel('鼓励理由').fill(reason);
      await modal.getByRole('button',{name:'送出鼓励'}).click();
      const entry=modal.locator('.encouragement-card').filter({hasText:reason});
      await entry.waitFor();
      assert.equal(await entry.locator('p').textContent(),reason);
      assert.match(await entry.locator('.encouragement-avatar').getAttribute('src'),/\/assets\/icon\.jpg$/);
      const tx=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-encouragements')).at(-1));
      assert.deepEqual([tx.kind,tx.target,tx.amount],[kind,id,3]);
      assert.equal(await noOverflow(),true);
      await page.keyboard.press('Escape');
      assert.equal(await modal.isHidden(),true);
    }

    await page.goto(base+'/gallery.html');
    const albumCard=page.locator('.album-card').first();
    await albumCard.getByRole('heading',{name:'山路与冬日光线'}).waitFor();
    assert.equal(await albumCard.locator('time').textContent(),'更新于 2026-12-03');
    assert.equal(await page.locator('.album-card').last().locator('time').textContent(),'发布于 2026-12-02');
    assert.equal(await albumCard.locator('[data-encourage-kind], [data-points-kind], .points-icon, .coin-icon').count(),0);
    assert.match(page.url(),/gallery\.html$/);
    await albumCard.locator('.album-cover-link').click();
    await page.getByRole('heading',{level:2,name:'山路与冬日光线'}).waitFor();
    assert.equal(await page.locator('#albumMeta time').getAttribute('datetime'),updated_at);
    assert.equal(await page.locator('#albumMeta time').textContent(),'更新于 2026-12-03');
    assert.equal(await page.locator('.gallery-index-head').isHidden(),true);
    assert.equal(await shareMask(page.locator('#albumActions .share-icon')),mask);
    await page.getByRole('button',{name:'分享这本图册'}).click();
    assert.match(await page.evaluate(()=>window.copiedLink),/gallery\.html\?community=/);
    await page.locator('#albumActions .comment-more-btn').click();
    await give(page.locator('#albumActions [data-encourage-kind="album"]'),'album','item:'+album,'照片的光线很舒服');
    await page.locator('#albumActions .comment-more-btn').click();
    await page.locator('#albumActions [data-encourage-kind]').click();
    await page.locator('#coinDialogList').getByText('照片的光线很舒服').waitFor();
    await page.keyboard.press('Escape');
    const galleryComment=page.locator('#communityDiscussion .comment-item').filter({hasText:'图册讨论'});
    await galleryComment.locator('.comment-more-btn').click();
    await give(galleryComment.locator('[data-encourage-kind="comment"]'),'comment',comment,'图册留言也能收到鼓励');
    await page.setViewportSize({width:1120,height:810});
    await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
    await screenshot(page,'gallery-album-light');
    await page.setViewportSize({width:375,height:812});
    await page.locator('#themeToggle').click();
    await page.locator('#albumActions .comment-more-btn').click();
    await page.locator('#albumActions [data-encourage-kind]').click();
    await page.locator('#coinDialogList .encouragement-card').waitFor();
    await screenshot(page,'gallery-encouragement-dark');

    await page.goto(base+'/moments.html#community-'+moment);
    const card=page.locator('#community-'+moment);await card.waitFor();
    assert.equal(await shareMask(card.locator('.share-icon')),mask);
    await card.locator('.moment-actions .comment-more-btn').click();
    await give(card.locator('[data-encourage-kind="moment"]'),'moment','item:'+moment,'动态也收到鼓励');
    await card.getByRole('button',{name:'评论这条动态'}).click();
    const momentComment=card.locator('.moment-comment-item').filter({hasText:'公开留言'});
    await momentComment.locator('.comment-more-btn').waitFor();
    await momentComment.locator('.comment-more-btn').click();
    assert.equal(await momentComment.locator('[data-encourage-kind="comment"]').count(),1);
    assert.equal(await noOverflow(),true);
    await page.goto(base+'/about.html');
    await page.evaluate(()=>{window.__actor=null;document.dispatchEvent(new Event('blog-auth-change'));});
    const aboutComment=page.locator('#commentList .comment-item').filter({hasText:'公开留言'});
    await aboutComment.locator('.comment-more-btn').click();
    await aboutComment.locator('[data-encourage-kind="comment"]').click();
    await page.getByRole('link',{name:'登录后鼓励'}).waitFor();
    assert.equal(await page.locator('#postEncourageForm').isHidden(),true);
    assert.equal(await page.locator('#coinDialogList .encouragement-card').count(),1);
  });
});

test('wallet lives in its own account route with private, filterable history and the editor still follows the site theme', options, async () => {
  await browse(async (browser,base) => {
    const page=await browser.newPage({viewport:{width:1280,height:800}});
    await fixtures(page);
    await page.addInitScript(() => {
      Object.defineProperty(window,'__editorEngine',{get:()=> 'vditor',set:()=>{}});
      localStorage.setItem('blog-theme','dark');
      let blog;
      const time='2026-12-01T08:00:00Z';
      const other='00000002-0000-4000-8000-000000000002';
      const featured={id:'featured',direction:'income',kind:'featured',content_kind:'article',content_title:'精选记录',amount:20,created_at:time};
      const sent={id:'sent',direction:'expense',kind:'encouragement',content_kind:'album',content_title:'图册记录',counterparty:'旅行读者',reason:'<img src=x onerror=alert(1)>',amount:5,created_at:time};
      const level={id:'level',direction:'income',kind:'level',level:2,amount:20,created_at:time};
      window.coinCalls=[];
      Object.defineProperty(window,'BlogData',{
        get:()=>blog,
        set(data){
          data.coinStatement=async(direction,before)=>{
            const actor=window.BlogAuth.user().id;
            window.coinCalls.push([direction,before?.id]);
            if(actor===other)return {balance:10,income:10,expense:0,entries:[{...level,level:1,amount:10}],has_more:false};
            if(window.holdWallet)await new Promise(resolve=>{window.releaseWallet=resolve;});
            const entries=direction==='income'?[featured,level]:direction==='expense'?[sent]:before?[level]:[featured,sent];
            return {balance:35,income:40,expense:5,entries,has_more:direction==='all'&&!before};
          };
          blog=data;
        }
      });
    });
    await page.goto(base+'/account.html#overview');
    await page.locator('#overview').waitFor();
    assert.equal(await page.locator('#overview #accountCoinBalance').count(),0);
    assert.deepEqual(await page.evaluate(()=>window.coinCalls),[]);
    await page.locator('#directoryToggle').click();
    await page.getByRole('link',{name:'拾光币',exact:true}).click();
    await page.waitForURL('**/account.html#coins');
    await page.waitForFunction(()=>document.getElementById('accountCoinBalance').textContent==='35');
    const wallet=page.locator('#coins');
    assert.equal(await wallet.locator('#accountCoinIncome').textContent(),'40');
    assert.equal(await wallet.locator('#accountCoinExpense').textContent(),'5');
    assert.match(await wallet.getByRole('link',{name:'发放手册'}).getAttribute('href'),/SHIGUANG_COIN_ISSUANCE\.md$/);
    await wallet.getByRole('button',{name:'加载更多'}).click();
    await wallet.getByText('V2 等级奖励',{exact:true}).waitFor();
    assert.equal(await wallet.locator('#accountCoinList li').count(),3);
    assert.deepEqual((await page.evaluate(()=>window.coinCalls)).at(-1),['all','sent']);
    await wallet.getByRole('button',{name:'收入',exact:true}).click();
    await wallet.getByText('精选奖励',{exact:true}).waitFor();
    assert.equal(await wallet.getByText('送出鼓励',{exact:true}).count(),0);
    await wallet.getByRole('button',{name:'支出',exact:true}).click();
    await wallet.getByText('送出鼓励',{exact:true}).waitFor();
    assert.equal(await wallet.locator('#accountCoinList img').count(),0);
    assert.match(await wallet.locator('#accountCoinList').textContent(),/onerror=alert/);
    await page.setViewportSize({width:375,height:810});
    if(await page.locator('#directoryBackdrop').isVisible())await page.keyboard.press('Escape');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));

    await page.evaluate(()=>{window.holdWallet=true;});
    await wallet.getByRole('button',{name:'刷新',exact:true}).click();
    await page.waitForFunction(()=>typeof window.releaseWallet==='function');
    await page.evaluate(()=>{window.__actor={id:'00000002-0000-4000-8000-000000000002'};document.dispatchEvent(new Event('blog-auth-change'));});
    await page.waitForFunction(()=>document.getElementById('accountCoinBalance').textContent==='10');
    await page.evaluate(()=>window.releaseWallet());
    await wallet.getByText('V1 等级奖励',{exact:true}).waitFor();
    assert.equal(await wallet.getByText('送出鼓励',{exact:true}).count(),0);
    assert.equal(await wallet.locator('#accountCoinBalance').textContent(),'10');
    await page.setViewportSize({width:1280,height:800});
    await page.evaluate(()=>window.AccountRoute.navigate('articles'));
    await page.getByRole('button',{name:'新建文章',exact:true}).click();
    const editor=page.locator('.vditor-mount.vditor');
    await editor.waitFor();
    await page.waitForFunction(()=>document.querySelector('.vditor-mount')?.classList.contains('vditor--dark'));
    const ink=await editor.evaluate(node=>getComputedStyle(node).getPropertyValue('--toolbar-icon-color').trim());
    assert.equal(ink,'#d2d6dc');
    await page.locator('#themeToggle').click();
    await page.waitForFunction(()=>!document.querySelector('.vditor-mount')?.classList.contains('vditor--dark'));
    await page.locator('#themeToggle').click();
    await page.waitForFunction(()=>document.querySelector('.vditor-mount')?.classList.contains('vditor--dark'));
  });
});
