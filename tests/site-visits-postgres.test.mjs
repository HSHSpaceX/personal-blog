import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createDatabase,asActor,actors,seedActors,modulePath} from './helpers/postgres.mjs';

const {user,other,admin}=actors;
const previous='202612030001_shiguang_points.sql';
const migration='202612030002_site_visits.sql';
const author='Public_Writer';
const run=(db,actor,sql,args=[])=>asActor(db,actor?'authenticated':'anon',actor,sql,args);
async function result(db,actor,expression,args=[]){
 return (await run(db,actor,'select '+expression+' result',args)).rows[0].result;
}
const facts=(db,username)=>result(db,null,'community_profile_facts(p_username=>$1)',[username]);
const record=(db,actor)=>result(db,actor,'community_record_site_visit()');

test('profile visit time starts empty on upgrade and follows only monotonic authenticated site recording',{skip:!modulePath},async()=>{
 const db=await createDatabase({through:previous});
 try{
  await seedActors(db);
  await db.exec('alter table auth.users add column last_sign_in_at timestamptz');
  await db.query("update auth.users set last_sign_in_at=now()-interval '2 hours' where id in ($1,$2)",[user,other]);
  await db.query('update public.profiles set username=$2 where id=$1',[user,author]);
  const revision=await result(db,user,"community_create_draft('article','visit-fixture','公开文章',$1)",[{text:'测试正文'}]);
  const item=(await db.query('select item_id from public.content_revisions where id=$1',[revision])).rows[0].item_id;
  await run(db,user,'select community_submit_revision($1)',[revision]);
  await run(db,admin,"select community_review_revision($1,'approved',null)",[revision]);
  await result(db,admin,"community_grant_points('username',$1,1,'公开贡献',$2)",[author,randomUUID()]);
  const before=await facts(db,author);
  assert.ok(before.last_activity_at);
  assert.equal(before.published_count,1);
  assert.equal(before.points,1);
  assert.equal(before.level,4);

  await db.exec(await readFile(new URL('../supabase/migrations/'+migration,import.meta.url),'utf8'));
  assert.deepEqual(await facts(db,author),{...before,last_activity_at:null,last_visit_at:null});
  await assert.rejects(record(db,null),/permission denied/);
  await assert.rejects(asActor(db,'authenticated',null,'select community_record_site_visit()'),/请先登录/);
  for(const actor of [null,user,other,admin]){
   await assert.rejects(run(db,actor,'select * from community_site_visits'),/permission denied/);
   await assert.rejects(run(db,actor,'update community_site_visits set visited_at=now()'),/permission denied/);
  }
  await assert.rejects(run(db,user,'select community_record_site_visit($1::uuid)',[other]),/does not exist/);

  const otherName=(await db.query('select username from public.profiles where id=$1',[other])).rows[0].username;
  const otherBefore=await facts(db,otherName);
  assert.equal(otherBefore.published_count,0);
  assert.equal(otherBefore.last_visit_at,null);
  await record(db,user);
  await record(db,user);
  const after=await facts(db,author);
  const last=Date.parse(after.last_visit_at);
  assert.ok(last>0);
  assert.equal(last%60000,0);
  assert.equal(after.last_activity_at,after.last_visit_at);
  assert.deepEqual(after,{...before,last_activity_at:after.last_visit_at,last_visit_at:after.last_visit_at});
  assert.deepEqual(await result(db,null,'community_profile_facts(p_item_id=>$1)',[item]),after);
  assert.equal((await facts(db,otherName)).last_visit_at,null);
  const rows=await db.query('select user_id,visited_at from public.community_site_visits');
  assert.equal(rows.rows.length,1);
  assert.equal(rows.rows[0].user_id,user);

  // Even an out-of-order observation cannot overwrite a newer recorded minute.
  await db.query("update public.community_site_visits set visited_at=date_trunc('minute',now(),'UTC')+interval '2 minutes' where user_id=$1",[user]);
  const future=(await facts(db,author)).last_visit_at;
  await record(db,user);
  assert.equal((await facts(db,author)).last_visit_at,future);
  await db.query("update public.community_site_visits set visited_at=date_trunc('minute',now(),'UTC')-interval '2 minutes' where user_id=$1",[user]);
  await record(db,user);
  const refreshed=(await facts(db,author)).last_visit_at;
  assert.ok(Date.parse(refreshed)>=last);

  await record(db,other);
  const otherAfter=await facts(db,otherName);
  assert.equal(otherAfter.published_count,0);
  assert.ok(otherAfter.last_visit_at);
  assert.equal((await facts(db,author)).last_visit_at,refreshed);
  await db.query('delete from auth.users where id=$1',[other]);
  assert.equal(await facts(db,otherName),null);
  assert.equal((await db.query('select count(*) n from public.community_site_visits')).rows[0].n,1);
 }finally{await db.close();}
});
