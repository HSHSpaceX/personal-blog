import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fixtures,options,serve} from './helpers/release-browser.mjs';

test('visible pages share comment reads and moment refresh preserves the open reply',options,async()=>{
  const {chromium} = await import(process.env.BROWSER_TEST_MODULE);
  const {server,base} = await serve();
  let browser;
  try {
    browser = await chromium.launch({executablePath:process.env.BROWSER_TEST_EXECUTABLE,headless:true,args:['--no-sandbox']});
    const page = await browser.newPage();
    await fixtures(page);
    await page.addInitScript(()=>{
      let api, clock=Date.now(), hidden=false;
      const intervals=[];
      window.reads={latest:[],counts:[],comments:[]};
      Object.defineProperty(window,'BlogData',{get:()=>api,set:data=>{
        api=data;
        data.listLatestComments=async n=>{reads.latest.push(n);return [];};
        data.commentCounts=async slugs=>{reads.counts.push(slugs);return Object.fromEntries(slugs.map(s=>[s,2]));};
        data.listComments=async slug=>{reads.comments.push(slug);return [];};
      }});
      Object.defineProperty(document,'hidden',{get:()=>hidden});
      Date.now=()=>clock;
      window.setInterval=(fn,ms)=>intervals.push({fn,ms});
      window.advance=async(ms,background=false)=>{
        hidden=background;
        clock+=ms;
        for(const entry of intervals)if(entry.ms<=ms)await entry.fn();
      };
    });
    await page.goto(base+'/gallery.html');
    await page.evaluate(()=>advance(180000));
    assert.deepEqual(await page.evaluate(()=>reads.latest),[]);
    await page.goto(base+'/index.html');
    assert.deepEqual(await page.evaluate(()=>reads.latest),[150]);
    await page.evaluate(()=>advance(90000,true));
    assert.deepEqual(await page.evaluate(()=>reads.latest),[150]);
    await page.evaluate(()=>advance(90000));
    assert.deepEqual(await page.evaluate(()=>reads.latest),[150,9]);
    await page.goto(base+'/moments.html');
    const initial=await page.evaluate(()=>reads);
    assert.equal(initial.counts.length,1);
    assert.ok(initial.counts[0].length);
    assert.deepEqual(initial.comments,[]);
    await page.locator('[data-comments]').first().click({timeout:5000});
    const editor=page.locator('[data-moment-form] textarea').first();
    await editor.fill('还没写完',{timeout:5000});
    await page.evaluate(()=>advance(180000,true));
    assert.equal(await page.evaluate(()=>reads.counts.length),1);
    await page.evaluate(()=>advance(180000));
    const after=await page.evaluate(()=>reads);
    assert.equal(after.counts.length,2);
    assert.equal(after.comments.length,1);
    assert.deepEqual(after.latest,[]);
    assert.equal(await editor.inputValue({timeout:5000}),'还没写完');
  } finally {
    await browser?.close();
    server.close();
  }
});
