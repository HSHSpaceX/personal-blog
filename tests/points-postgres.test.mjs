import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createDatabase,asActor,actors,seedActors,modulePath} from './helpers/postgres.mjs';
import {createNativeDatabase,nativeConfigured} from './helpers/native-postgres.mjs';

const {user,other,admin,admin2}=actors;
const migration='202612030001_shiguang_points.sql';
const recipientName='Named_Writer';
const reason='认可这份公开贡献';
const run=(db,actor,sql,args=[])=>asActor(db,actor?'authenticated':'anon',actor,sql,args);
async function result(db,actor,expression,args=[]){
 return (await run(db,actor,'select '+expression+' result',args)).rows[0].result;
}
const grant=(db,actor,kind,target,amount=1,why=reason,request=randomUUID())=>
 result(db,actor,'community_grant_points($1,$2,$3,$4,$5)',[kind,target,amount,why,request]);
const points=(db,kind,id,entry)=>
 result(db,null,'community_target_points($1,$2,$3,$4)',[kind,id,entry?.created_at||null,entry?.id||null]);
const sent=(db,actor,entry)=>result(db,actor,'community_points_sent($1,$2)',[entry?.created_at||null,entry?.id||null]);
const coinBalance=async(db,actor)=>Number(await result(db,actor,'community_coin_balance()'));
const facts=(db,username)=>result(db,null,'community_profile_facts(p_username=>$1)',[username]);

async function publication(db,author,slug,{publish=true,kind='article',body={text:'测试正文'}}={}){
 const revision=await result(db,author,"community_create_draft($1,$2,'测试作品',$3)",[kind,slug,body]);
 const item=(await db.query('select item_id from public.content_revisions where id=$1',[revision])).rows[0].item_id;
 if(publish){
  await run(db,author,'select community_submit_revision($1)',[revision]);
  if(author!==admin)await run(db,admin,"select community_review_revision($1,'approved',null)",[revision]);
 }
 return item;
}

test('points migration preserves existing coin awards, enforces authority and credits each earned level once', {skip:!modulePath}, async()=>{
 const db=await createDatabase({through:'202612010002_coin_statement.sql'});
 try{
  await seedActors(db);
  await db.query('update public.profiles set username=$2 where id=$1',[user,recipientName]);
  await publication(db,user,'existing-level');
  assert.equal(await coinBalance(db,user),10);
  await db.exec(await readFile(new URL('../supabase/migrations/'+migration,import.meta.url),'utf8'));
  assert.equal(await coinBalance(db,user),10);
  for(const actor of [null,user,other,admin,admin2]){
   await assert.rejects(run(db,actor,'select * from community_point_grants'),/permission denied/);
   await assert.rejects(run(db,actor,'select community_point_total($1)',[user]),/permission denied/);
   await assert.rejects(run(db,actor,'select community_point_account_level($1)',[user]),/permission denied/);
  }
  await assert.rejects(grant(db,null,'username',recipientName),/permission denied/);
  await assert.rejects(grant(db,user,'username',recipientName),/仅管理员/);
  await assert.rejects(sent(db,user),/仅管理员/);
  await assert.rejects(grant(db,admin,'username',recipientName.toLowerCase()),/找不到此用户名/);
  await assert.rejects(grant(db,admin,'username',recipientName,0),/1–100/);
  await assert.rejects(grant(db,admin,'username',recipientName,1,' \n\t '),/理由/);

  // A failed notification rolls back both ledgers and all associated level rewards.
  await db.exec(`create function public.fixture_points_failure() returns trigger language plpgsql as
   $$begin raise exception 'fixture notification failure';end$$;
   create trigger fixture_points_failure before insert on public.notifications
   for each row when (new.type='points_granted') execute function public.fixture_points_failure();`);
  const request=randomUUID();
  await assert.rejects(grant(db,admin,'username',recipientName,1,reason,request),/fixture notification failure/);
  assert.equal(await coinBalance(db,user),10);
  assert.equal((await facts(db,recipientName)).points,0);
  await db.exec('drop trigger fixture_points_failure on public.notifications;drop function public.fixture_points_failure();');
  const first=await grant(db,admin,'username',recipientName,1,reason,request);
  assert.deepEqual(await grant(db,admin,'username',recipientName,1,reason,request),first);
  await assert.rejects(grant(db,admin,'username',recipientName,2,reason,request),/内容已变化/);
  assert.equal(first.level,4);
  assert.equal(await coinBalance(db,user),100);
  for(const [total,level,coins] of [[2,5,150],[3,6,210],[4,6,210],[5,7,280]]){
   const receipt=await grant(db,total===2?admin2:admin,'username',recipientName);
   assert.equal(receipt.points,total);
   assert.equal(receipt.level,level);
   assert.equal(await coinBalance(db,user),coins);
  }
  const self=(await db.query('select username from profiles where id=$1',[admin])).rows[0].username;
  assert.equal((await grant(db,admin,'username',self)).points,1);
  assert.deepEqual((await sent(db,admin2)).entries.map(e=>e.recipient.username),[recipientName]);
  assert.equal((await sent(db,admin)).entries.length,5);
  const notice=(await run(db,user,"select type,target_type,target_id from notifications where type='points_granted'")).rows;
  assert.equal(notice.length,5);
  assert.ok(notice.every(n=>n.target_type==='profile'&&n.target_id===user));
  assert.equal((await run(db,other,"select type from notifications where type='points_granted'")).rows.length,0);
  const board=(await run(db,null,'select * from community_point_totals($1)',[[user,user,other,randomUUID()]])).rows;
  assert.equal(board.length,2);
  assert.equal(Number(board.find(r=>r.user_id===user).points),5);
  assert.equal(Number(board.find(r=>r.user_id===other).points),0);
  await assert.rejects(run(db,null,'select * from community_point_totals($1)',[Array.from({length:101},()=>randomUUID())]),/100/);
 }finally{await db.close();}
});

test('public score capsules and activity only project currently visible work; sent history is cursor-paged', {skip:!modulePath}, async()=>{
 const db=await createDatabase({through:migration});
 try{
  await seedActors(db);
  await db.query('update profiles set username=$2 where id=$1',[user,recipientName]);
  const article=await publication(db,user,'scored-article');
  const privateArticle=await publication(db,user,'private-article',{publish:false});
  const path=user+'/'+randomUUID()+'.png';
  await run(db,user,"insert into storage.objects(bucket_id,name,metadata) values('community-assets',$1,'{\"mimetype\":\"image/png\",\"size\":12}')",[path]);
  const asset=await result(db,user,"community_register_asset($1,'photo.png')",[path]);
  const album=await publication(db,user,'scored-album',{kind:'album',body:{photos:[{asset_id:asset}]}});
  await publication(db,user,'visible-moment',{kind:'moment'});
  const addComment=async(slug,when)=>(await db.query(
   "insert into comments(post_slug,user_id,content,created_at) values($1,$2,'文章评论',$3) returning id",
   [slug,user,when])).rows[0].id;
  const comment=await addComment('community-'+article,'2030-03-02T12:00:00Z');
  const pending=await addComment('community-'+article,'2030-03-03T12:00:00Z');
  const hidden=await addComment('community-'+privateArticle,'2030-03-04T12:00:00Z');
  const orphan=await addComment('not-a-published-thread','2030-03-05T12:00:00Z');
  for(const cid of [comment,hidden,orphan])await run(db,admin,"select community_moderate_comment($1,'approved')",[cid]);
  await db.query("update legacy_public_targets set author_id=$1 where target_type='post' and target_id in ('about','post-austria-history')",[user]);
  assert.equal((await facts(db,recipientName)).published_count,4);
  assert.equal(new Date((await facts(db,recipientName)).last_activity_at).toISOString(),'2030-03-02T12:00:00.000Z');
  assert.equal((await result(db,null,'community_profile_facts(p_item_id=>$1)',[article])).username,recipientName);
  assert.equal(await result(db,null,'community_profile_facts(p_item_id=>$1)',[privateArticle]),null);
  assert.equal(await facts(db,'unknown_name'),null);

  const added=await grant(db,admin,'article','scored-article',1,'文章精选理由');
  const albumGrant=await grant(db,admin,'album','item:'+album,1,'画册精选理由');
  const commentGrant=await grant(db,admin,'comment',comment,1,'详尽的回复');
  for(const [kind,id,receipt] of [['article','scored-article',added],['album','item:'+album,albumGrant],['comment',comment,commentGrant]]){
   const capsule=await points(db,kind,id);
   assert.equal(capsule.available,true);
   assert.equal(capsule.entries[0].id,receipt.id);
   assert.deepEqual(Object.keys(capsule.entries[0]).sort(),['amount','created_at','id','reason','sender']);
   assert.deepEqual((await points(db,kind,id,capsule.entries[0])).entries,[]);
  }
  for(const cid of [pending,hidden,orphan])assert.deepEqual(await points(db,'comment',cid),{available:false,entries:[]});
  await assert.rejects(grant(db,admin,'comment',pending),/未公开/);
  await assert.rejects(grant(db,admin,'article','private-article'),/未公开/);
  await assert.rejects(grant(db,admin,'moment','visible-moment'),/每笔可发放/);
  const batch=await result(db,null,'community_comment_points($1)',[[comment,comment,pending]]);
  assert.deepEqual(Object.keys(batch).sort(),[comment,pending].sort());
  assert.equal(batch[comment].entries[0].id,commentGrant.id);
  assert.equal(batch[pending].available,false);
  await assert.rejects(result(db,null,'community_comment_points($1)',[Array.from({length:51},()=>randomUUID())]),/50/);

  await db.query('update profiles set avatar_url=$2 where id=$1',[admin,'https://example.invalid/p.png?token=private-fixture']);
  assert.equal((await points(db,'comment',comment)).entries[0].sender.avatar_url,null);
  // Audit reason and balance persist even when its public target is removed.
  const request=await result(db,user,"community_request_deletion($1,'下架已公开文章')",[article]);
  await run(db,admin,"select community_review_deletion($1,'approved',null)",[request]);
  assert.equal((await points(db,'article','scored-article')).available,false);
  assert.equal((await points(db,'comment',comment)).available,false);
  assert.equal((await facts(db,recipientName)).published_count,3);
  assert.equal((await facts(db,recipientName)).points,3);
  assert.notEqual(new Date((await facts(db,recipientName)).last_activity_at).toISOString(),'2030-03-02T12:00:00.000Z');
  for(let n=0;n<20;n++)await grant(db,admin,'username',recipientName,1,'仅私下发放 '+n);
  await db.exec("update community_point_grants set created_at='2030-04-02T12:00:00Z'");
  const first=await sent(db,admin);
  const second=await sent(db,admin,first.entries.at(-1));
  assert.equal(first.entries.length,20);
  assert.equal(first.has_more,true);
  assert.equal(second.entries.length,3);
  assert.equal(second.has_more,false);
  assert.equal(new Set(first.entries.concat(second.entries).map(e=>e.id)).size,23);
  assert.ok(first.entries.concat(second.entries).some(e=>e.id===added.id&&e.content_title==='测试作品'));
  assert.deepEqual((await sent(db,admin2)).entries,[]);
  assert.deepEqual((await points(db,'album','item:'+album)).entries.map(e=>e.id),[albumGrant.id]);
 }finally{await db.close();}
});

test('concurrent native point grants and retry serialize level rewards on one account', {skip:!nativeConfigured},async()=>{
 const db=await createNativeDatabase({through:migration});
 try{
  await seedActors(db);
  await db.query('update profiles set username=$2 where id=$1',[user,recipientName]);
  const clients=(await Promise.all([db.connect(),db.connect(),db.connect()])).map(client=>{
   const query=client.query.bind(client);
   return {exec:query,query};
  });
  const request=randomUUID();
  const [first,repeat,otherGrant]=await Promise.all([
   grant(clients[0],admin,'username',recipientName,1,reason,request),
   grant(clients[1],admin,'username',recipientName,1,reason,request),
   grant(clients[2],admin2,'username',recipientName,2,reason,randomUUID())
  ]);
  assert.equal(first.id,repeat.id);
  assert.notEqual(first.id,otherGrant.id);
  assert.equal((await facts(db,recipientName)).points,3);
  assert.equal((await facts(db,recipientName)).level,6);
  assert.equal(await coinBalance(db,user),210);
  const counts=await db.query("select count(*) as events, count(distinct source_key) as unique_events from community_coin_events where recipient_id=$1 and kind='level'",[user]);
  assert.deepEqual(counts.rows.map(row=>[Number(row.events),Number(row.unique_events)]),[[6,6]]);
 }finally{await db.close();}
});
