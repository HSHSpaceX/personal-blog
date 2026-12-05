import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createDatabase,asActor,actors,seedActors,modulePath} from './helpers/postgres.mjs';
import {createNativeDatabase,nativeConfigured} from './helpers/native-postgres.mjs';

const {user,other,admin}=actors;
const previous='202612030002_site_visits.sql';
const migration='202612050001_sync_requests.sql';
const siteSettings={siteName:'测试博客',introTitle:'简介',introText:'首屏文案',aboutTitle:'关于',
 aboutText:'测试关于页',contactEmail:'owner@example.invalid',aboutDocument:{version:1,blocks:[]}};
const run=(db,actor,sql,args=[])=>asActor(db,actor?'authenticated':'anon',actor,sql,args);
async function result(db,actor,expression,args=[]){
 return (await run(db,actor,'select '+expression+' result',args)).rows[0].result;
}
const claim=(db,actor)=>result(db,actor,'community_claim_sync_request()');
const siteSave=(db,actor)=>result(db,actor,'community_save_site_settings($1)',[siteSettings]);
const submit=(db,actor,revision)=>run(db,actor,'select community_submit_revision($1)',[revision]);
const approve=(db,revision)=>run(db,admin,"select community_review_revision($1,'approved',null)",[revision]);
async function draft(db,author,slug,kind='article'){
 const revision=await result(db,author,"community_create_draft($1,$2,'测试作品',$3)",[kind,slug,{text:'正文'}]);
 const item=(await db.query('select item_id from public.content_revisions where id=$1',[revision])).rows[0].item_id;
 return {item,revision};
}

test('the narrow sync outbox follows committed public changes, is actor-bound and expires safely',{skip:!modulePath},async()=>{
 const db=await createDatabase({through:previous});
 try{
  await seedActors(db);
  const existing=await draft(db,admin,'previously-public');
  await submit(db,admin,existing.revision);
  await db.exec(await readFile(new URL('../supabase/migrations/'+migration,import.meta.url),'utf8'));
  assert.equal(await claim(db,admin),false);
  await assert.rejects(claim(db,null),/permission denied/);
  for(const actor of [null,user,other,admin]){
   await assert.rejects(run(db,actor,'select * from community_sync_requests'),/permission denied/);
   await assert.rejects(run(db,actor,'delete from community_sync_requests'),/permission denied/);
   await assert.rejects(run(db,actor,'select community_queue_sync_request()'),/permission denied/);
  }
  assert.equal((await asActor(db,'authenticated',null,'select community_claim_sync_request() claimed')).rows[0].claimed,false);
  await assert.rejects(run(db,user,'select community_claim_sync_request($1::uuid)',[admin]),/does not exist/);

  const privateDraft=await draft(db,user,'delete-private');
  await run(db,user,'select community_delete_draft($1,$2)',[privateDraft.item,privateDraft.revision]);
  assert.equal(await claim(db,user),false);

  const article=await draft(db,user,'new-public');
  await submit(db,user,article.revision);
  assert.equal(await claim(db,user),false,'ordinary pending submission is still private');
  assert.equal(await claim(db,admin),false);
  await approve(db,article.revision);
  assert.equal(await claim(db,user),false,'publication is enqueued for the reviewer who performed it');
  await run(db,admin,'select community_set_featured($1,true)',[article.item]);
  assert.equal((await db.query('select count(*) n from public.community_sync_requests')).rows[0].n,1);
  assert.equal(await claim(db,admin),true);
  assert.equal(await claim(db,admin),false);
  await run(db,admin,'select community_set_featured($1,true)',[article.item]);
  assert.equal(await claim(db,admin),false,'unchanged featured state does not enqueue');
  await run(db,admin,'select community_set_featured($1,false)',[article.item]);
  assert.equal(await claim(db,admin),true);

  // A service-side export or owner maintenance without a verified user does not queue a browser dispatch.
  await db.query('update public.content_items set featured=true where id=$1',[article.item]);
  assert.equal((await db.query('select count(*) n from public.community_sync_requests')).rows[0].n,0);
  const request=await result(db,user,"community_request_deletion($1,'请求公开下架')",[article.item]);
  assert.equal(await claim(db,other),false);
  assert.equal(await claim(db,admin),false);
  assert.equal(await claim(db,user),true);
  assert.equal(await result(db,user,"community_request_deletion($1,'请求公开下架')",[article.item]),request);
  assert.equal(await claim(db,user),false,'request retries do not mint a new dispatch');
  assert.equal((await db.query('select published_revision_id from content_items where id=$1',[article.item])).rows[0].published_revision_id,article.revision);
  await run(db,admin,"select community_review_deletion($1,'rejected','请保留')",[request]);
  assert.equal(await claim(db,admin),false,'denying removal does not mutate the public revision');
  const nextRequest=await result(db,user,"community_request_deletion($1,'重新申请')",[article.item]);
  assert.equal(await claim(db,user),true);
  await run(db,admin,"select community_review_deletion($1,'approved',null)",[nextRequest]);
  assert.equal(await claim(db,admin),true);
  assert.equal(await claim(db,user),false);
  assert.equal((await db.query('select published_revision_id from content_items where id=$1',[article.item])).rows[0].published_revision_id,null);

  // An inaccurate or invalid update cannot leave behind an independent queue entry.
  await assert.rejects(siteSave(db,user),/Admin required/);
  assert.equal(await claim(db,user),false);
  await db.exec('begin; set local role authenticated;');
  try{
   await db.query("select set_config('request.jwt.claim.sub',$1,true)",[admin]);
   await db.query('select public.community_save_site_settings($1)',[siteSettings]);
  }finally{await db.exec('rollback');}
  assert.equal(await claim(db,admin),false);
  await siteSave(db,admin);
  assert.equal(await claim(db,admin),true);
  await siteSave(db,admin);
  await db.query("update public.community_sync_requests set requested_at=now()-interval '11 minutes' where user_id=$1",[admin]);
  assert.equal(await claim(db,admin),false);
  assert.equal((await db.query('select count(*) n from public.community_sync_requests')).rows[0].n,0);
 }finally{await db.close();}
});

test('two native PostgreSQL connections can only consume the same sync outbox row once',{skip:!nativeConfigured},async()=>{
 const db=await createNativeDatabase({through:migration});
 try{
  await seedActors(db);
  await siteSave(db,admin);
  const clients=(await Promise.all([db.connect(),db.connect()])).map(client=>{
   const query=client.query.bind(client);
   return {exec:query,query};
  });
  const claimed=await Promise.all(clients.map(client=>claim(client,admin)));
  assert.deepEqual(claimed.sort(),[false,true]);
  assert.equal(await claim(db,admin),false);
 }finally{await db.close();}
});
