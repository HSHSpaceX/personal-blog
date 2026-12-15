import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createDatabase,asActor,actors,seedActors,modulePath} from './helpers/postgres.mjs';

test('Public recommendations, profile cover ownership and article attribution', {skip:!modulePath}, async t=>{
 const db=await createDatabase();
 t.after(()=>db.close());
 await seedActors(db);
 const validate=(type,fields)=>db.query('select public.community_validate_body($1,$2::jsonb)',[type,JSON.stringify({text:'正文',...fields})]);
 await validate('article',{});
 await validate('article',{origin_type:'original'});
 await validate('article',{origin_type:'repost',source_url:'https://example.org/news?c=1&d=2',contains_ai_generated_content:true});
 for(const src of [undefined,null,'','mailto:a@b.c','javascript:1','http://a@b.org','https://site:99999','https://bad url','https://example.org/?token=private']) {
  await assert.rejects(validate('article',{origin_type:'repost',source_url:src}));
 }
 await assert.rejects(validate('article',{origin_type:'original',source_url:'https://example.org'}));
 await assert.rejects(validate('moment',{origin_type:'original'}));
 const cover='cover-'+actors.user+'.webp';
 const update=(id,value)=>asActor(db,'authenticated',actors.user,'update public.profiles set background_path=$2 where id=$1 returning id',[id,value]);
 assert.equal((await update(actors.user,cover)).rows.length,1);
 assert.equal((await update(actors.other,cover)).rows.length,0);
 await assert.rejects(update(actors.user,'../other.jpg'));
 assert.equal((await asActor(db,'anon',null,'select background_path,created_at from public.profiles where id=$1',[actors.user])).rows[0].background_path,cover);
 await asActor(db,'anon',null,"select public.page_view_hit('post:demo')");
 const stats=await asActor(db,'anon',null,"select * from public.community_article_stats(array['demo','demo','../other'])");
 assert.deepEqual(stats.rows,[{slug:'demo',has_points:false,views:1}]);
 const draft=await asActor(db,'authenticated',actors.user,
   "select public.community_create_draft('article','demo','投稿',$1::jsonb) rev",
   [{text:'文章正文',origin_type:'repost',source_url:'https://example.org/source'}]);
 const revision=draft.rows[0].rev;
 await asActor(db,'authenticated',actors.user,'select public.community_submit_revision($1)',[revision]);
 await asActor(db,'authenticated',actors.admin,"select public.community_review_revision($1,'approved',null)",[revision]);
 await asActor(db,'authenticated',actors.admin,"select public.community_grant_points('article','demo',1,'用心写作',gen_random_uuid())");
 const ranked=await asActor(db,'anon',null,"select * from public.community_article_stats(array['demo'])");
 assert.deepEqual(ranked.rows,[{slug:'demo',has_points:true,views:1}]);
});
