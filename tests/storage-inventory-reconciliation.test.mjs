import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Storage_Verify } from '../scripts/move-community-assets.mjs';

const primary = { url:'https://primary.invalid',key:'main-fixture' };
const destination = { url:'https://media.invalid',key:'media-fixture' };
const uuid = n => '00000000-0000-4000-8000-' + String(n).padStart(12,'0');
const target = uuid(100);
const name = i => uuid(90) + '/' + uuid(i) + '.png';
const archive = i => 'publication-archive/' + uuid(i) + '.png';
const local = i => ({id:uuid(i),object_path:name(i),storage_object_id:uuid(500+i),storage_project_id:null,library_removed:false,archive_project_id:null,size_bytes:i,mime_type:'image/png'});
const routed = i => ({...local(i),storage_object_id:null,storage_project_id:target});
const archived = i => ({...local(i),library_removed:true,storage_object_id:null,publication_archive_path:archive(i),archive_project_id:target});
const pending = i => ({asset_id:uuid(i),object_path:name(i),storage_project_id:target,size_bytes:i,mime_type:'image/png'});
const obj = (path,size) => ({name:path,id:uuid(size + 500),metadata:{size,mimetype:'image/png'}});

function Inventory_Fixture(t,{assets=[],deletes=[],objects=[],targetProject=target,afterAssets=assets}) {
  let scans=0;
  t.mock.method(globalThis,'fetch',async (url,opts) => {
    const endpoint = new URL(url), route = endpoint.pathname;
    assert.equal(opts.redirect,'error');
    if (endpoint.origin===primary.url) {
      assert.equal(opts.method,undefined);
      assert.equal(opts.headers.apikey,primary.key);
      if(route.endsWith('/community_storage_projects')){
        scans++;return Response.json(targetProject?[{id:targetProject}]:[]);
      }
      const key = route.endsWith('/user_assets') ? 'id' : 'asset_id';
      assert.ok(route.endsWith('/user_assets') || route.endsWith('/community_remote_asset_deletes'));
      const data = key==='id' ? (scans===1?assets:afterAssets) : deletes;
      const after = (endpoint.searchParams.get(key)||'').replace(/^gt\./,'');
      return Response.json(data.filter(row=>row[key]>after).slice(0,2));
    }
    assert.equal(endpoint.origin,destination.url);
    assert.equal(opts.headers.apikey,destination.key);
    if (route.endsWith('/blog_media_private_access_ready')) return Response.json(true);
    if (route.endsWith('/bucket/community-assets')) {
      assert.equal(opts.method,undefined);return Response.json({id:'community-assets',public:false});
    }
    assert.equal(route,'/storage/v1/object/list-v2/community-assets');
    const {cursor,with_delimiter} = JSON.parse(opts.body);
    assert.equal(with_delimiter,false);
    const offset=Number(cursor)||0;
    return Response.json({folders:[],objects:objects.slice(offset,offset+2),hasNext:objects.length>offset+2,nextCursor:String(offset+2)});
  });
}

test('verify accounts for primary-staged originals before project registration without changing either project',async t => {
  Inventory_Fixture(t,{targetProject:null,assets:[local(1),local(2)],objects:[obj(name(1),1),obj(name(2),2)]});
  const report = await Storage_Verify(primary,destination);
  assert.equal(report.status,'MATCHED');
  assert.deepEqual(report.counts.staged,{objects:2,bytes:3});
  assert.equal(report.counts.routed.objects,0);
  assert.ok(!JSON.stringify(report).includes(uuid(90)));
});
test('verify identifies routed and archived bytes and reports stable unowned, wrong-size and absent objects as incomplete',async t => {
  Inventory_Fixture(t,{assets:[local(1),routed(2),archived(3),local(4),routed(5),archived(6)],
    deletes:[pending(7)],objects:[obj(name(1),1),obj(name(2),2),obj(archive(3),3),obj(name(5),8),obj(name(7),7),obj(name(8),9)]});
  const {status,counts} = await Storage_Verify(primary,destination);
  assert.equal(status,'INCOMPLETE'); assert.deepEqual(counts.destination,{objects:6,bytes:30});
  for(const [key,bytes] of Object.entries({staged:1,routed:2,archived:3,missingStaged:4,missingArchived:6,mismatched:8,pendingDeletion:7,unattributed:9})){
    assert.deepEqual(counts[key],{objects:1,bytes});
  }
});
test('a known pending deletion remains in progress even after the provider has removed the bytes',async t => {
  Inventory_Fixture(t,{deletes:[pending(4)]});
  const {status,counts} = await Storage_Verify(primary,destination);
  assert.equal(status,'PENDING_DELETION');
  assert.deepEqual(counts.pendingLedger,{objects:1,bytes:4});
  assert.equal(counts.pendingDeletion.objects,0);
});
test('verify requests another observation when main registrations change during the target listing',async t => {
  Inventory_Fixture(t,{assets:[local(1)],objects:[obj(name(1),1)],afterAssets:[routed(1)]});
  assert.equal((await Storage_Verify(primary,destination)).status,'RETRY_CONCURRENT_CHANGE');
});
