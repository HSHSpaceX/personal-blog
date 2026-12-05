import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createDatabase,asActor,actors,seedActors,modulePath} from './helpers/postgres.mjs';

test('the publisher exports the saved time of only the current approved album edit', {skip:!modulePath}, async()=>{
 const db=await createDatabase({through:'202612050001_sync_requests.sql'});
 try{
  await seedActors(db);
  const actor=actors.admin;
  const run=(expression,args)=>asActor(db,'authenticated',actor,'select '+expression+' result',args);
  const value=async(expression,args)=>(await run(expression,args)).rows[0].result;
  const path=actor+'/'+randomUUID()+'.png';
  await asActor(db,'authenticated',actor,"insert into storage.objects(bucket_id,name,metadata) values('community-assets',$1,'{\"mimetype\":\"image/png\",\"size\":12}')",[path]);
  const asset=await value("community_register_asset($1,'photo.png')",[path]);
  const body={photos:[{asset_id:asset}]};
  const firstRevision=await value("community_create_draft('album','album-edit-date','首个版本',$1)",[body]);
  await value('community_submit_revision($1)',[firstRevision]);
  const read=async()=>{
   await db.exec('begin; set local role service_role;');
   try{const rows=(await db.query('select community_publication_export() result')).rows[0].result;return rows.find(row=>row.slug==='album-edit-date');}
   finally{await db.exec('rollback');}
  };
  const first=await read();
  assert.equal(first.revision_id,firstRevision);
  assert.equal(Object.hasOwn(first,'album_edited_at'),false);
  const editedRevision=await value("community_save_revision($1,'编辑稿',$2)",[first.id,body]);
  const savedAt=(await db.query('select created_at::text value from public.content_revisions where id=$1',[editedRevision])).rows[0].value;
  assert.deepEqual(await read(),first,'a private saved revision does not affect public metadata');
  await value('community_submit_revision($1)',[editedRevision]);
  const edited=await read();
  assert.equal(edited.revision_id,editedRevision);
  assert.equal(edited.published_at,first.published_at);
  assert.equal(Date.parse(edited.album_edited_at),Date.parse(savedAt));
  await assert.rejects(run('community_publication_export()'),/permission denied/);
 }finally{await db.close();}
});
