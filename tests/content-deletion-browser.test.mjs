import {test} from 'node:test';
import assert from 'node:assert/strict';
import {serve, fixtures, options} from './helpers/release-browser.mjs';

async function withBrowser(work) {
  const {server,base} = await serve();
  const {chromium} = await import(process.env.BROWSER_TEST_MODULE);
  const browser = await chromium.launch({executablePath:process.env.BROWSER_TEST_EXECUTABLE,headless:true});
  try {
    await work(browser,base);
  } finally {
    await browser.close();
    server.close();
  }
}

test('Chromium account center confirms draft removal and submits article and album deletion requests', options, async () => {
  await withBrowser(async (browser,base) => {
    const page = await browser.newPage({viewport:{width:375,height:812}});
    await fixtures(page);
    await page.addInitScript(() => {
      let data;
      const calls = window.deletionCalls = [];
      Object.defineProperty(window,'CommunityData',{
        get:() => data,
        set(value) {
          const author_id = window.BlogAuth.user().id;
          const rows = [
            {id:'draft',author_id,content_type:'article',content_revisions:[{id:'draft-revision',title:'待删除草稿',status:'draft'}]},
            {id:'article',author_id,content_type:'article',published_revision_id:'article-revision',content_revisions:[{id:'article-revision',title:'已发布文章',status:'approved'}]},
            {id:'album',author_id,content_type:'album',published_revision_id:'album-revision',content_revisions:[{id:'album-revision',title:'已发布图册',status:'approved'}]}
          ];
          value.listItems = async () => structuredClone(rows.filter(row => !row.deleted_at));
          value.deleteDraft = async (id, revision) => {
            calls.push([id,revision]);
            rows.find(row => row.id===id).deleted_at = new Date().toISOString();
          };
          value.requestDeletion = async (id, reason) => {
            calls.push([id,reason]);
            rows.find(row => row.id===id).content_deletion_requests = [{status:'pending'}];
          };
          data=value;
        }
      });
    });
    await page.goto(base+'/account.html#articles');
    const remove = page.getByRole('button',{name:'删除草稿',exact:true});
    page.once('dialog', dialog => dialog.dismiss());
    await remove.click();
    assert.deepEqual(await page.evaluate(() => window.deletionCalls), []);
    page.once('dialog', dialog => dialog.accept());
    await remove.click();
    await page.getByText('草稿已删除。',{exact:true}).waitFor();
    assert.equal(await page.getByText('待删除草稿',{exact:true}).count(), 0);
    page.once('dialog', dialog => dialog.accept('文章下架'));
    await page.getByRole('button',{name:'申请删除',exact:true}).click();
    await page.getByText('删除申请待审核',{exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:'申请删除',exact:true}).count(), 0);
    await page.evaluate(() => window.AccountRoute.navigate('albums'));
    page.once('dialog', dialog => dialog.accept('图册下架'));
    await page.getByRole('button',{name:'申请删除',exact:true}).click();
    await page.getByText('删除申请待审核',{exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(() => window.deletionCalls),
      [['draft','draft-revision'],['article','文章下架'],['album','图册下架']]);
  });
});

test('Chromium review center explicitly approves or rejects deletion requests', options, async () => {
  await withBrowser(async (browser,base) => {
    const page = await browser.newPage({viewport:{width:1280,height:800}});
    await fixtures(page,'admin');
    await page.addInitScript(() => {
      const reviewRows = ['article','album'].map(type => ({
        id:type,title:type==='article'?'待删除的文章':'待删除的图册',kind:'deletion',type,status:'pending',
        body:{reason:'测试申请'},previous_body:{text:'原公开内容'},author:{display_name:'作者'}
      }));
      let auth, data;
      window.reviewCalls = [];
      Object.defineProperty(window,'BlogAuth',{
        get:() => auth,
        set(value) {
          value.client = () => ({rpc:async name => ({data:name==='community_review_queue' ? reviewRows.filter(row => row.status==='pending') : 0})});
          auth=value;
        }
      });
      Object.defineProperty(window,'CommunityData',{
        get:() => data,
        set(value) {
          value.reviewDeletion = async (id, decision, reason) => {
            window.reviewCalls.push([id,decision,reason]);
            reviewRows.find(row => row.id===id).status=decision;
          };
          data=value;
        }
      });
    });
    await page.goto(base+'/account.html#review-center');
    await page.getByRole('button',{name:/待删除的文章.*删除申请/}).click();
    assert.equal(await page.locator('#reviewBody').textContent(), '测试申请');
    await page.getByText('查看申请删除的公开版本',{exact:true}).click();
    assert.equal(await page.locator('#reviewPreviousBody').textContent(), '原公开内容');
    await page.getByRole('button',{name:'拒绝删除',exact:true}).click();
    assert.equal(await page.locator('#reviewReason').evaluate(field => field===document.activeElement), true);
    await page.locator('#reviewReason').fill('拒绝原因');
    await page.getByRole('button',{name:'拒绝删除',exact:true}).click();
    await page.getByText('已拒绝删除申请。',{exact:true}).waitFor();
    await page.getByRole('button',{name:/待删除的图册.*删除申请/}).click();
    page.once('dialog', dialog => dialog.accept());
    await page.getByRole('button',{name:'批准删除',exact:true}).click();
    await page.getByText('删除申请已通过，等待站点同步部署。',{exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(() => window.reviewCalls),
      [['article','rejected','拒绝原因'],['album','approved',null]]);
  });
});

test('Chromium saves and restores AI disclosure and positions it below the article on mobile and desktop', options, async () => {
  await withBrowser(async (browser,base) => {
    const page = await browser.newPage({viewport:{width:375,height:812}});
    await fixtures(page);
    await page.goto(base+'/account.html#articles');
    await page.getByRole('button',{name:'新建文章',exact:true}).click();
    await page.locator('#communityTitle').fill('文章勾选项测试');
    await page.locator('#communityRichEditor').fill('正文与标记保存在同一个版本。');
    await page.locator('#communitySave').click();
    await page.waitForFunction(() => document.getElementById('communityEditor').dataset.dirty==='false');
    await page.locator('#communitySettingsToggle').click();
    const field = page.getByRole('checkbox',{name:'包含AI生成内容',exact:true});
    assert.equal(await field.isChecked(),false);
    assert.equal(await page.locator('#communityOrigin').inputValue(),'original');
    assert.equal(await page.locator('#communitySourceUrl').isVisible(),false);
    await page.locator('#communityOrigin').selectOption('repost');
    await page.locator('#communitySourceUrl').fill('https://example.org/story?a=1&b=2');
    await field.check();
    assert.equal(await page.locator('#communityEditor').getAttribute('data-dirty'),'true');
    await page.locator('#communitySave').click();
    await page.waitForFunction(() => window.__saves.at(-1)?.contains_ai_generated_content===true);
    const revision = new URL(page.url()).searchParams.get('revision');
    await page.goto(base+'/account.html?revision='+revision+'&edit='+revision+'#articles');
    await page.locator('#communitySettingsToggle').click();
    assert.equal(await field.isChecked(),true);
    assert.equal(await page.locator('#communityOrigin').inputValue(),'repost');
    assert.equal(await page.locator('#communitySourceUrl').inputValue(),'https://example.org/story?a=1&b=2');
    await page.locator('#communityOrigin').selectOption('original');
    await field.uncheck();
    await page.locator('#communitySave').click();
    await page.waitForFunction(() => window.__saves.length===1&&!window.__saves[0].contains_ai_generated_content);

    assert.equal(await page.evaluate(()=>window.__saves.at(-1).origin_type),'original');
    assert.equal(await page.evaluate(()=>'source_url' in window.__saves.at(-1)),false);
    const slug='post-austria-history';
    const snapshot = {version:1,items:[{
      id:'10000001-0000-4000-8000-000000000001',slug,content_type:'article',title:'公开文章标记测试',
      body:{text:'已审核正文',contains_ai_generated_content:true,origin_type:'repost',source_url:'https://example.org/story?a=1&b=2'},assets:[],
      author:{username:'test_user',display_name:'测试作者'},legacy:{target_id:slug},published_at:'2026-11-29T00:00:00Z'
    }]};
    snapshot.items[0].legacy.published_at=snapshot.items[0].published_at;
    await page.route('**/js/community-published.js*', route => route.fulfill({
      contentType:'text/javascript',body:'window.COMMUNITY_PUBLIC='+JSON.stringify(snapshot)
    }));
    await page.goto(base+'/posts/'+slug+'.html');
    const disclosure = page.locator('#postAiDisclosure');
    await disclosure.waitFor();
    assert.equal(await page.locator('#postOrigin a').getAttribute('href'),'https://example.org/story?a=1&b=2');
    assert.equal(await page.locator('#postCategory a').first().textContent(),'归档');
    assert.doesNotMatch(await page.locator('#postCategory').textContent(),/2026/);
    assert.equal(await disclosure.getByText('包含AI生成内容',{exact:true}).count(),1);
    assert.equal(await disclosure.getByText('ⓘ',{exact:true}).getAttribute('aria-hidden'),'true');
    for (const width of [375,1440]) {
      await page.setViewportSize({width,height:812});
      const [notice,body] = await Promise.all([disclosure.boundingBox(),page.locator('#postContent').boundingBox()]);
      assert.ok(notice.y>=body.y+body.height);
      assert.equal(notice.x,body.x);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth<=innerWidth));
    }
    delete snapshot.items[0].body.contains_ai_generated_content;
    delete snapshot.items[0].body.source_url;
    snapshot.items[0].body.origin_type='original';
    await page.reload();
    await page.waitForFunction(() => document.getElementById('postTitle').textContent==='公开文章标记测试');
    assert.equal(await disclosure.isVisible(),false);
    assert.equal(await page.locator('#postOrigin').textContent(),'原创');
  });
});
