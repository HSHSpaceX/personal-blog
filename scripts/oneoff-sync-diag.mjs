/* 只读诊断：导出每个内容的发布状态（community_publication_state）与最新 revision 的对应关系，
 * 标记「最新 revision 已 approved 但发布状态不是 published」的卡住项。不写任何数据。 */
const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) { console.error('缺少 SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY'); process.exit(2); }
const H = { apikey: key, Authorization: 'Bearer ' + key };
async function q(table, select, params = '') {
  const r = await fetch(url + '/rest/v1/' + table + '?select=' + encodeURIComponent(select) + '&' + params, { headers: H });
  if (!r.ok) throw new Error(table + ' HTTP ' + r.status + ' ' + (await r.text()).slice(0, 200));
  return r.json();
}
const items = await q('content_items', 'id,slug,content_type,author_id,published_revision_id,deleted_at');
const states = await q('community_publication_state', 'item_id,status,desired_revision_id,published_revision_id,last_error,last_attempt_at');
const revs = await q('content_revisions', 'id,item_id,revision_no,status,created_at', 'order=revision_no.desc');
const stateByItem = new Map(states.map(s => [s.item_id, s]));
const latestRev = new Map();
for (const r of revs) if (!latestRev.has(r.item_id)) latestRev.set(r.item_id, r); // revs 已按 revision_no 降序，每 item 首个即最新
const short = (x) => x ? String(x).slice(0, 8) : 'null';
console.log('items=' + items.length + ' states=' + states.length + ' revisions=' + revs.length);
console.log('类型 | slug | item.pub_rev | 状态 | 状态pub_rev | 最新rev(号:id:状态) | 卡片应显示 | 标记');
let mismatch = 0;
for (const it of items) {
  if (it.deleted_at) continue;
  const st = stateByItem.get(it.id);
  const lr = latestRev.get(it.id);
  const latestApproved = lr && lr.status === 'approved';
  // content-cards 判定：最新 revision 为 approved 时，仅当 状态.published_revision_id===最新rev.id 才显示 synced/public；
  // 否则显示「已批准，等待同步」（即用户看到的"未同步"）。
  const cardsSynced = st && st.status === 'published' && st.published_revision_id === (lr && lr.id);
  const cardsState = !lr ? 'draft' : (latestApproved ? (cardsSynced ? 'synced/public' : 'approved(等待同步!)') : lr.status);
  const flag = (latestApproved && !cardsSynced) ? '  <<< 最新rev已批准但不是已发布rev → 卡片卡在"等待同步"' : '';
  if (flag) mismatch++;
  console.log([it.content_type, it.slug, short(it.published_revision_id), st ? st.status : '无', short(st && st.published_revision_id), lr ? (lr.revision_no + ':' + short(lr.id) + ':' + lr.status) : '无', cardsState, flag].join(' | '));
  if (st && st.last_attempt_at) console.log('    最近同步尝试=' + st.last_attempt_at);
}
console.log('卡片会卡在"等待同步"的项: ' + mismatch);
// 自动同步认领表（迁移 202612050001_sync_requests）：查不到说明该迁移未应用到生产库，自动同步会静默失效。
try {
  const reqs = await q('community_sync_requests', 'user_id,requested_at');
  console.log('community_sync_requests 存在；当前排队行数=' + reqs.length + '（迁移 202612050001 已应用）');
  for (const r of reqs.slice(0, 10)) console.log('  排队中: user=' + String(r.user_id).slice(0, 8) + ' at=' + r.requested_at);
} catch (e) {
  console.log('>>> community_sync_requests 查询失败 → 迁移 202612050001_sync_requests 很可能未应用到生产库: ' + e.message);
}
// 聚焦：post-austria-history 的最近 revision（卡片显示 #39，但最新是 #40——查清 #40 何时创建、状态如何）
const austria = items.find(i => i.slug === 'post-austria-history');
if (austria) {
  const recent = await q('content_revisions', 'id,revision_no,status,created_at,submitted_at,resolved_at', 'item_id=eq.' + austria.id + '&order=revision_no.desc&limit=6');
  console.log('\n=== post-austria-history 最近 6 个 revision（号:id:状态:创建:解决） ===');
  for (const r of recent) console.log('  #' + r.revision_no + ' ' + String(r.id).slice(0, 8) + ' ' + r.status + ' 创建=' + (r.created_at || '') + ' 解决=' + (r.resolved_at || '-'));
  // 用 supabase-js 生成的真实嵌入查询语法（content_revisions.order / .limit）复现 listItems 的取值
  const embedRes = await fetch(url + '/rest/v1/content_items?select=slug,content_revisions!content_revisions_item_id_fkey(revision_no,status)&content_revisions.order=revision_no.desc&content_revisions.limit=1&slug=eq.post-austria-history', { headers: H });
  const embedData = await embedRes.json().catch(() => null);
  console.log('\n=== 嵌入查询（content_revisions.order=revision_no.desc & limit=1）HTTP ' + embedRes.status + ' ===');
  if (Array.isArray(embedData) && embedData[0]) {
    const cr = embedData[0].content_revisions;
    console.log('  content_revisions[0].revision_no =', cr && cr[0] ? cr[0].revision_no : '(空)', '← 应为 40');
    console.log('  完整返回:', JSON.stringify(embedData[0]).slice(0, 300));
  } else console.log(JSON.stringify(embedData).slice(0, 300));
  // 修复后结构：单个 content_revisions 嵌入（排序+limit）与 community_publication_state / content_deletion_requests 共存，验证互不干扰
  const fixedRes = await fetch(url + '/rest/v1/content_items?select=slug,community_publication_state(status,published_revision_id),content_revisions!content_revisions_item_id_fkey(revision_no,status),content_deletion_requests(status,decision_reason)&content_revisions.order=revision_no.desc&content_revisions.limit=1&slug=eq.post-austria-history', { headers: H });
  const fixedData = await fixedRes.json().catch(() => null);
  console.log('\n=== 修复后结构（无 pending_revisions）HTTP ' + fixedRes.status + ' ===');
  if (Array.isArray(fixedData) && fixedData[0]) {
    const cr = fixedData[0].content_revisions;
    console.log('  content_revisions[0].revision_no =', cr && cr[0] ? cr[0].revision_no : '(无)', '← 应为 40');
    const pub = fixedData[0].community_publication_state;
    console.log('  publication_state[0].status =', pub && pub[0] ? pub[0].status : '(无)');
  } else console.log(JSON.stringify(fixedData).slice(0, 300));
}
