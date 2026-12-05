import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';

test('release guide lists every migration in execution order and requires real deployment acceptance',async()=>{
 const guide=await readFile(new URL('../docs/COMMUNITY_V2_RELEASE.md',import.meta.url),'utf8');
 const sql=(await readdir(new URL('../supabase/migrations/',import.meta.url))).filter(name=>name.endsWith('.sql')).sort();
 const listed=[...guide.matchAll(/^\d+\. (\d+_[a-z0-9_]+\.sql)$/gm)].map(match=>match[1]);
 assert.deepEqual(listed,sql);
 assert.equal(listed[26],'202610180001_article_settings_and_profile_search.sql');
 assert.equal(listed[27],'202611300001_content_deletion_and_ai_disclosure.sql');
 assert.equal(listed[28],'202611300002_shiguang_coins.sql');
 assert.equal(listed[29],'202612010001_encouragement_targets.sql');
 assert.equal(listed[30],'202612010002_coin_statement.sql');
 assert.equal(listed[31],'202612030001_shiguang_points.sql');
 assert.equal(listed[32],'202612030002_site_visits.sql');
 assert.equal(listed[33],'202612050001_sync_requests.sql');
 assert.equal(listed[16],'202610070004_category_raw_length.sql');assert.equal(listed[17],'202610100001_safe_content_document.sql');
 assert.match(guide,/生产库只执行尚未应用的 migration/);assert.match(guide,/不能重新运行已经执行过的历史 migration/);
 assert.match(guide,/body\.document = \{ version: 1, blocks: \[\.\.\.\] \}/);assert.match(guide,/未应用时.*保存可能失败/);
 for(const required of ['链接协议限制','封面资源归属','图片 MIME 验证','旧纯文本 revision','拒绝重编','静态发布','CI 全绿不代表真实 Supabase Storage\/Auth 已验收','service_role 凭据不得放进前端'])assert.match(guide,new RegExp(required));
 assert.match(guide,/integration\/community-v2.*PR #4/);assert.doesNotMatch(guide,/feature\/community-v2|共 17 个/);
});
