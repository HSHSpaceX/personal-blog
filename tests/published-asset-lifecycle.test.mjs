import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {actors,asActor,createDatabase,modulePath,seedActors} from './helpers/postgres.mjs';
import {createNativeDatabase,nativeConfigured} from './helpers/native-postgres.mjs';
import {desiredSnapshot,Publication_UseProjects,serviceAdapter} from '../scripts/sync-community-public.mjs';
import {fixture} from './fixtures/community-publish/source.mjs';

test('committed immutable media transfers zero bytes on repeated sync, while new revisions still validate bytes',async()=>{
 const f=fixture(),first=await desiredSnapshot(f.rows,f.adapter);
 const previous=new Map(first.snapshot.items.map(item=>[item.id,item]));
 const downloads=f.calls.length;
 const second=await desiredSnapshot(f.rows,f.adapter,previous);
 assert.deepEqual(second.media,[]);
 assert.equal(f.calls.length,downloads);
 assert.deepEqual(second.snapshot,first.snapshot);
 f.rows[0].revision_id=randomUUID();
 const updated=await desiredSnapshot(f.rows,f.adapter,previous);
 assert.equal(updated.media.length,f.rows[0].assets.length);
 assert.equal(f.calls.length-downloads,f.rows[0].assets.length);
});

test('archived sources use their registered private project and existing public URLs survive adding a destination',async()=>{
 const primary={url:'https://main.example.invalid',key:'main-key'};
 const external={id:randomUUID(),kind:'community-assets',url:'https://private.example.invalid',key:'private-key',active:false};
 const destination={id:randomUUID(),kind:'published-media',url:'https://public.example.invalid',key:'public-key',active:true};
 const requests=[];
 const fetchImpl=async(url,options)=>{requests.push([url,options]);return new Response(new Uint8Array([1]));};
 const adapter=serviceAdapter({...primary,fetchImpl});
 const f=fixture(),asset=f.rows[0].assets[0],name='community/'+f.rows[0].id+'/'+f.rows[0].revision_id+'/'+asset.id+'.png';
 const oldURL=adapter.publicURL(name);
 Publication_UseProjects(adapter,[external,destination],primary,fetchImpl);
 assert.equal(adapter.publicURL(name,oldURL),oldURL);
 assert.equal(new URL(adapter.publicURL(name)).origin,destination.url);
 const archive='publication-archive/'+asset.id+'.png';
 await adapter.download(asset.object_path,{...asset,publication_archive_path:archive,storage_project_id:external.id});
 assert.equal(requests[0][0].href,external.url+'/storage/v1/object/community-assets/'+archive);
 assert.equal(requests[0][1].headers.apikey,external.key);
 assert.throws(()=>adapter.download(asset.object_path,{...asset,storage_project_id:destination.id}),/unavailable/);
 asset.publication_archive_path='../elsewhere';
 await assert.rejects(desiredSnapshot(f.rows,adapter),/INVALID_MEDIA/);
 assert.equal(requests.length,1);
});

test('published attachments survive owner removal, keep drafts editable and release quota only after physical deletion',
 {skip:!modulePath&&'Configure isolated PostgreSQL test runtime.'},async()=>{
 const db=await createDatabase();
 const owner=actors.user,call=(id,sql,args=[])=>asActor(db,'authenticated',id,sql,args);
 const one=async(result)=>Object.values((await result).rows[0])[0];
 try{
  await seedActors(db);
  const project=await one(db.query('select public.community_storage_set_project($1,$2,$3)',['community-assets','a'.repeat(20),'x'.repeat(64)]));
  await db.query('select public.community_storage_enable_gateway()');
  for(const source of [null,project]){
   const path=owner+'/'+randomUUID()+'.png';
   const asset=await one(db.query('select public.community_storage_reserve($1,$2,$3,$4,$5,$6)',[owner,source,path,'photo.png','image/png',12]));
   if(!source)await db.query("insert into storage.objects(bucket_id,name,owner_id,metadata) values('community-assets',$1,$2,$3)",[path,owner,{size:12,mimetype:'image/png'}]);
   await db.query('select public.community_storage_finalize($1)',[asset]);
   const body={photos:[{asset_id:asset,caption:'photo'}],description:'gallery'};
   const item=await one(call(owner,'select public.community_create_item($1,$2)',['album','c-'+randomUUID()]));
   const revision=await one(call(owner,'select public.community_save_revision($1,$2,$3)',[item,'Album',body]));
   await assert.rejects(call(owner,'select public.community_asset_delete_plan($1)',[asset]),/草稿/);
   await call(owner,'select public.community_submit_revision($1)',[revision]);
   await call(actors.admin,'select public.community_review_revision($1,$2)',[revision,'approved']);
   await assert.rejects(call(owner,'select public.community_asset_delete_plan($1)',[asset]),/待同步/);
   await db.query('select public.community_publication_result($1,$2,$3,$4)',[item,revision,'published','a'.repeat(40)]);
   await assert.rejects(call(actors.other,'select public.community_asset_delete_plan($1)',[asset]),/找不到/);
   const plan=await one(call(owner,'select public.community_asset_delete_plan($1)',[asset]));
   assert.equal(plan.archive_path,'publication-archive/'+asset+'.png');
   assert.equal(await one(call(owner,"select can_remove from public.community_assets_page() where id=$1",[asset])),true);
   await assert.rejects(call(owner,'select public.community_prepare_library_removal($1,$2,$3,$4)',[owner,asset,plan.archive_path,source]),/permission denied/);
   await assert.rejects(db.query('select public.community_prepare_library_removal($1,$2,null,$3)',[owner,asset,source]),/引用状态/);
   await db.query('select public.community_prepare_library_removal($1,$2,$3,$4)',[owner,asset,plan.archive_path,source]);
   assert.equal((await one(call(owner,'select public.community_asset_delete_plan($1)',[asset]))).archive_path,plan.archive_path);
   assert.equal((await call(owner,'select * from public.community_assets_page() where id=$1',[asset])).rows.length,0);
   assert.equal((await one(call(owner,'select public.community_storage_quota()'))).used_bytes,12);
   if(!source){
    await assert.rejects(db.query('select public.community_finish_remote_asset_delete($1,$2)',[asset,owner]),/still pending/);
    await db.query("delete from storage.objects where bucket_id='community-assets' and name=$1",[path]);
   }
   await db.query('select public.community_finish_remote_asset_delete($1,$2)',[asset,owner]);
   assert.equal((await one(call(owner,'select public.community_storage_quota()'))).used_bytes,0);
   const edit=await one(call(owner,'select public.community_save_revision($1,$2,$3)',[item,'Edited album',body]));
   await call(owner,'select public.community_submit_revision($1)',[edit]);
   await call(actors.admin,'select public.community_review_revision($1,$2)',[edit,'approved']);
   const row=(await one(db.query('select public.community_publication_export()'))).find(row=>row.id===item);
   assert.equal(row.revision_id,edit);
   assert.equal(row.assets[0].publication_archive_path,plan.archive_path);
   assert.equal(row.assets[0].storage_project_id,source);
   const otherItem=await one(call(owner,'select public.community_create_item($1,$2)',['album','c-'+randomUUID()]));
   await assert.rejects(call(owner,'select public.community_save_revision($1,$2,$3)',[otherItem,'Other album',body]),/Asset unavailable/);
  }
 }finally{await db.close();}
});

test('simultaneous prepare retries keep the external archive location and one charged hold',
 {skip:!nativeConfigured&&'Configure isolated native PostgreSQL.'},async()=>{
 const db=await createNativeDatabase();
 try{
  await seedActors(db);
  const owner=actors.user,asset=randomUUID(),path=owner+'/'+randomUUID()+'.png';
  const project=(await db.query('select public.community_storage_set_project($1,$2,$3) id',
   ['community-assets','a'.repeat(20),'x'.repeat(64)])).rows[0].id;
  await db.query('insert into public.user_assets(id,owner_id,object_path,original_name,mime_type,size_bytes,storage_project_id) values($1,$2,$3,$4,$5,12,$6)',
   [asset,owner,path,'image.png','image/png',project]);
  const call=(sql,args)=>asActor(db,'authenticated',owner,sql,args);
  const item=(await call('select public.community_create_item($1,$2) id',['album','gallery'])).rows[0].id;
  await call('select public.community_save_revision($1,$2,$3)',[item,'gallery',{photos:[{asset_id:asset,caption:''}],description:''}]);
  await db.query('insert into public.community_published_asset_history values($1)',[asset]);
  const a=await db.connect(),b=await db.connect();
  const args=[owner,asset,'publication-archive/'+asset+'.png',project];
  const prepare='select public.community_prepare_library_removal($1,$2,$3,$4) plan';
  await a.query('begin');
  await a.query(prepare,args);
  let done=false;
  const retry=b.query(prepare,args).finally(()=>{done=true;});
  await new Promise(resolve=>setTimeout(resolve,70));
  assert.equal(done,false);
  await a.query('commit');
  assert.equal((await retry).rows[0].plan.storage_project_id,project);
  assert.equal((await db.query('select archive_project_id from public.user_assets where id=$1',[asset])).rows[0].archive_project_id,project);
  assert.equal((await db.query('select count(*) from public.community_remote_asset_deletes where asset_id=$1',[asset])).rows[0].count,'1');
 }finally{await db.close();}
});
