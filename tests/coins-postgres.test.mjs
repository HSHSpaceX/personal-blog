import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {createDatabase,asActor,actors,seedActors,modulePath} from './helpers/postgres.mjs';
import {createNativeDatabase,nativeConfigured} from './helpers/native-postgres.mjs';

const {user,other,admin} = actors;
const levels = createRequire(import.meta.url)('../js/levels.js');
const migration = '202611300002_shiguang_coins.sql';
const levelMigration = '202612240001_coin_level_v2_featured.sql';
const targetsMigration = '202612010001_encouragement_targets.sql';
const run = (db,actor,sql,args=[]) => asActor(db,actor?'authenticated':'anon',actor,sql,args);
const balance = async (db,actor) => Number((await run(db,actor,'select community_coin_balance() balance')).rows[0].balance);
const send = async (db,actor,slug,amount,reason,requestId=randomUUID()) =>
  (await run(db,actor,'select community_send_encouragement($1,$2,$3,$4) receipt',[slug,amount,reason,requestId])).rows[0].receipt;

async function publication(db, author, slug, publish=true, kind='article', body={text:'测试正文'}) {
  const {id} = (await run(db,author,"select community_create_draft($1,$2,'测试作品',$3) id",
    [kind,slug,body])).rows[0];
  const {item_id} = (await db.query('select item_id from content_revisions where id=$1',[id])).rows[0];
  if(publish){
    await run(db,author,'select community_submit_revision($1)',[id]);
    if(author!==admin)await run(db,admin,"select community_review_revision($1,'approved',null)",[id]);
  }
  return item_id;
}

test('coin migration credits eligible accounts and never repeats featured or level rewards', {skip:!modulePath}, async () => {
  const db=await createDatabase({through:'202611300001_content_deletion_and_ai_disclosure.sql'});
  try {
    await seedActors(db);
    const first=await publication(db,user,'first-article');
    await run(db,admin,'select community_set_featured($1,true)',[first]);
    await publication(db,user,'unpublished-article',false);
    await db.exec(await readFile(new URL('../supabase/migrations/'+migration,import.meta.url),'utf8'));
    await db.exec(await readFile(new URL('../supabase/migrations/'+levelMigration,import.meta.url),'utf8'));
    assert.equal(await balance(db,user),30);
    assert.equal(await balance(db,other),0);
    for(const featured of [false,true,false,true]){
      await run(db,admin,'select community_set_featured($1,$2)',[first,featured]);
    }
    // V2 现在认精选 1 篇：最后一次 set featured(true) 时触发器补发 V2 等级奖励（10×2）。
    assert.equal(await balance(db,user),50);
    await publication(db,user,'second-article');
    await publication(db,user,'third-article');
    assert.equal(await balance(db,user),50);
    const deletion=(await run(db,user,"select community_request_deletion($1,'清理文章') id",[first])).rows[0].id;
    await run(db,admin,"select community_review_deletion($1,'approved',null)",[deletion]);
    await publication(db,user,'fourth-article');
    assert.equal(await balance(db,user),50,'clearing and regaining V2 preserves its first award');
    const coins=(await run(db,user,"select type from notifications where type in ('coin_level','coin_featured')")).rows;
    assert.deepEqual(coins.map(row=>row.type).sort(),['coin_featured','coin_level','coin_level']);

    // Account UI and reward issuance must use the same V0–V7 boundaries.
    const scores=[
      [0,0,0,0],[1,0,0,0],[3,0,0,0],[0,0,2,0],[8,1,0,0],[0,3,0,0],
      [0,1,0,0],[1,1,0,0],[0,1,2,0],
      [0,0,0,25],[30,6,0,0],[50,10,0,0],[80,15,18,0],[79,14,17,199],[80,0,18,200]
    ];
    for(const [a,f,g,c] of scores){
      const result=(await db.query('select community_coin_level($1,$2,$3,$4) level',[a,f,g,c])).rows[0].level;
      assert.equal(result,levels.compute({article:a,featured:f,album:g,comment:c}).level);
    }
  } finally {
    await db.close();
  }
});

test('encouragement conserves coins; retries, visibility, notifications and rollback are enforced in PostgreSQL', {skip:!modulePath}, async () => {
  const db=await createDatabase();
  try {
    await seedActors(db);
    await publication(db,user,'own');
    const target=await publication(db,other,'target');
    await publication(db,other,'draft-target',false);
    assert.equal(await balance(db,user),10);
    assert.equal(await balance(db,other),10);
    await assert.rejects(send(db,user,'own',1,'自己'),/自己的文章/);
    await assert.rejects(send(db,user,'draft-target',1,'未发布'),/无法接收/);
    await assert.rejects(send(db,user,'target',0,'无金额'),/1–200/);
    await assert.rejects(send(db,user,'target',1,' \t\n '),/理由/);
    await assert.rejects(send(db,user,'target',11,'余额不足'),/余额不足/);
    await assert.rejects(send(db,null,'target',1,'未登录'),/permission denied/);
    for(const actor of [null,user,other,admin]){
      await assert.rejects(run(db,actor,'select * from community_coin_wallets'),/permission denied/);
      await assert.rejects(run(db,actor,'select * from community_coin_events'),/permission denied/);
      await assert.rejects(run(db,actor,'select community_coin_award_levels($1)',[user]),/permission denied/);
    }

    const reason='<img src=x onerror=alert(1)>';
    const requestId=randomUUID();
    await db.exec(`create function public.fixture_coin_failure() returns trigger language plpgsql as
     $$begin raise exception 'fixture notification failure';end$$;
     create trigger fixture_coin_failure before insert on public.notifications
     for each row when (new.type='coin_encouragement') execute function public.fixture_coin_failure();`);
    await assert.rejects(send(db,user,'target',7,reason,requestId),/fixture notification failure/);
    assert.equal(await balance(db,user),10);
    assert.equal(await balance(db,other),10);
    assert.equal((await db.query("select count(*) n from community_coin_events where kind='encouragement'")).rows[0].n,0);
    await db.exec('drop trigger fixture_coin_failure on public.notifications;drop function public.fixture_coin_failure();');
    const receipt=await send(db,user,'target',7,reason,requestId);
    assert.equal(receipt.balance,3);
    assert.deepEqual(await send(db,user,'target',7,reason,requestId),receipt);
    await assert.rejects(send(db,user,'target',2,'变更',requestId),/内容已变化/);
    assert.equal(await balance(db,other),17);
    const info=(await run(db,null,"select community_article_encouragements('target') info")).rows[0].info;
    assert.equal(info.entries.length,1);
    assert.deepEqual(Object.keys(info.entries[0]).sort(),['amount','created_at','id','reason','sender']);
    assert.equal(info.entries[0].reason,reason);
    assert.equal(info.entries[0].amount,7);
    const next=(await run(db,null,'select community_article_encouragements($1,$2,$3) info',
      ['target',info.entries[0].created_at,receipt.id])).rows[0].info;
    assert.deepEqual(next.entries,[]);
    const received=(await run(db,other,'select notifications_page(20,0) notice')).rows.find(row=>row.notice.type==='coin_encouragement');
    assert.equal(received.notice.target_slug,'target');
    assert.equal(received.notice.target_id,target);
    assert.equal((await run(db,user,"select id from notifications where type='coin_encouragement'")).rows.length,0);
    const deletion=(await run(db,other,"select community_request_deletion($1,'下架') id",[target])).rows[0].id;
    await run(db,admin,"select community_review_deletion($1,'approved',null)",[deletion]);
    assert.deepEqual((await run(db,null,"select community_article_encouragements('target') info")).rows[0].info,
      {available:false,entries:[]});
  } finally {
    await db.close();
  }
});

test('mixed targets share balances, preserve article receipts, and stop exposing hidden discussions', {skip:!modulePath}, async () => {
  const db=await createDatabase({through:migration});
  try {
    await seedActors(db);
    await publication(db,user,'sender-article');
    await publication(db,other,'existing-article');
    const oldRequest=randomUUID();
    const oldReceipt=await send(db,user,'existing-article',2,'迁移前的鼓励',oldRequest);
    await db.exec(await readFile(new URL('../supabase/migrations/'+targetsMigration,import.meta.url),'utf8'));
    assert.deepEqual(await send(db,user,'existing-article',2,'迁移前的鼓励',oldRequest),oldReceipt);
    const oldList=(await run(db,null,"select community_article_encouragements('existing-article') info")).rows[0].info;
    assert.equal(oldList.entries[0].id,oldReceipt.id);

    const path=other+'/'+randomUUID()+'.png';
    await run(db,other,"insert into storage.objects(bucket_id,name,metadata) values('community-assets',$1,'{\"mimetype\":\"image/png\",\"size\":12}')",[path]);
    const asset=(await run(db,other,"select community_register_asset($1,'photo.png') id",[path])).rows[0].id;
    const album=await publication(db,other,'album-target',true,'album',{photos:[{asset_id:asset}]});
    const moment=await publication(db,other,'moment-target',true,'moment');
    const ownMoment=await publication(db,user,'mine',true,'moment');
    const draft=await publication(db,other,'unpublished-target',false,'moment');
    const legacy='m20260930-153407-jq9o';
    await db.query('update legacy_public_targets set author_id=$1 where target_type=$2 and target_id=$3',[other,'moment',legacy]);
    const addComment=async (slug)=>(await run(db,other,"insert into comments(post_slug,user_id,content) values($1,$2,'有内容的评论') returning id",[slug,other])).rows[0].id;
    const comment=await addComment('community-'+moment);
    const unavailableComment=await addComment('community-'+draft);
    const about=await addComment('about');
    const read=async (kind,id,actor=null)=>(await run(db,actor,'select community_target_encouragements($1,$2) info',[kind,id])).rows[0].info;
    const give=async (kind,id,amount=1,reason='谢谢分享',request=randomUUID(),actor=user)=>(await run(db,actor,
      'select community_send_target_encouragement($1,$2,$3,$4,$5) receipt',[kind,id,amount,reason,request])).rows[0].receipt;
    assert.deepEqual(await read('comment',comment),{available:false,entries:[]});
    await assert.rejects(give('comment',comment),/无法接收/);
    for(const id of [comment,unavailableComment,about])await run(db,admin,"select community_moderate_comment($1,'approved')",[id]);
    assert.equal((await read('comment',unavailableComment)).available,false);
    assert.equal((await read('album','item:'+moment)).available,false);
    assert.equal((await read('moment','item:'+draft)).available,false);
    assert.equal((await read('moment','item:'+ownMoment,user)).own_target,true);
    await assert.rejects(give('moment','item:'+ownMoment),/自己的动态/);
    await assert.rejects(give('album','item:'+album,1,'匿名',randomUUID(),null),/permission denied/);
    await assert.rejects(run(db,user,"select community_coin_context('content',$1)",[album]),/permission denied/);
    const avatar='https://cdn.example.invalid/profile/avatar.jpg';
    await run(db,user,'update profiles set avatar_url=$1 where id=$2',[avatar,user]);

    const request=randomUUID();
    const first=await give('album','item:'+album,2,'照片真好看',request);
    assert.deepEqual(await give('album','item:'+album,2,'照片真好看',request),first);
    await assert.rejects(give('moment','item:'+moment,2,'照片真好看',request),/内容已变化/);
    for(const [kind,id] of [['moment','item:'+moment],['comment',comment],['comment',about],['moment',legacy]]){
      await give(kind,id);
      assert.equal((await read(kind,id)).entries[0].sender.avatar_url,avatar);
    }
    assert.equal(await balance(db,user),2);
    assert.equal((await read('album','item:'+album)).entries.length,1);
    const notices=(await run(db,other,'select notifications_page(30,0) note')).rows.map(row=>row.note)
      .filter(note=>note.type==='coin_encouragement');
    assert.equal(notices.length,6);
    assert.ok(notices.some(note=>note.target_kind==='album'&&note.target_id===album&&note.title==='收到图册鼓励'));
    assert.ok(notices.some(note=>note.comment_id===comment&&note.target_id===moment&&note.title==='收到评论鼓励'));
    assert.ok(notices.some(note=>note.comment_id===about&&note.target_id==='about'));

    const imported=await publication(db,other,'mapped-moment',true,'moment');
    await db.query("insert into community_legacy_mappings(item_id,target_type,target_id,source_sha256,published_at) values($1,'moment',$2,repeat('a',64),now())",
      [imported,legacy]);
    assert.deepEqual((await read('moment','item:'+imported)).entries,(await read('moment',legacy)).entries);
    assert.equal((await read('moment',legacy)).entries.length,1);
    await run(db,other,'select community_delete_moment($1)',[imported]);
    assert.equal((await read('moment',legacy)).available,false,'the stale catalogue cannot revive a mapped item');

    await run(db,user,'update profiles set avatar_url=$1 where id=$2',[avatar+'?token=private-fixture',user]);
    assert.equal((await read('comment',comment)).entries[0].sender.avatar_url,null);
    await run(db,other,'select community_delete_moment($1)',[moment]);
    assert.equal((await read('moment','item:'+moment)).available,false);
    assert.equal((await read('comment',comment)).available,false);
    await assert.rejects(give('comment',comment),/无法接收/);
    assert.equal(await balance(db,user),2);
  } finally {await db.close();}
});

test('private coin statements reconcile old and new activity and paginate each direction without leaking other accounts', {skip:!modulePath}, async () => {
  const db=await createDatabase();
  try {
    await seedActors(db);
    const mine=await publication(db,user,'statement-mine');
    const theirs=await publication(db,other,'statement-theirs');
    await run(db,admin,'select community_set_featured($1,true)',[mine]);
    const receipt=await send(db,other,'statement-mine',4,'写得很清楚');
    for(let index=0;index<23;index++)await send(db,user,'statement-theirs',1,'送出的第 '+(index+1)+' 份鼓励');
    // Exercise tie-breaking when records share a timestamp.
    await db.query("update community_coin_events set created_at='2026-12-01T08:00:00Z'");
    const read=async (actor,kind='all',after=null)=>(await run(db,actor,'select community_coin_statement($1,$2,$3) result',
      [kind,after?.created_at||null,after?.id||null])).rows[0].result;
    await assert.rejects(read(null),/permission denied/);
    await assert.rejects(read(user,'wrong'),/无效/);
    await assert.rejects(read(user,'all',{created_at:'2026-12-01T08:00:00Z'}),/无效/);
    // V2 认精选 1 篇：featured 后触发器补发 V2 等级奖励（level:1 10 枚 + level:2 20 枚），
    // 收入 34→54，余额 11→31，总事件 26→27。
    const first=await read(user);
    assert.deepEqual([first.balance,first.income,first.expense,first.entries.length,first.has_more],[31,54,23,20,true]);
    const second=await read(user,'all',first.entries.at(-1));
    const allEvents=first.entries.concat(second.entries);
    assert.equal(new Set(allEvents.map(event=>event.id)).size,27);
    assert.deepEqual(allEvents.map(event=>event.id),allEvents.map(event=>event.id).sort().reverse());
    assert.equal(second.has_more,false);

    const income=await read(user,'income');
    assert.deepEqual(income.entries.map(event=>event.kind).sort(),['encouragement','featured','level','level']);
    // 两条 level 事件（V1+V2），uuid 排序随机，按集合断言。
    assert.deepEqual(income.entries.filter(event=>event.kind==='level').map(event=>event.level).sort(),[1,2]);
    const received=income.entries.find(event=>event.id===receipt.id);
    assert.equal(received.reason,'写得很清楚');
    assert.equal(received.content_title,'测试作品');
    for(const privateKey of ['source_key','sender_id','recipient_id','counterparty_id'])assert.equal(Object.hasOwn(received,privateKey),false);
    const expense=await read(user,'expense');
    assert.ok(expense.entries.every(event=>event.direction==='expense'));
    const expenseTail=await read(user,'expense',expense.entries.at(-1));
    assert.equal(expenseTail.entries.length,3);
    assert.equal(expenseTail.has_more,false);
    const adminView=await read(admin,'all',first.entries.at(-1));
    assert.deepEqual(adminView,{balance:0,income:0,expense:0,entries:[],has_more:false});
    const otherView=await read(other,'expense');
    assert.equal(otherView.entries.length,1);
    assert.equal(otherView.entries[0].id,receipt.id);
    assert.equal(otherView.entries[0].direction,'expense');

    const removal=(await run(db,other,"select community_request_deletion($1,'下架') id",[theirs])).rows[0].id;
    await run(db,admin,"select community_review_deletion($1,'approved',null)",[removal]);
    const afterRemoval=await read(user,'expense');
    assert.deepEqual([afterRemoval.balance,afterRemoval.income,afterRemoval.expense],[31,54,23]);
    assert.ok(afterRemoval.entries.every(event=>event.content_title===null&&event.content_kind==='article'));
  } finally {await db.close();}
});

test('parallel transfers serialize wallet debits on native PostgreSQL', {skip:!nativeConfigured}, async () => {
  const db=await createNativeDatabase();
  try {
    await seedActors(db);
    await publication(db,user,'sender');
    await publication(db,other,'recipient-one');
    await publication(db,admin,'recipient-two');
    const moment=await publication(db,admin,'recipient-moment',true,'moment');
    const connections=[await db.connect(),await db.connect()];
    for(const client of connections){
      await client.query("begin;set local role authenticated;set local statement_timeout='5s'");
      await client.query("select set_config('request.jwt.claim.sub',$1,true)",[user]);
    }
    const sendSql='select community_send_encouragement($1,7,$2,$3) result';
    assert.equal((await connections[0].query(sendSql,['recipient-one','第一笔',randomUUID()])).rows[0].result.balance,3);
    const waiting=connections[1].query("select community_send_target_encouragement('moment',$1,7,$2,$3) result",
      ['item:'+moment,'第二笔',randomUUID()]).then(()=>null,error=>error);
    let locked=false;
    for(let attempt=0;attempt<50&&!locked;attempt++){
      locked=(await db.query("select wait_event_type='Lock' as locked from pg_stat_activity where pid=$1",[connections[1].processID])).rows[0].locked;
      if(!locked)await new Promise(resolve=>setTimeout(resolve,20));
    }
    assert.equal(locked,true);
    await connections[0].query('commit');
    assert.match((await waiting)?.message||'',/余额不足/);
    await connections[1].query('rollback');
    assert.equal(await balance(db,user),3);
    assert.equal(await balance(db,other),17);
    assert.equal(await balance(db,admin),10);
  } finally {
    await db.close();
  }
});
