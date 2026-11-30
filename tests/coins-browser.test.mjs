import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fixtures,options,serve} from './helpers/release-browser.mjs';

async function browse(work) {
  const {server,base}=await serve();
  const {chromium}=await import(process.env.BROWSER_TEST_MODULE);
  const browser=await chromium.launch({executablePath:process.env.BROWSER_TEST_EXECUTABLE,headless:true});
  try { await work(browser,base); }
  finally { await browser.close(); server.close(); }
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
                sender:{username:'test_user',display_name:'读者甲'}});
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
    assert.match(await capsule.textContent(),/5 枚拾光币.*读者甲/);
    assert.equal(await capsule.locator('time').getAttribute('datetime'),'2026-11-29T16:20:00.000Z');
    assert.equal(await capsule.locator('p').textContent(),reason);
    assert.equal(await capsule.locator('img,script').count(),0);
    assert.equal(await capsule.getByRole('link',{name:'读者甲'}).getAttribute('href'),'profile.html?username=test_user');
    const attempts=await page.evaluate(()=>window.coinAttempts);
    assert.equal(attempts.length,2);
    assert.deepEqual(attempts[0],attempts[1]);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.locator('.comment-list .action-icon').first().waitFor();
    assert.match(await page.locator('.comment-list .action-icon').first().evaluate(node=>getComputedStyle(node).filter),/invert/);
  });
});

test('account shows the coin balance and the real article editor follows the site theme', options, async () => {
  await browse(async (browser,base) => {
    const page=await browser.newPage({viewport:{width:1280,height:800}});
    await fixtures(page);
    await page.addInitScript(() => {
      Object.defineProperty(window,'__editorEngine',{get:()=> 'vditor',set:()=>{}});
      localStorage.setItem('blog-theme','dark');
      let blog;
      Object.defineProperty(window,'BlogData',{
        get:()=>blog,
        set(data){data.coinBalance=async()=>30;blog=data;}
      });
    });
    await page.goto(base+'/account.html#overview');
    await page.waitForFunction(()=>document.getElementById('accountCoinBalance').textContent==='30');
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
