import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {asActor, actors, seedActors} from './helpers/postgres.mjs';
import {createNativeDatabase, nativeConfigured} from './helpers/native-postgres.mjs';

const {user, other, admin} = actors;
const options = {skip:!nativeConfigured && 'Configure isolated native PostgreSQL.'};
const run = (db, actor, sql, args = []) => asActor(db, actor ? 'authenticated' : 'anon', actor, sql, args);
const first = async (...args) => (await run(...args)).rows[0];
const submit = (db, actor, revision) => run(db, actor, 'select community_submit_revision($1)', [revision]);
const removeDraft = (db, actor, item, revision) => run(db, actor, 'select community_delete_draft($1,$2)', [item,revision]);
const request = async (db, actor, item) => (await first(db, actor, 'select community_request_deletion($1,$2) id', [item,'删除理由'])).id;
const decide = (db, actor, id, decision, reason = null) => run(db, actor, 'select community_review_deletion($1,$2,$3)', [id,decision,reason]);

async function createDraft(db, actor, type, body) {
  const {id} = await first(db, actor, 'select community_create_draft($1,$2,$3,$4) id',
    [type,'fixture-'+randomUUID(),'测试作品',body]);
  const {item_id} = await first(db, actor, 'select item_id from content_revisions where id=$1', [id]);
  return {item:item_id, revision:id};
}

async function publication(db, action) {
  await db.exec('begin; set local role service_role');
  try {
    const {rows} = await db.query(action);
    return rows[0].result;
  } finally {
    await db.exec('rollback');
  }
}

test('Direct draft deletion checks ownership and current revision while keeping existing public articles', options, async () => {
  const db = await createNativeDatabase();
  try {
    await seedActors(db);
    const empty = await first(db, user, 'select community_create_album($1,$2) id', ['empty-fixture','空图册']);
    await assert.rejects(removeDraft(db, other, empty.id, null), /自己的草稿/);
    await assert.rejects(removeDraft(db, null, empty.id, null), /permission denied/);
    await removeDraft(db, user, empty.id, null);
    await removeDraft(db, user, empty.id, null);

    const draft = await createDraft(db, user, 'article', {text:'待审核的草稿'});
    await submit(db, user, draft.revision);
    await assert.rejects(removeDraft(db, user, draft.item, draft.revision), /等待当前版本审核/);
    await run(db, admin, 'select community_review_revision($1,$2,$3)', [draft.revision,'returned','修改说明']);
    await removeDraft(db, user, draft.item, draft.revision);
    const {gate_item_id, review_due} = await first(db, admin,
      'select gate_item_id,review_due from content_review_cycles where user_id=$1 and content_type=$2', [user,'article']);
    assert.equal(gate_item_id, null);
    assert.equal(review_due, true);
    assert.deepEqual(await publication(db,'select community_deleted_export() result'), []);

    const article = await createDraft(db, admin, 'article', {text:'保持公开的版本'});
    await submit(db, admin, article.revision);
    const firstEdit = await first(db, admin, 'select community_save_revision($1,$2,$3,$4) id',
      [article.item,'修改草稿',{text:'第一次修改'},article.revision]);
    const newest = await first(db, admin, 'select community_save_revision($1,$2,$3,$4) id',
      [article.item,'修改草稿',{text:'第二次修改'},firstEdit.id]);
    await run(db, admin, 'select community_save_featured_preference($1,true)', [newest.id]);
    await assert.rejects(removeDraft(db, admin, article.item, firstEdit.id), /草稿状态已变化/);
    await removeDraft(db, admin, article.item, newest.id);
    await removeDraft(db, admin, article.item, newest.id);
    await assert.rejects(run(db, admin, 'select community_save_revision($1,$2,$3,$4)',
      [article.item,'已打开的旧草稿',{text:'不会恢复'},newest.id]), /草稿已删除/);
    const revisions = await run(db, admin, 'select id from content_revisions where item_id=$1', [article.item]);
    assert.deepEqual(revisions.rows, [{id:article.revision}]);
    assert.equal((await first(db, null, 'select published_revision_id from content_items where id=$1',
      [article.item])).published_revision_id, article.revision);
  } finally {
    await db.close();
  }
});

test('Article and album deletion require admin approval and preserve the public version until then', options, async () => {
  const db = await createNativeDatabase();
  try {
    await seedActors(db);
    const objectPath = user+'/'+randomUUID()+'.png';
    await run(db, user, "insert into storage.objects(bucket_id,name,metadata) values('community-assets',$1,'{\"mimetype\":\"image/png\",\"size\":12}')", [objectPath]);
    const {id:asset} = await first(db, user, 'select community_register_asset($1,$2) id', [objectPath,'photo.png']);
    const photoBody = {photos:[{asset_id:asset}]};
    const articleBody = {text:'已公开正文', contains_ai_generated_content:true};
    for (const [type, body] of [['article',articleBody],['album',photoBody]]) {
      const draft = await createDraft(db, user, type, body);
      await assert.rejects(request(db, user, draft.item), /已发布/);
      await submit(db, user, draft.revision);
      await run(db, admin, 'select community_review_revision($1,$2,$3)', [draft.revision,'approved',null]);
      await assert.rejects(removeDraft(db, user, draft.item, draft.revision), /提交删除申请/);
      await assert.rejects(request(db, other, draft.item), /自己的内容/);

      const pending = await request(db, user, draft.item);
      assert.equal(await request(db, user, draft.item), pending);
      assert.equal((await run(db, other, 'select id from content_deletion_requests')).rows.length, 0);
      assert.equal((await first(db, admin, 'select community_review_count() result')).result, '1');
      await assert.rejects(decide(db, user, pending, 'approved'), /Admin required/);
      await assert.rejects(decide(db, admin, pending, 'rejected'), /拒绝原因/);
      const queue = await run(db, admin, 'select community_review_queue($1) result', [type]);
      assert.equal(queue.rows[0].result.kind, 'deletion');
      assert.equal(queue.rows[0].result.previous_body.contains_ai_generated_content, body.contains_ai_generated_content);
      assert.equal((await publication(db,'select community_publication_export() result')).length, 1);

      const edit = await first(db, user, 'select community_save_revision($1,$2,$3) id', [draft.item,'修改待发',body]);
      await assert.rejects(submit(db, user, edit.id), /审核删除申请/);
      await decide(db, admin, pending, 'rejected', '请先备份');
      assert.equal((await first(db, user, 'select decision_reason from content_deletion_requests where id=$1',
        [pending])).decision_reason, '请先备份');
      await submit(db, user, edit.id);
      await assert.rejects(request(db, user, draft.item), /当前版本审核/);
      await run(db, admin, 'select community_review_revision($1,$2,$3)', [edit.id,'approved',null]);

      const next = await request(db, user, draft.item);
      await decide(db, admin, next, 'approved');
      await decide(db, admin, next, 'approved');
      assert.equal((await run(db, null, 'select id from content_items where id=$1', [draft.item])).rows.length, 0);
      assert.deepEqual(await publication(db,'select community_publication_export() result'), []);
      assert.ok((await publication(db,'select community_deleted_export() result')).some(row => row.id===draft.item && row.type===type));
      const notifications = await run(db, user, "select type from notifications where target_id=$1 and type in ('content_deleted','deletion_request_returned')", [draft.item]);
      assert.deepEqual(notifications.rows.map(row => row.type).sort(), ['content_deleted','deletion_request_returned']);
    }
    assert.equal((await db.query('select count(*)::int n from user_assets where id=$1', [asset])).rows[0].n, 1);
    for (const flag of ['true',null,1]) {
      await assert.rejects(createDraft(db,user,'article',{text:'正文',contains_ai_generated_content:flag}), /Invalid article AI disclosure/);
    }
    await assert.rejects(createDraft(db,user,'album',{...photoBody,contains_ai_generated_content:true}), /Invalid article AI disclosure/);
  } finally {
    await db.close();
  }
});
