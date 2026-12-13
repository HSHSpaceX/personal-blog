import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const script=await readFile(new URL('../js/community-storage.js',import.meta.url),'utf8');
const site='https://hsh-personal-blog.pages.dev';
function fixture({origin=site, quotaError, response={}}={}) {
  const checks=[], requests=[], account={id:'member'};
  const db={rpc:async(name)=>{
    checks.push(name);
    return quotaError ? {error:quotaError} : {data:true};
  },auth:{getSession:async()=>({data:{session:{user:account,access_token:'test'}}})}};
  const window={BlogConfig:{SITE_BASE_URL:site},BlogAuth:{requireUser:()=>account,user:()=>account,client:()=>db}};
  vm.runInNewContext(script,{window,URL,Date,location:{origin},document:{addEventListener(){}},fetch:async(url,options)=>{
    requests.push({url,options});
    return {ok:!response.status,status:response.status||200,json:async()=>response};
  }});
  return {storage:window.CommunityStorage,checks,requests};
}
test('asset previews share one routing check and distinguish pre-migration from service failure',async()=>{
  const f=fixture();
  assert.deepEqual(await Promise.all([f.storage.enabled(),f.storage.enabled()]),[true,true]);
  assert.deepEqual(f.checks,['community_storage_gateway_enabled']);
  assert.equal(await fixture({quotaError:{code:'PGRST202'}}).storage.enabled(),false);
  await assert.rejects(fixture({quotaError:{code:'42501'}}).storage.enabled());
});
test('upload transmits the actual size and user token to the canonical worker and displays quota errors',async()=>{
  const {storage,requests}=fixture({response:{status:413,code:'quota_exceeded'}});
  const file={type:'image/png',size:2500};
  await assert.rejects(storage.request({action:'upload'},file,'照片.png'),/30 MB.*删除/);
  assert.equal(new URL(requests[0].url).origin,site);
  assert.equal(new URL(requests[0].url).searchParams.get('name'),'照片.png');
  assert.equal(requests[0].options.body,file);
  assert.equal(requests[0].options.headers['X-Upload-Size'],'2500');
  assert.equal(requests[0].options.redirect,'error');
});
test('registry credentials never leave a mirror and preview must be a signed Supabase URL',async()=>{
  const {storage,requests}=fixture({origin:'https://hshspacex.github.io'});
  await assert.rejects(storage.request({action:'register',secret:'fixture-only'}));
  assert.equal(requests.length,0);
  await assert.rejects(fixture({response:{url:'https://example.com/file',expiresAt:Date.now()+60000}}).storage.sign('fixture'));
});
test('admin storage errors are limited to known text, and an unconfirmed registration stays unconfirmed',async()=>{
  const payload = {action:'register',kind:'community-assets',projectRef:'a'.repeat(20),secret:'fixture-only'};
  for (const [response,expected] of [
    [{status:402},/限制/],[{status:401},/登录/],
    [{status:503,code:'storage_not_configured'},/Cloudflare/],
    [{status:409,code:'bucket_visibility'},/存储桶配置/],
    [{status:400,code:'project_key_rejected'},/目标项目/],
    [{status:500,code:'fixture-only'},/稍后刷新/],
    [{active:true,kind:payload.kind,projectRef:'b'.repeat(20)},/稍后刷新/]
  ]) {
    const {storage}=fixture({response});
    await assert.rejects(storage.request(payload),error=>{
      assert.match(storage.adminMessage(error),expected);
      assert.doesNotMatch(storage.adminMessage(error),/fixture-only/);
      return true;
    });
    assert.equal(storage.adminMessage(Error('fixture-only')),'');
  }
  const {storage}=fixture({response:{active:true,kind:payload.kind,projectRef:payload.projectRef}});
  assert.equal((await storage.request(payload)).active,true);
});
