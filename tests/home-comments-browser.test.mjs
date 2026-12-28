import {test} from 'node:test';
import assert from 'node:assert/strict';
import {serve,options} from './helpers/release-browser.mjs';

const longTitle='历史性时刻！Star-ship F16—一箭双捕S42和B23（12月23日）“人类首次在一条轨道发射中，完整回收了同一枚火箭的两半与整流罩的完整记录和后续讨论”';

function shanghaiToday() {
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
  const pick=type=>Number(parts.find(part=>part.type===type).value);
  return {y:pick('year'),m:pick('month'),d:pick('day')};
}

test('Homepage latest comments cap card width/height, ellipsize long source titles, and show Beijing today', options, async () => {
  const {server,base}=await serve();
  const {chromium}=await import(process.env.BROWSER_TEST_MODULE);
  const browser=await chromium.launch({executablePath:process.env.BROWSER_TEST_EXECUTABLE,headless:true});
  try {
    const day=shanghaiToday();
    const dateText=`${day.y}-${String(day.m).padStart(2,'0')}-${String(day.d).padStart(2,'0')}`;
    /* 北京时间今天 00:05 发布：UTC 日期还是昨天，直接截 UTC 会误显示成昨天。 */
    const createdAt=new Date(Date.UTC(day.y,day.m-1,day.d,0,5)-8*3600*1000).toISOString();
    const rows=Array.from({length:3},(_,i)=>({
      id:'0000000'+i+'-0000-4000-8000-00000000000'+i,post_slug:'long-title-post',user_id:null,
      legacy_author_name:'读者'+(i+1),guest_author_id:null,created_at:createdAt,status:'approved',
      content:i===0?'这是一条正文同样很长的评论，用来确认卡片正文最多显示三行，不会把整张卡片无限撑高。'.repeat(3):'短评 '+(i+1),
      client_os:'iOS',client_browser:'Safari'
    }));
    const posts=[{slug:'long-title-post',title:longTitle,category:'杂谈',tags:[],date:dateText,published_at:createdAt,excerpt:'测试文章摘要',cover:'assets/icon-dark.png',featured:false,readingTime:1}];
    const page=await browser.newPage({viewport:{width:1280,height:900}});
    await page.addInitScript(({rows,createdAt})=>{
      window.__homeRows=rows;
      function makeQuery(table){
        let data=table==='comments'?window.__homeRows.slice():[];
        if(table==='comments') data=data.filter(row=>row.status==='approved');
        const query={select(){return this;},eq(){return this;},in(){return this;},order(){return this;},abortSignal(){return this;},
          limit(n){data=data.slice(0,n);return this;},
          range(start,end){data=data.slice(start,end+1);return this;},
          then(resolve,reject){return Promise.resolve({data}).then(resolve,reject);}};
        return query;
      }
      window.BlogAuth={ready:async()=>{},configured:()=>true,user:()=>null,isAdmin:()=>false,
        requireUser(){throw Error('请先登录。');},signOut:async()=>{},
        client:()=>makeQuery.bind(null),publicClient:()=>makeQuery.bind(null)};
      window.BlogAuth.client=()=>({from:makeQuery});
      window.BlogAuth.publicClient=()=>({from:makeQuery});
    },{rows,createdAt});
    await page.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.hostname!=='127.0.0.1'){await route.abort();return;}
      if(url.pathname.endsWith('/js/auth.js')){await route.fulfill({contentType:'text/javascript',body:'/* injected by page.addInitScript */'});return;}
      if(url.pathname.endsWith('/js/posts.js')){await route.fulfill({contentType:'text/javascript',body:'window.BLOG_POSTS='+JSON.stringify(posts)});return;}
      if(url.pathname.endsWith('/js/community-published.js')){await route.fulfill({contentType:'text/javascript',body:'window.COMMUNITY_PUBLIC={version:1,items:[],deleted:[]};'});return;}
      if(url.pathname.endsWith('/js/site-stats.js')||url.pathname.endsWith('/js/calendar.js')){await route.abort();return;}
      await route.continue();
    });
    await page.goto(base+'/index.html');
    await page.waitForFunction(()=>document.querySelectorAll('#homeComments .home-comment-card').length===3);
    const desktop=await page.evaluate(()=>{
      const cards=[...document.querySelectorAll('#homeComments .home-comment-card')];
      const rects=cards.map(card=>{const r=card.getBoundingClientRect();return {w:r.width,h:r.height};});
      return {
        rects, scrollWidth:document.documentElement.scrollWidth, innerWidth,
        times:cards.map(card=>card.querySelector('time').textContent.trim()),
        datetimes:cards.map(card=>card.querySelector('time').getAttribute('datetime')),
        titleClipped:cards.every(card=>{const s=card.querySelector('.hc-source-text');return getComputedStyle(s).overflow==='hidden'&&getComputedStyle(s).textOverflow==='ellipsis'&&getComputedStyle(s).whiteSpace==='nowrap'&&s.scrollWidth>s.clientWidth;}),
        textClamp:cards.map(card=>getComputedStyle(card.querySelector('.home-comment-text')).webkitLineClamp)
      };
    });
    assert.ok(desktop.scrollWidth<=desktop.innerWidth,`no horizontal overflow: ${JSON.stringify(desktop)}`);
    assert.ok(desktop.rects.every(rect=>rect.w<400),`cards bounded on desktop: ${JSON.stringify(desktop.rects)}`);
    assert.ok(Math.max(...desktop.rects.map(r=>r.w))-Math.min(...desktop.rects.map(r=>r.w))<2,'cards share the same column width');
    assert.ok(Math.max(...desktop.rects.map(r=>r.h))-Math.min(...desktop.rects.map(r=>r.h))<2,'cards share the same height');
    assert.deepEqual(desktop.times,['今天','今天','今天']);
    assert.deepEqual(desktop.datetimes,[dateText,dateText,dateText]);
    assert.equal(desktop.titleClipped,true,'long source title is ellipsized inside the card');
    assert.deepEqual(desktop.textClamp,['3','3','3']);

    await page.setViewportSize({width:375,height:812});
    await page.waitForFunction(()=>document.querySelectorAll('#homeComments .home-comment-card').length===3);
    const mobile=await page.evaluate(()=>{
      const cards=[...document.querySelectorAll('#homeComments .home-comment-card')];
      return {
        widths:cards.map(card=>card.getBoundingClientRect().width),
        height:Math.max(...cards.map(card=>card.getBoundingClientRect().height)),
        scrollWidth:document.documentElement.scrollWidth,innerWidth,
        times:cards.map(card=>card.querySelector('time').textContent.trim()),
        clamp:getComputedStyle(cards[0].querySelector('.home-comment-text')).webkitLineClamp
      };
    });
    assert.ok(mobile.scrollWidth<=mobile.innerWidth,`no mobile horizontal overflow: ${JSON.stringify(mobile)}`);
    assert.ok(mobile.widths.every(w=>w<=352&&w>300),`single column bounded on mobile: ${JSON.stringify(mobile.widths)}`);
    assert.ok(mobile.height<320,`card height bounded on mobile: ${mobile.height}`);
    assert.equal(mobile.clamp,'4');
    assert.deepEqual(mobile.times,['今天','今天','今天']);
    await page.close();
  } finally {
    await browser.close();
    await new Promise(resolve=>server.close(resolve));
  }
});
