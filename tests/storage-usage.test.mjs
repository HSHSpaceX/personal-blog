import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import {buildReport} from '../scripts/storage-usage-report.mjs';
import {Storage_SealKey} from '../lib/community-storage.mjs';

const require = createRequire(import.meta.url);
const {fmtBytes} = require('../js/storage-usage.js');
const main = 'aaaaaaaaaaaaaaaaaaaa';
const media = 'bbbbbbbbbbbbbbbbbbbb';
const env = {
  SUPABASE_URL:'https://'+main+'.supabase.co', SUPABASE_SERVICE_ROLE_KEY:'main-fixture',
  MEDIA_SUPABASE_URL:'https://'+media+'.supabase.co', MEDIA_SUPABASE_SERVICE_ROLE_KEY:'media-fixture'
};
const source = await readFile(new URL('../js/storage-usage.js',import.meta.url),'utf8');
const html = await readFile(new URL('../account.html',import.meta.url),'utf8');
const later = () => new Promise(resolve=>setTimeout(resolve,0));

test('Storage formatting follows the decimal MB used for the account limit',()=>{
  assert.equal(fmtBytes(0),'0 B');
  assert.equal(fmtBytes(30000000),'30.00 MB');
  assert.equal(fmtBytes(1500000000),'1.50 GB');
  assert.equal(fmtBytes(null),'用量未知');
});

test('Daily report publishes bucket aggregates only, with no double counting, file names or invented shared allowance',async()=>{
  const requests=[];
  const fetchImpl=async(url,opt)=>{
    if(String(url).includes('/rest/v1/community_storage_projects'))return {ok:true,json:async()=>[]};
    const {prefix}=JSON.parse(opt.body);
    const key=new URL(url).hostname.split('.')[0]+'/'+url.split('/').pop()+'/'+prefix;
    requests.push(key);
    const pages={
      [main+'/community-assets/']:[{id:null,name:'private-owner-prefix'}],
      [main+'/community-assets/private-owner-prefix']:[
        {id:'1',name:'private-photo.jpeg',metadata:{size:2000}},
        {id:'2',name:'private-document',metadata:{}},
        {id:'3',name:'empty-object',metadata:{size:'0'}}],
      [media+'/published-media/']:[{id:'4',name:'snapshot.jpg',metadata:{size:'3000'}}]
    };
    if (key===main+'/dm-media/') throw Error('confidential-object-name');
    return {ok:true,json:async()=>pages[key]||[]};
  };
  const result=await buildReport({...env,MEDIA_SUPABASE_URL_2:env.MEDIA_SUPABASE_URL,
    MEDIA_SUPABASE_SERVICE_ROLE_KEY_2:'duplicate'},fetchImpl);
  assert.equal(result.projects.length,2);
  assert.equal(result.registry_read,true);
  assert.deepEqual(result.totals,{bytes:5000});
  assert.equal(result.projects[0].object_count,3);
  assert.deepEqual(result.projects[0].buckets.find(row=>row.name==='community-assets'),
    {name:'community-assets',bytes:2000,objects:3,unknown_size:1});
  assert.deepEqual(result.projects[0].buckets.find(row=>row.name==='dm-media'),{name:'dm-media',error:'unavailable'});
  assert.equal(requests.filter(key=>key===media+'/published-media/').length,1);
  assert.doesNotMatch(JSON.stringify(result),/private-owner|private-photo|private-document|confidential-object|storage_limit_bytes|largest/);
});

test('Daily snapshot counts the registered private bucket even on a legacy media project',async()=>{
  const sealed=await Storage_SealKey(env.SUPABASE_SERVICE_ROLE_KEY,media,'community-assets','sb_secret_fixture-server-key');
  const result=await buildReport(env,async(url,opt)=>{
    if(String(url).includes('/rest/v1/community_storage_projects'))return {ok:true,json:async()=>[
      {id:'project',kind:'community-assets',project_ref:media,active:true,sealed_key:sealed}
    ]};
    if(String(url).includes(media)&&String(url).endsWith('/community-assets')){
      assert.equal(opt.headers.apikey,'sb_secret_fixture-server-key');
      assert.equal(opt.headers.Authorization,undefined);
      return {ok:true,json:async()=>[{id:'object',name:'private-path',metadata:{size:15000}}]};
    }
    return {ok:true,json:async()=>[]};
  });
  assert.equal(result.registry_read,true);
  assert.equal(result.projects.find(p=>p.ref===media).total_bytes,15000);
  assert.doesNotMatch(JSON.stringify(result),/sb_secret|private-path|sealed_key/);
});

test('Checked-in report contains only project and bucket aggregates',async()=>{
  const report=JSON.parse(await readFile(new URL('../data/storage-usage.json',import.meta.url),'utf8'));
  assert.deepEqual(Object.keys(report.totals),['bytes']);
  for(const project of report.projects){
    assert.deepEqual(Object.keys(project).sort(),['buckets','object_count','ref','role','total_bytes','unknown_size']);
    assert.ok(project.buckets.every(row=>Object.keys(row).every(key=>['name','bytes','objects','unknown_size','error'].includes(key))));
  }
});

const domModule=process.env.COMMUNITY_DOM_MODULE;
async function accountSetup(asAdmin,url='https://hsh-personal-blog.pages.dev/account.html#storage'){
  const {JSDOM}=await import(domModule);
  const dom=new JSDOM(html,{url,runScripts:'outside-only'}),w=dom.window;
  const get=id=>w.document.getElementById(id);
  let admin=asAdmin, user='one', pending;
  const calls=[];
  const rows=[
    {kind:'community-assets',projectRef:main,active:true,usedBytes:1345,objectCount:2,checkedAt:'2026-12-12T00:00:00Z'},
    {kind:'published-media',projectRef:media,active:false,legacyRoute:true,usedBytes:null,objectCount:null,error:'usage_unavailable'}
  ];
  get('storage').hidden=false;
  w.BlogConfig={SITE_BASE_URL:'https://hsh-personal-blog.pages.dev/'};
  w.BlogAuth={user:()=>user?{id:user}:null,isAdmin:()=>admin};
  w.CommunityStorage={request:async input=>{
    calls.push({...input});
    if(input.action==='register')return {};
    return pending || {projects:rows};
  }};
  w.fetch=async()=>({ok:true,json:async()=>({generated_at:'2026-12-11T00:00:00Z',projects:[],totals:{bytes:0}})});
  w.eval(source);
  await later();
  return {dom,w,get,calls,rows,
    submit(){get('storageProjectForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));},
    session(nextId,nextAdmin){user=nextId;admin=nextAdmin;w.document.dispatchEvent(new w.Event('blog-auth-change'));},
    pending(value){pending=value;}};
}
test('Only an active administrator sees and can register storage routes, including partial usage reads',{skip:!domModule},async()=>{
  const a=await accountSetup(false);
  try{
    assert.equal(a.get('storageProjectFields').disabled,true);
    a.submit();
    assert.deepEqual(a.calls,[]);
    a.session('one',true);await later();
    assert.match(a.get('storageLive').textContent,/当前写入/);
    assert.match(a.get('storageLive').textContent,/1,345 字节/);
    assert.match(a.get('storageLive').textContent,/暂未读到此桶用量/);
    assert.match(a.get('storageLive').textContent,/沿用发布工作流配置/);
    assert.doesNotMatch(a.get('storageLive').textContent,/%/);
    const form=a.get('storageProjectForm');
    assert.equal(form.method,'post');
    assert.equal(a.get('storageProjectSecret').type,'password');
    assert.equal(a.get('storageProjectSecret').name,'');
    a.get('storageProjectRef').value=media;
    a.get('storageProjectKind').value='published-media';
    a.get('storageProjectSecret').value='example-service-secret';
    a.submit();
    assert.equal(a.get('storageProjectSecret').value,'');
    await later();
    assert.deepEqual(a.calls[1],{action:'register',kind:'published-media',projectRef:media,secret:'example-service-secret'});
    assert.equal(a.calls[2].action,'projects');
    assert.match(a.get('storageRegisterStatus').textContent,/已启用项目/);
    assert.doesNotMatch(a.get('storage').textContent,/example-service-secret/);
    let finish;
    a.pending(new Promise(resolve=>{finish=resolve;}));
    a.get('storageRefresh').click();
    a.get('storageProjectSecret').value='draft-secret';
    a.session(null,false);
    finish({projects:a.rows});await later();
    assert.equal(a.get('storageProjectSecret').value,'');
    assert.equal(a.get('storageLive').textContent,'');
    assert.equal(a.get('storageRegisterStatus').textContent,'');
    assert.equal(a.get('storageProjectFields').disabled,true);
  }finally{a.dom.window.close();}
});
test('Mirror guides the admin to the configured production origin before accepting secrets',{skip:!domModule},async()=>{
  const a=await accountSetup(true,'https://example.github.io/personal-blog/account.html#storage');
  try{
    assert.equal(a.get('storageProjectFields').disabled,true);
    assert.equal(a.get('storageOriginHint').querySelector('a').href,'https://hsh-personal-blog.pages.dev/account.html#storage');
    a.submit();
    assert.deepEqual(a.calls,[]);
  }finally{a.dom.window.close();}
});
test('an unavailable live inventory keeps the dated snapshot distinct and never prints a raw error',{skip:!domModule},async()=>{
  const a=await accountSetup(true);
  try{
    const {get,w}=a;
    assert.equal(get('storageSnapshot').open,true);
    assert.match(get('storageStatus').textContent,/部分存储桶/);
    w.CommunityStorage.request=async()=>{throw Error('fixture-only-private-data');};
    w.CommunityStorage.adminMessage=()=> 'Supabase 已限制这个项目的请求。';
    get('storageRefresh').click();
    await later();
    assert.equal(get('storageLive').textContent,'');
    assert.match(get('storageStatus').textContent,/限制.*快照/);
    assert.match(get('storageUpdated').textContent,/快照生成于/);
    assert.equal(get('storageProjectFields').disabled,true);
    assert.equal(get('storageRefresh').disabled,false);
    assert.equal(get('storageSnapshot').nextElementSibling.textContent,'添加并启用项目');
    let requests=0;
    w.CommunityStorage.request=async input=>{
      requests++;
      if(input.action==='projects')return {projects:a.rows};
      throw Error('fixture-only-private-data');
    };
    get('storageProjectRef').value=media;
    get('storageProjectSecret').value='fixture-only-private-data';
    a.submit();
    assert.equal(requests,0);
    assert.equal(get('storageProjectSecret').value,'');
    get('storageRefresh').click();
    assert.equal(get('storageProjectFields').disabled,true);
    await later();
    assert.equal(get('storageProjectFields').disabled,false);
    assert.equal(requests,1);
    get('storageProjectSecret').value='fixture-only-private-data';
    a.submit();
    await later();
    assert.equal(requests,2);
    assert.equal(get('storageProjectSecret').value,'');
    assert.match(get('storageRegisterStatus').textContent,/未确认启用.*限制/);
    assert.doesNotMatch(get('storage').textContent,/fixture-only-private-data/);
    a.session(null,false);
    assert.equal(get('storageSnapshot').open,false);
    assert.equal(get('storageUpdated').textContent,'');
    // Closing <details> queues a toggle event. Let it run before destroying the DOM.
    await later();
    assert.equal(get('storageUpdated').textContent,'');
  }finally{a.dom.window.close();}
});
