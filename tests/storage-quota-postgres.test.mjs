import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createDatabase,asActor,seedActors,actors,modulePath} from './helpers/postgres.mjs';
import {createNativeDatabase,nativeConfigured} from './helpers/native-postgres.mjs';

const migration='202612120003_storage_quota.sql';
const {user,other,admin}=actors;
const ownedPath=(owner=user)=>owner+'/'+randomUUID()+'.png';
const quota=(db,owner)=>asActor(db,'authenticated',owner,'select community_storage_quota() q').then(result=>result.rows[0].q);
const reserve='select community_storage_reserve($1,$2,$3,$4,$5,$6) id';
const args=(owner,project,path,size)=>[owner,project,path,'photo.png','image/png',size];
async function service(db,sql,params=[]){
 await db.exec('begin;set local role service_role');
 try{
  const result=await db.query(sql,params);
  await db.exec('commit');
  return result.rows;
 }catch(error){await db.exec('rollback');throw error;}
}

test('Account storage counts historical originals and orphans, charges remote and local uploads once, and recovers abandoned writes',{skip:!modulePath},async()=>{
 const db=await createDatabase({through:migration,compatible:true,storage:'versioned'});
 try{
  await seedActors(db);
  const retained=ownedPath();
  const insertObject=(path,size,extra={})=>db.query(
   'insert into storage.objects(bucket_id,name,metadata,version,is_delete_marker,archived_at) values($1,$2,$3,$4,$5,$6)',
   [extra.bucket||'community-assets',path,{mimetype:'image/png',size},randomUUID(),!!extra.marker,extra.archived?'2020-01-01':null]);
  assert.equal((await quota(db,user)).enabled,false);
  await assert.rejects(service(db,reserve,args(user,null,retained,1)),/STORAGE_GATEWAY_DISABLED/);
  await asActor(db,'authenticated',user,"insert into storage.objects(bucket_id,name,metadata) values('community-assets',$1,$2)",
   [retained,{mimetype:'image/png',size:1200000}]);
  await asActor(db,'authenticated',user,'select community_register_asset($1,$2)',[retained,'before-quota.png']);
  await assert.rejects(asActor(db,'authenticated',admin,'select community_storage_enable_gateway()'),/permission denied/);
  await service(db,'select community_storage_enable_gateway()');
  await service(db,'select community_storage_enable_gateway()');
  await insertObject(ownedPath(),300000);
  await insertObject(ownedPath(),2000000,{archived:true});
  await insertObject(ownedPath(),3000000,{marker:true});
  await insertObject(ownedPath(),99999,{bucket:'published-media'});
  await insertObject(ownedPath(other),31000000);
  assert.deepEqual(await quota(db,user),{used_bytes:1500000,reserved_bytes:0,limit_bytes:30000000,enabled:true});
  assert.equal((await quota(db,other)).used_bytes,31000000);
  await assert.rejects(service(db,reserve,args(other,null,ownedPath(other),1)),/STORAGE_QUOTA_EXCEEDED/);
  await assert.rejects(asActor(db,'anon',null,'select community_storage_quota()'),/permission denied/);
  for(const id of [user,other,admin]){
   await assert.rejects(asActor(db,'authenticated',id,reserve,args(id,null,ownedPath(id),1)),/permission denied/);
   await assert.rejects(asActor(db,'authenticated',id,'select * from community_storage_usage($1)',[user]),/permission denied/);
   await assert.rejects(asActor(db,'authenticated',id,"insert into storage.objects(bucket_id,name,metadata) values('community-assets',$1,$2)",
    [ownedPath(id),{mimetype:'image/png',size:1}]),/row-level security/);
  }
  const local=ownedPath();
  const [{id}]=await service(db,reserve,args(user,null,local,5000000));
  assert.deepEqual(await quota(db,user),{used_bytes:1500000,reserved_bytes:5000000,limit_bytes:30000000,enabled:true});
  await insertObject(local,5000000);
  assert.deepEqual(await quota(db,user),{used_bytes:6500000,reserved_bytes:0,limit_bytes:30000000,enabled:true});
  for(let attempt=0;attempt<2;attempt++)
   assert.equal((await service(db,'select community_storage_finalize($1) id',[id]))[0].id,id);

  const [{id:project}]=await service(db,'select community_storage_set_project($1,$2,$3) id',
   ['community-assets','a'.repeat(20),'sealed-fixture'.repeat(6)]);
  const [{id:external}]=await service(db,reserve,args(user,project,ownedPath(),23500000));
  await assert.rejects(service(db,reserve,args(user,project,ownedPath(),1)),/STORAGE_QUOTA_EXCEEDED/);
  await service(db,'select community_storage_finalize($1)',[external]);
  assert.deepEqual(await quota(db,user),{used_bytes:30000000,reserved_bytes:0,limit_bytes:30000000,enabled:true});
  await db.query('delete from user_assets where id=$1',[external]);
  await assert.rejects(service(db,reserve,args(user,project,ownedPath(),30000001)),/STORAGE_QUOTA_EXCEEDED/);
  const stalePath=ownedPath();
  const [{id:stale}]=await service(db,reserve,args(user,project,stalePath,23500000));
  await db.query("update community_upload_reservations set recover_after=now()-interval '1 second' where id=$1",[stale]);
  assert.deepEqual(await service(db,'select * from community_storage_recover_uploads($1)',[other]),[]);
  assert.deepEqual(await service(db,'select * from community_storage_recover_uploads($1)',[user]),
   [{reservation_id:stale,storage_project_id:project,object_path:stalePath}]);
  await assert.rejects(service(db,'select community_storage_finalize($1)',[stale]),/reclaimed/);
  assert.equal((await quota(db,user)).reserved_bytes,23500000,'abandoned remote bytes remain charged until confirmed removed');
  await service(db,'select community_storage_cancel($1)',[stale]);
  assert.equal((await quota(db,user)).reserved_bytes,0);
 }finally{await db.close();}
});

test('Concurrent 20 MB reservations for one account serialize on native PostgreSQL',{skip:!nativeConfigured},async()=>{
 const db=await createNativeDatabase({through:migration});
 try{
  await seedActors(db);
  await service(db,'select community_storage_enable_gateway()');
  const first=await db.connect(), second=await db.connect();
  for(const conn of [first,second])await conn.query("begin;set local role service_role;set local statement_timeout='8s'");
  const firstId=(await first.query(reserve,args(user,null,ownedPath(),20000000))).rows[0].id;
  const pid=(await second.query('select pg_backend_pid() pid')).rows[0].pid;
  const contender=second.query(reserve,args(user,null,ownedPath(),20000000)).then(()=>null,error=>error);
  let waiting=false;
  for(let i=0;i<80;i++){
   waiting=(await db.query("select wait_event_type='Lock' as waiting from pg_stat_activity where pid=$1",[pid])).rows[0]?.waiting;
   if(waiting)break;
   await new Promise(resolve=>setTimeout(resolve,20));
  }
  assert.ok(waiting);
  await first.query('commit');
  assert.match((await contender)?.message||'',/STORAGE_QUOTA_EXCEEDED/);
  await second.query('rollback');
  assert.equal((await quota(db,user)).reserved_bytes,20000000);
  await service(db,'select community_storage_cancel($1)',[firstId]);
  await service(db,reserve,args(user,null,ownedPath(),30000000));
  assert.equal((await quota(db,user)).reserved_bytes,30000000);
 }finally{await db.close();}
});
