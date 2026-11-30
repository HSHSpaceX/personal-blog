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
const run = (db,actor,sql,args=[]) => asActor(db,actor?'authenticated':'anon',actor,sql,args);
const balance = async (db,actor) => Number((await run(db,actor,'select community_coin_balance() balance')).rows[0].balance);
const send = async (db,actor,slug,amount,reason,requestId=randomUUID()) =>
  (await run(db,actor,'select community_send_encouragement($1,$2,$3,$4) receipt',[slug,amount,reason,requestId])).rows[0].receipt;

async function article(db, author, slug, publish=true) {
  const {id} = (await run(db,author,"select community_create_draft('article',$1,'测试文章',$2) id",
    [slug,{text:'测试正文'}])).rows[0];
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
    const first=await article(db,user,'first-article');
    await run(db,admin,'select community_set_featured($1,true)',[first]);
    await article(db,user,'unpublished-article',false);
    await db.exec(await readFile(new URL('../supabase/migrations/'+migration,import.meta.url),'utf8'));
    assert.equal(await balance(db,user),30);
    assert.equal(await balance(db,other),0);
    for(const featured of [false,true,false,true]){
      await run(db,admin,'select community_set_featured($1,$2)',[first,featured]);
    }
    assert.equal(await balance(db,user),30);
    await article(db,user,'second-article');
    await article(db,user,'third-article');
    assert.equal(await balance(db,user),50);
    const deletion=(await run(db,user,"select community_request_deletion($1,'清理文章') id",[first])).rows[0].id;
    await run(db,admin,"select community_review_deletion($1,'approved',null)",[deletion]);
    await article(db,user,'fourth-article');
    assert.equal(await balance(db,user),50,'clearing and regaining V2 preserves its first award');
    const coins=(await run(db,user,"select type from notifications where type in ('coin_level','coin_featured')")).rows;
    assert.deepEqual(coins.map(row=>row.type).sort(),['coin_featured','coin_level','coin_level']);

    // Account UI and reward issuance must use the same V0–V7 boundaries.
    const scores=[
      [0,0,0,0],[1,0,0,0],[3,0,0,0],[0,0,2,0],[8,1,0,0],[0,3,0,0],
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
    await article(db,user,'own');
    const target=await article(db,other,'target');
    await article(db,other,'draft-target',false);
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

test('parallel transfers serialize wallet debits on native PostgreSQL', {skip:!nativeConfigured}, async () => {
  const db=await createNativeDatabase();
  try {
    await seedActors(db);
    await article(db,user,'sender');
    await article(db,other,'recipient-one');
    await article(db,admin,'recipient-two');
    const connections=[await db.connect(),await db.connect()];
    for(const client of connections){
      await client.query("begin;set local role authenticated;set local statement_timeout='5s'");
      await client.query("select set_config('request.jwt.claim.sub',$1,true)",[user]);
    }
    const sendSql='select community_send_encouragement($1,7,$2,$3) result';
    assert.equal((await connections[0].query(sendSql,['recipient-one','第一笔',randomUUID()])).rows[0].result.balance,3);
    const waiting=connections[1].query(sendSql,['recipient-two','第二笔',randomUUID()]).then(()=>null,error=>error);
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
