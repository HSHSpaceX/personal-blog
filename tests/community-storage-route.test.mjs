import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onRequest, Storage_Register } from '../functions/api/community-storage.js';
import { Storage_IsServerKey, Storage_LoadProjects, Storage_ReadinessProof, Storage_SealKey } from '../lib/community-storage.mjs';
import { Storage_Main, Storage_MoveOne } from '../scripts/move-community-assets.mjs';
import { SITE_BASE_URL, SUPABASE_URL } from '../site.config.mjs';

const origin = new URL(SITE_BASE_URL).origin;
const ref = 'abcdefghijklmnopqrst';
const media = 'https://' + ref + '.supabase.co';
const key = 'sb_secret_' + 'fixture'.repeat(6);
const primaryKey = 'test-primary-server-material';
const primary = { key:primaryKey, url:SUPABASE_URL };
const env = { SUPABASE_SERVICE_ROLE_KEY:primaryKey };
const user = '11111111-1111-4111-a111-111111111111';
const id = '22222222-2222-4222-a222-222222222222';
const project = '33333333-3333-4333-a333-333333333333';
const path = user + '/' + id + '.png';
const archive = 'publication-archive/' + id + '.png';
const token = 'Bearer fixture.account.session';
async function Storage_Registry() {
  return [{ id:project, kind:'community-assets', project_ref:ref, active:true, sealed_key:await Storage_SealKey(primaryKey, ref, 'community-assets', key) }];
}
function Storage_Request(data, overrides = {}) {
  const headers = { Origin:origin, Authorization:token, 'Content-Type':'application/json', ...overrides.headers };
  return new Request(origin + '/api/community-storage' + (overrides.query || ''), { method:'POST', body:overrides.body ?? JSON.stringify(data), headers });
}
function Storage_Mock(t, handler) {
  return t.mock.method(globalThis,'fetch',async (url, opts) => {
    const endpoint = new URL(url);
    assert.equal(opts.redirect, 'manual');
    if (endpoint.pathname === '/auth/v1/user') {
      assert.equal(opts.headers.Authorization, token);
      return Response.json({ id:user });
    }
    if (endpoint.pathname === '/rest/v1/community_storage_projects') {
      assert.equal(opts.headers.apikey, primaryKey);
      return Response.json(await Storage_Registry());
    }
    if (endpoint.pathname === '/rest/v1/community_remote_asset_deletes') {
      assert.equal(endpoint.searchParams.get('owner_id'),'eq.' + user);
      return Response.json([]);
    }
    if (endpoint.origin === media) {
      assert.equal(opts.headers.apikey, key);
      assert.equal(opts.headers.Authorization, undefined);
      assert.equal(opts.headers['User-Agent'], 'hsh-personal-blog-storage/1.0');
    }
    return handler(endpoint,opts);
  });
}

test('registry envelope rejects a copied project/type, wrong main key and browser keys',async () => {
  const rows = await Storage_Registry();
  const load = (secret, rows) => Storage_LoadProjects(SUPABASE_URL, secret, async () => Response.json(rows));
  assert.equal((await load(primaryKey, rows)).projects[0].key, key);
  await assert.rejects(load(primaryKey, [{ ...rows[0], kind:'published-media' }]));
  await assert.rejects(load('different', rows));
  assert.equal(Storage_IsServerKey('sb_publishable_fixture',ref),false);
  assert.equal(Storage_IsServerKey(key,ref),true);
});
test('a member cannot register a key or see inventory, and arbitrary origins cannot trigger storage calls',async t => {
  Storage_Mock(t,(url, opts) => {
    assert.equal(url.pathname, '/rest/v1/rpc/is_admin');
    assert.equal(opts.headers.Authorization, token);
    return Response.json(false);
  });
  for (const action of ['register','projects']) {
    const res = await onRequest({request:Storage_Request({action, kind:'community-assets', projectRef:ref,secret:key}), env});
    assert.equal(res.status,403);
    assert.ok(!(await res.text()).includes(key));
  }
  const untrusted = await onRequest({request:Storage_Request({action:'projects'},{headers:{Origin:'https://bad.invalid'}}),env});
  assert.equal(untrusted.status,403);
});
test('admin usage totals count paginated bytes without media downloads or revealing provider credentials',async t => {
  Storage_Mock(t,(url,opts) => {
    if (url.pathname.endsWith('is_admin')) return Response.json(true);
    assert.ok(url.pathname.startsWith('/storage/v1/object/list-v2/'));
    const { cursor, with_delimiter } = JSON.parse(opts.body);
    assert.equal(with_delimiter,false);
    return Response.json(cursor ? {objects:[{metadata:{size:3}}],folders:[],hasNext:false}
      : {objects:[{metadata:{size:2}}],folders:[],hasNext:true,nextCursor:'next'});
  });
  const res = await onRequest({request:Storage_Request({action:'projects'}),env});
  const {projects} = await res.json();
  assert.equal(projects.length,3);
  for(const row of projects) {
    assert.equal(row.usedBytes,5);assert.equal(row.objectCount,2);assert.ok(Date.parse(row.checkedAt));
  }
  const published = projects.find(row=>row.kind==='published-media');
  assert.equal(published.active,false);assert.equal(published.legacyRoute,true);
  assert.ok(!JSON.stringify(projects).includes(key));
});
test('Pages refuses redirects from Auth, the registry and the destination before any writes',async t=>{
  const payload = {action:'register', kind:'community-assets', projectRef:ref, secret:key};
  const registryPath = '/rest/v1/community_storage_projects';
  const calls = [];
  let blocked;
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    const route = new URL(url).pathname;
    calls.push(route);
    if (opts.redirect !== 'manual') throw Error('unsupported redirect mode');
    if (route === blocked) return Response.redirect('https://untrusted.invalid/',307);
    if (route === '/auth/v1/user') return Response.json({id:user});
    if (route === '/rest/v1/rpc/is_admin') return Response.json(true);
    if (route === registryPath) return Response.json([]);
    throw Error('unexpected request');
  });
  for (blocked of ['/auth/v1/user',registryPath,'/storage/v1/bucket/community-assets']) {
    calls.length=0;
    const request = Storage_Request(blocked === registryPath ? {action:'projects'} : payload);
    const response = await onRequest({request,env});
    assert.equal(response.status,503);
    assert.deepEqual(await response.json(),{code:blocked === registryPath ? 'storage_registry_unavailable' : 'storage_unavailable'});
    const steps=['/auth/v1/user','/rest/v1/rpc/is_admin',registryPath,'/storage/v1/bucket/community-assets'];
    assert.deepEqual(calls,steps.slice(0,steps.indexOf(blocked)+1));
  }
});
test('an admin can distinguish registry access errors without leaking keys or modifying a bucket',async t=>{
  let registry;
  const calls=[];
  t.mock.method(globalThis,'fetch',async url=>{
    const route = new URL(url).pathname;
    calls.push(route);
    if (route === '/auth/v1/user') return Response.json({id:user});
    if (route === '/rest/v1/rpc/is_admin') return Response.json(true);
    if (route === '/rest/v1/community_storage_projects') return registry.clone();
    throw Error('unexpected request');
  });
  for (const [response,code] of [
    [Response.json({message:key},{status:401}),'registry_access_denied'],
    [Response.json({message:key},{status:404}),'registry_not_found'],
    [Response.json([{project_ref:ref,kind:'community-assets',sealed_key:'invalid'}]),'registry_key_unavailable']
  ]) {
    registry=response;
    for (const action of ['projects','register']) {
      calls.length=0;
      const res=await onRequest({request:Storage_Request({action,kind:'community-assets',projectRef:ref,secret:key}),env});
      assert.equal(res.status,503);
      assert.deepEqual(await res.json(),{code});
      assert.equal(calls.at(-1),'/rest/v1/community_storage_projects');
    }
    const member=await onRequest({request:Storage_Request({action:'sign',id}),env});
    assert.deepEqual(await member.json(),{code:'storage_unavailable'});
  }
});
test('a Supabase restriction does not become a login or project key error',async t=>{
  let blocked;
  t.mock.method(globalThis,'fetch',async url=>{
    const route=new URL(url).pathname;
    if (route === blocked) return Response.json({message:'private upstream details'},{status:402});
    if (route === '/auth/v1/user') return Response.json({id:user});
    if (route === '/rest/v1/rpc/is_admin') return Response.json(true);
    if (route === '/rest/v1/community_storage_projects') return Response.json([]);
    return Response.json({objects:[],hasNext:false});
  });
  for (blocked of ['/auth/v1/user','/rest/v1/community_storage_projects','/storage/v1/bucket/community-assets']) {
    const action=blocked.startsWith('/storage/')?'register':'projects';
    const response=await onRequest({request:Storage_Request({action,kind:'community-assets',projectRef:ref,secret:key}),env});
    assert.equal(response.status,402);
    assert.deepEqual(await response.json(),{code:'provider_restricted'});
  }
  blocked='/storage/v1/object/list-v2/community-assets';
  const response=await onRequest({request:Storage_Request({action:'projects'}),env});
  const {projects}=await response.json();
  assert.equal(projects[0].error,'provider_restricted');
  assert.equal(projects[0].usedBytes,null);
  assert.equal(projects[1].usedBytes,0);
});
test('Pages admin registration validates the destination and enables only the requested storage kind',async t=>{
  const routes=[];
  let kind;
  Storage_Mock(t,(url,opts)=>{
    routes.push(url.pathname);
    if(url.pathname.endsWith('/is_admin'))return Response.json(true);
    if(url.origin===media)return Response.json({id:kind,public:kind==='published-media'});
    if(url.pathname.endsWith('/community_storage_set_project')){
      const body=JSON.parse(opts.body);
      assert.equal(body.p_kind,kind);
      assert.equal(body.p_ref,ref);
      assert.ok(body.p_sealed_key && !opts.body.includes(key));
      return Response.json(project);
    }
    return new Response(null,{status:204});
  });
  for(kind of ['community-assets','published-media']){
    routes.length=0;
    const response=await onRequest({request:Storage_Request({action:'register',kind,projectRef:ref,secret:key}),env});
    assert.equal(response.status,200);
    assert.deepEqual(await response.json(),{id:project,kind,projectRef:ref,active:true});
    const expected=['/rest/v1/rpc/is_admin','/storage/v1/bucket/'+kind,'/rest/v1/rpc/community_storage_set_project'];
    if(kind==='community-assets')expected.push('/rest/v1/rpc/community_storage_enable_gateway');
    assert.deepEqual(routes,expected);
  }
});
test('activation verifies private bucket visibility before persisting the encrypted credential',async t => {
  let visible = true;
  const calls = [];
  Storage_Mock(t,(url, opts) => {
    calls.push(url.pathname);
    if (url.pathname.startsWith('/storage/')) return Response.json({ id:'community-assets',public:visible });
    if (url.pathname.endsWith('community_storage_set_project')) {
      const args = JSON.parse(opts.body);
      assert.equal(args.p_kind,'community-assets');
      assert.ok(args.p_sealed_key && !args.p_sealed_key.includes(key));
      return Response.json(project);
    }
    assert.ok(url.pathname.endsWith('community_storage_enable_gateway'));
    return new Response(null,{status:204});
  });
  const payload = { kind:'community-assets', projectRef:ref, secret:key };
  await assert.rejects(Storage_Register(primary,payload),/bucket_visibility/);
  assert.equal(calls.length,1);
  visible = false;
  assert.equal((await Storage_Register(primary,payload)).id,project);
  assert.equal(calls.length,4);
});
test('only the matching deployed gateway can prove readiness to the move workflow',async () => {
  const query = '?readiness=' + id;
  const request = proof => Storage_Request({}, {query,headers:{'X-Storage-Probe':proof}});
  assert.equal((await onRequest({request:request('bad'),env})).status,403);
  const response = await onRequest({request:request(await Storage_ReadinessProof(primaryKey,id,'probe')),env});
  assert.deepEqual(await response.json(),{proof:await Storage_ReadinessProof(primaryKey,id,'ready')});
});
test('gateway diagnostic reads one registry row and proves the binding without media access or writes',async t => {
  const config = {
    GITHUB_ACTIONS:'true', GITHUB_REF:'refs/heads/main', GITHUB_EVENT_NAME:'workflow_dispatch',
    SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY:key
  };
  let binding = key;
  const calls = [];
  t.mock.method(globalThis,'fetch',async (url,opts) => {
    const endpoint = new URL(url);
    calls.push(endpoint.pathname);
    assert.equal(opts.redirect,'error');
    if (endpoint.origin === SUPABASE_URL) {
      assert.equal(endpoint.search,'?select=id&limit=1');
      assert.equal(opts.method || 'GET','GET');
      assert.equal(opts.headers['User-Agent'],'hsh-personal-blog-storage/1.0');
      assert.equal(opts.headers.Authorization,undefined);
      return Response.json([]);
    }
    assert.equal(endpoint.origin,origin);
    assert.equal(opts.method,'POST');
    assert.ok(endpoint.searchParams.has('readiness'));
    assert.ok(!JSON.stringify(opts.headers).includes(key));
    assert.equal(opts.body,undefined);
    return onRequest({request:new Request(endpoint,opts),env:{SUPABASE_SERVICE_ROLE_KEY:binding}});
  });
  await assert.rejects(Storage_Main('check-gateway',{...config,GITHUB_REF:'refs/heads/other'}),/RUN_FROM_MAIN/);
  await Storage_Main('check-gateway',config);
  binding = primaryKey;
  await assert.rejects(Storage_Main('check-gateway',config),/PAGES_PRIMARY_KEY_NOT_MATCHED/);
  assert.deepEqual(calls,Array(2).fill(['/rest/v1/community_storage_projects','/api/community-storage']).flat());
});
test('remote upload reserves actual owner and byte length then finalizes after immutable write',async t => {
  const calls = [];
  Storage_Mock(t,(url,opts) => {
    calls.push(url.pathname);
    if (url.pathname.endsWith('recover_uploads')) return Response.json([]);
    if (url.pathname.endsWith('storage_reserve')) {
      const args = JSON.parse(opts.body);
      assert.equal(args.p_owner,user); assert.equal(args.p_size,4); assert.equal(args.p_project,project);
      return Response.json(id);
    }
    if (url.origin === media) {
      assert.match(url.pathname,new RegExp('^/storage/v1/object/community-assets/' + user + '/'));
      assert.equal(opts.headers['x-upsert'],'false');
      assert.deepEqual([...opts.body],[1,2,3,4]);
      return Response.json({Key:path});
    }
    assert.ok(url.pathname.endsWith('storage_finalize'));
    return Response.json(id);
  });
  const request = Storage_Request(null, { query:'?action=upload&name=art.png',headers:{'Content-Type':'image/png','X-Upload-Size':'4'},body:new Uint8Array([1,2,3,4]) });
  const res = await onRequest({request,env});
  assert.deepEqual(await res.json(),{id});
  assert.equal(calls.length,4);
});
test('incorrect upload size cancels the reservation before contacting the storage provider',async t => {
  const calls = [];
  Storage_Mock(t,(url) => {
    calls.push(url.pathname);
    if (url.pathname.endsWith('recover_uploads')) return Response.json([]);
    if (url.pathname.endsWith('storage_reserve')) return Response.json(id);
    assert.ok(url.pathname.endsWith('storage_cancel'));
    return new Response(null,{status:204});
  });
  const request = Storage_Request(null,{query:'?action=upload&name=small.png',headers:{'Content-Type':'image/png','X-Upload-Size':'2'},body:new Uint8Array(4)});
  assert.equal((await onRequest({request,env})).status,400);
  assert.equal(calls.length,3);
});
test('a stalled request cannot resume writing with an expired upload reservation',async t=>{
  let now=1000, cancelled=false;
  t.mock.method(Date,'now',()=>now);
  Storage_Mock(t,url=>{
    if(url.pathname.endsWith('recover_uploads'))return Response.json([]);
    if(url.pathname.endsWith('storage_reserve'))return Response.json(id);
    assert.ok(url.pathname.endsWith('storage_cancel'));
    cancelled=true;
    return new Response(null,{status:204});
  });
  const request=Storage_Request(null,{query:'?action=upload&name=slow.png',headers:{'Content-Type':'image/png','X-Upload-Size':'4'},body:new Uint8Array(4)});
  const reader=request.body.getReader(),read=reader.read.bind(reader);
  t.mock.method(request.body,'getReader',()=>reader);
  t.mock.method(reader,'read',()=>{now+=3*60*60*1000;return read();});
  const response=await onRequest({request,env});
  assert.equal(response.status,408);
  assert.equal(cancelled,true);
});
test('deleting a published original requires a provider-verified archive and matching project before removal',async t => {
  let copied = false, valid = false, prepared = false, removed = false;
  Storage_Mock(t,(url,opts) => {
    const route = url.pathname;
    if (route.endsWith('community_asset_delete_plan')) {
      assert.equal(opts.headers.Authorization,token);
      return Response.json({ object_path:path, storage_project_id:project, archive_path:archive, mime_type:'image/png', size_bytes:4 });
    }
    if (route.includes('/object/info/')) return copied ? Response.json({ size:valid ? 4 : 9, content_type:'image/png' }) : new Response(null,{status:404});
    if (route.endsWith('/object/copy')) { copied=true; return Response.json({Key:archive}); }
    if (route.endsWith('prepare_library_removal')) {
      assert.equal(JSON.parse(opts.body).p_expected_project,project);
      prepared=true; return Response.json({});
    }
    if (opts.method === 'DELETE') {
      assert.ok(prepared); assert.deepEqual(JSON.parse(opts.body),{prefixes:[path]}); removed=true;return Response.json([]);
    }
    assert.ok(route.endsWith('finish_remote_asset_delete') && removed);
    return new Response(null,{status:204});
  });
  const run = () => onRequest({request:Storage_Request({action:'delete',id}),env});
  assert.equal((await run()).status,409); assert.equal(prepared,false);
  valid = true;
  assert.deepEqual(await (await run()).json(), {deleted:true});
});
test('a copy with mismatching bytes never switches ownership or removes existing objects',async t => {
  let mutations = 0;
  t.mock.method(globalThis,'fetch', async (url,opts) => {
    const {origin, pathname} = new URL(url);
    if (opts.method === 'POST' || opts.method === 'DELETE') mutations++;
    if (pathname.includes('/object/info/')) return Response.json({id,size:4,content_type:'image/png'});
    return new Response(new Uint8Array(origin===media ? [4,3,2,1] : [1,2,3,4]));
  });
  await assert.rejects(Storage_MoveOne(primary,{url:media,key,id:project},{id,owner_id:user,object_path:path,storage_object_id:id,size_bytes:4,mime_type:'image/png'}),/COPY_VERIFICATION_FAILED/);
  assert.equal(mutations,0);
});
