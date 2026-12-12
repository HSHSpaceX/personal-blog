import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asActor, actors, createDatabase, modulePath, seedActors } from './helpers/postgres.mjs';
import { createNativeDatabase, nativeConfigured } from './helpers/native-postgres.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { Storage_CleanupOne } from '../scripts/move-community-assets.mjs';

test('a verified original can switch projects once; browser roles cannot read credentials or prepare a move', {skip:!modulePath}, async () => {
  const db = await createDatabase({through:'202612120002_storage_projects.sql',compatible:true,storage:'versioned'});
  try {
    await seedActors(db);
    const original = actors.user + '/aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa.png';
    const object = (await db.query("insert into storage.objects(bucket_id,name,metadata) values('community-assets',$1,$2) returning id",[original,{size:16,mimetype:'image/png'}])).rows[0].id;
    const asset = (await asActor(db,'authenticated',actors.user,'select community_register_asset($1,$2) id',[original,'上图.png'])).rows[0].id;
    const target = (await db.query('select community_storage_set_project($1,$2,$3) id',['community-assets','z'.repeat(20),'ciphertext'.repeat(8)])).rows[0].id;
    const move = 'select community_storage_commit_move($1,$2,$3,$4)';
    const args = [asset,object,target,'a'.repeat(64)];
    for (const actor of [actors.user,actors.admin]) {
      await assert.rejects(asActor(db,'authenticated',actor,'select * from community_storage_projects'),/permission denied/);
      await assert.rejects(asActor(db,'authenticated',actor,move,args),/permission denied/);
    }
    await db.query(move,args);
    const [current] = (await db.query('select storage_object_id,storage_project_id from user_assets where id=$1',[asset])).rows;
    assert.deepEqual(current,{storage_object_id:null,storage_project_id:target});
    assert.equal((await db.query('select count(*) from storage.objects where id=$1',[object])).rows[0].count,1);
    await assert.rejects(db.query(move,args),/changed/);
    await assert.rejects(db.query('select community_storage_finish_move($1,$2)',[asset,object]),/still present/);
    await db.query('delete from storage.objects where id=$1',[object]);
    await db.query('select community_storage_finish_move($1,$2)',[asset,object]);
    assert.ok((await db.query('select cleaned_at from community_storage_moves where asset_id=$1',[asset])).rows[0].cleaned_at);
  } finally { await db.close(); }
});

for(const [name,create,enabled] of [['PGlite',createDatabase,modulePath],['PostgreSQL',createNativeDatabase,nativeConfigured]])
 test(name+' retained source copies cannot be reopened, deleted as orphans, or charged again after removing migrated media',
 {skip:!enabled},async()=>{
  const db=await create({compatible:true,storage:'versioned'});
  const owner=actors.user, actor=(who,sql,args=[])=>asActor(db,'authenticated',who,sql,args);
  const scalar=async result=>Object.values((await result).rows[0])[0];
  const used=async()=>(await scalar(actor(owner,'select community_storage_quota()'))).used_bytes;
  try{
    await seedActors(db);
    const project=await scalar(db.query("select community_storage_set_project('community-assets',$1,$2)",['a'.repeat(20),'x'.repeat(64)]));
    await db.query('select community_storage_enable_gateway()');
    for(const publish of [false,true]){
      const path=owner+'/'+randomUUID()+'.png';
      const object=await scalar(db.query("insert into storage.objects(bucket_id,name,metadata) values('community-assets',$1,$2) returning id",
        [path,{size:12,mimetype:'image/png'}]));
      const asset=await scalar(actor(owner,'select community_register_asset($1,$2)',[path,'photo.png']));
      if(publish){
        const item=await scalar(actor(owner,"select community_create_item('album',$1)",['c-'+randomUUID()]));
        const revision=await scalar(actor(owner,'select community_save_revision($1,$2,$3)',
          [item,'photo',{photos:[{asset_id:asset}]}]));
        await actor(owner,'select community_submit_revision($1)',[revision]);
        await actor(actors.admin,"select community_review_revision($1,'approved')",[revision]);
        await db.query("select community_publication_result($1,$2,'published',$3)",[item,revision,'a'.repeat(40)]);
      }
      await db.query('select community_storage_commit_move($1,$2,$3,$4)',[asset,object,project,'a'.repeat(64)]);
      const plan=()=>scalar(db.query('select community_storage_cleanup_target($1,$2)',[asset,object]));
      assert.deepEqual(await plan(),{kind:'live',path});
      assert.equal(await used(),12);
      assert.equal((await actor(owner,'select id from storage.objects where id=$1',[object])).rows.length,0);
      assert.equal((await actor(owner,'delete from storage.objects where id=$1 returning id',[object])).rows.length,0);
      await assert.rejects(actor(owner,'select community_prepare_orphan_delete($1)',[object]),/unavailable/);
      await assert.rejects(actor(actors.admin,'select community_storage_cleanup_target($1,$2)',[asset,object]),/permission denied/);
      if(!publish){
        await db.exec('begin');
        await db.query('delete from user_assets where id=$1',[asset]);
        await assert.rejects(plan(),/MOVED_POINTER_CHANGED/);
        await db.exec('rollback');
      }
      const archive=publish?'publication-archive/'+asset+'.png':null;
      await db.query('select community_prepare_library_removal($1,$2,$3,$4)',[owner,asset,archive,project]);
      assert.deepEqual(await plan(),publish?{kind:'archive',path:archive}:{kind:'deleted',path});
      assert.equal(await used(),12,'only the pending remote removal is charged');
      await db.query('select community_finish_remote_asset_delete($1,$2)',[asset,owner]);
      assert.equal(await used(),0,'the old primary backup is still present');
      assert.deepEqual((await actor(owner,'select * from community_orphan_assets()')).rows,[]);
      await assert.rejects(actor(owner,'select community_register_asset($1,$2)',[path,'again.png']),/reserved|unavailable/i);
      await db.query('delete from storage.objects where id=$1',[object]);
      await db.query('select community_storage_finish_move($1,$2)',[asset,object]);
    }
  }finally{await db.close();}
});

test('cleanup verifies the authorized source or publication archive at its exact path before removing a retained source',async()=>{
  const primary={url:'https://primary.invalid',key:'source-fixture'};
  const destination={id:randomUUID(),url:'https://target.invalid',key:'target-fixture'};
  const path=actors.user+'/'+randomUUID()+'.png', id=randomUUID(), object=randomUUID();
  const bytes=new Uint8Array([8,4,2]);
  const receipt={asset_id:id,source_object_id:object,storage_project_id:destination.id,object_path:path,
    sha256:createHash('sha256').update(bytes).digest('hex')};
  const archive='publication-archive/'+id+'.png',originalFetch=globalThis.fetch;
  try{
    for(const [kind,verifyPath,corrupt] of [['live',path,false],['deleted',path,false],['archive',archive,false],['archive',archive,true],['live','elsewhere',false]]){
      const reads=[];let removed=false,finished=false;
      globalThis.fetch=async(url,options)=>{
        const {origin,pathname}=new URL(url);
        if(pathname.includes('/object/info/'))return Response.json({id:object});
        if(pathname.endsWith('/community_storage_cleanup_target'))return Response.json({kind,path:verifyPath});
        if(pathname.includes('/object/authenticated/')){reads.push(String(url));return new Response(corrupt?new Uint8Array([1]):bytes);}
        if(options.method==='DELETE'){assert.equal(origin,primary.url);removed=true;return Response.json([]);}
        if(pathname.endsWith('/community_storage_finish_move')){finished=true;return Response.json(null);}
        assert.fail('Unexpected call to '+pathname);
      };
      if(corrupt||verifyPath==='elsewhere'){
        await assert.rejects(Storage_CleanupOne(primary,destination,receipt),/COPY_VERIFICATION_FAILED|INVALID_MOVE_RECEIPT/);
        assert.equal(removed,false);assert.equal(finished,false);
      }else{
        await Storage_CleanupOne(primary,destination,receipt);
        assert.deepEqual(reads,[(kind==='deleted'?primary:destination).url+'/storage/v1/object/authenticated/community-assets/'+verifyPath]);
        assert.equal(removed,true);assert.equal(finished,true);
      }
    }
  }finally{globalThis.fetch=originalFetch;}
});
