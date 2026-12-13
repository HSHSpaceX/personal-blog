import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Storage_Stage } from '../scripts/move-community-assets.mjs';

const primary = { url:'https://hscqeswnscnvkdthhlfp.supabase.co', key:'primary-fixture' };
const remote = { url:'https://tbxutzkjiaqairsixtkg.supabase.co', key:'remote-fixture' };
const owner = '11111111-1111-4111-a111-111111111111';
const ids = ['22222222-2222-4222-a222-222222222222','33333333-3333-4333-a333-333333333333'];
const originals = ids.map((id,index) => ({
  id, owner_id:owner, object_path:owner + '/' + id + '.png', storage_object_id:id,
  mime_type:'image/png', size_bytes:index + 2
}));

test('staging requires a live target access assertion before copying any private data',async t => {
  const mock = t.mock.method(globalThis,'fetch',async (url,opts) => {
    assert.equal(String(url),remote.url + '/rest/v1/rpc/blog_media_private_access_ready');
    assert.equal(opts.headers.apikey,remote.key);
    return Response.json(false);
  });
  await assert.rejects(Storage_Stage(primary,remote),/VERIFY_BLOG_MEDIA_PRIVATE_STORAGE_POLICY/);
  assert.equal(mock.mock.callCount(),1);
});
test('staging paginates owner-registered originals and rechecks existing immutable bytes on a second run',async t => {
  const staged = new Map();
  let privateBucket = false, writes = 0;
  t.mock.method(globalThis,'fetch',async (url,opts) => {
    const endpoint = new URL(url);
    const route = endpoint.pathname;
    // Bucket verification shares the Pages transport. The CLI uses native fetch.
    assert.equal(opts.redirect,route.startsWith('/storage/v1/bucket')?'manual':'error');
    if(endpoint.origin === primary.url) {
      assert.equal(opts.headers.apikey,primary.key);
      assert.equal(opts.method,undefined,'source only receives read requests');
      if(route === '/rest/v1/user_assets'){
        assert.equal(endpoint.searchParams.get('library_removed'),'is.false');
        assert.equal(endpoint.searchParams.get('storage_project_id'),'is.null');
        assert.equal(endpoint.searchParams.get('storage_object_id'),'not.is.null');
        assert.equal(endpoint.searchParams.get('order'),'id');
        const after = (endpoint.searchParams.get('id') || '').replace(/^gt\./,'');
        return Response.json(originals.filter(a=>a.id>after).slice(0,1));
      }
    } else {
      assert.equal(endpoint.origin,remote.url);
      assert.equal(opts.headers.apikey,remote.key);
      if(route.endsWith('/rpc/blog_media_private_access_ready')) return Response.json(true);
      if(route.endsWith('/bucket/community-assets')) return privateBucket?Response.json({id:'community-assets',public:false}):Response.json({message:'Bucket not found'},{status:404});
      if(route.endsWith('/bucket')){
        assert.equal(JSON.parse(opts.body).public,false);
        privateBucket = true;return Response.json({});
      }
    }
    const asset = originals.find(row=>route.endsWith('/' + row.object_path));
    assert.ok(asset,'only source-registered paths are accessible');
    const bytes = Uint8Array.from({length:asset.size_bytes},(_,i)=>i);
    const local = endpoint.origin === primary.url;
    if(route.includes('/object/info/')){
      if(!local && !staged.has(asset.id))return Response.json({message:'Object not found'},{status:400});
      return Response.json({id:asset.storage_object_id,size:asset.size_bytes,content_type:asset.mime_type});
    }
    if(opts.method==='POST') {
      assert.equal(local,false);assert.equal(opts.headers['x-upsert'],'false');assert.equal(staged.has(asset.id),false);
      staged.set(asset.id,opts.body);writes++;return Response.json({});
    }
    assert.equal(opts.method,undefined);assert.ok(route.includes('/object/authenticated/'));
    return new Response(local ? bytes : staged.get(asset.id));
  });
  const expected = {count:2,bytes:5};
  assert.deepEqual(await Storage_Stage(primary,remote),expected);
  assert.deepEqual(await Storage_Stage(primary,remote),expected);
  assert.equal(writes,2);
  staged.set(ids[1],new Uint8Array(3).fill(8));
  await assert.rejects(Storage_Stage(primary,remote),/COPY_VERIFICATION_FAILED/);
  assert.equal(writes,2);
});
test('secondary operator SQL restricts private originals and leaves existing public media policies usable', {skip:!process.env.PGLITE_MODULE}, async () => {
  const {PGlite} = await import(process.env.PGLITE_MODULE);
  const db = new PGlite();
  try {
    const script = await readFile(new URL('../supabase/blog-media-private-access.sql',import.meta.url),'utf8');
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
      create schema storage; grant usage on schema storage to anon,authenticated,service_role;
      create table storage.objects(id int,bucket_id text); alter table storage.objects enable row level security;
      grant select,insert,update,delete on storage.objects to anon,authenticated,service_role;
      create policy existing_custom on storage.objects for all to anon,authenticated using(true) with check(true);
      insert into storage.objects values(1,'community-assets'),(2,'published-media');`);
    await db.exec(script);
    await db.exec(script);
    const check = async () => (await db.query('select public.blog_media_private_access_ready() as ok')).rows[0].ok;
    assert.ok(await check());
    await db.exec('set role service_role');
    assert.ok(await check());
    assert.equal((await db.query('select count(*) as n from storage.objects')).rows[0].n,2);
    for(const role of ['anon','authenticated']){
      await db.exec('reset role;set role '+role);
      await assert.rejects(check(),/permission denied/);
      assert.deepEqual((await db.query('select id from storage.objects order by id')).rows,[{id:2}]);
      await assert.rejects(db.query("insert into storage.objects values(3,'community-assets')"),/row-level security/);
      assert.equal((await db.query("delete from storage.objects where id=1 returning id")).rows.length,0);
    }
    await db.exec('reset role;drop policy blog_media_community_assets_service_only on storage.objects');
    assert.equal(await check(),false);
    await db.exec('drop policy existing_custom on storage.objects');
    assert.ok(await check());
  } finally { await db.close(); }
});
