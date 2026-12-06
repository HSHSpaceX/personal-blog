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
console.log('类型 | slug | published_rev | 状态 | desired | 状态pub_rev | 最新rev(号:状态) | 标记');
let mismatch = 0;
for (const it of items) {
  if (it.deleted_at) continue;
  const st = stateByItem.get(it.id);
  const lr = latestRev.get(it.id);
  const latestApproved = lr && lr.status === 'approved';
  const statePublished = st && st.status === 'published';
  const pubMatchesItem = st && st.published_revision_id === it.published_revision_id;
  const flag = (latestApproved && !statePublished) ? '  <<< 卡住(已批准未发布)' : (!pubMatchesItem && statePublished ? '  <<< 状态rev与item不符' : '');
  if (flag) mismatch++;
  console.log([it.content_type, it.slug, short(it.published_revision_id), st ? st.status : '无状态行', short(st && st.desired_revision_id), short(st && st.published_revision_id), lr ? (lr.revision_no + ':' + lr.status) : '无', flag].join(' | '));
  if (st && st.last_error) console.log('    last_error=' + st.last_error + ' last_attempt=' + (st.last_attempt_at || ''));
}
console.log('卡住/不符项: ' + mismatch);
// 自动同步认领表（迁移 202612050001_sync_requests）：查不到说明该迁移未应用到生产库，自动同步会静默失效。
try {
  const reqs = await q('community_sync_requests', 'user_id,requested_at');
  console.log('community_sync_requests 存在；当前排队行数=' + reqs.length + '（迁移 202612050001 已应用）');
  for (const r of reqs.slice(0, 10)) console.log('  排队中: user=' + String(r.user_id).slice(0, 8) + ' at=' + r.requested_at);
} catch (e) {
  console.log('>>> community_sync_requests 查询失败 → 迁移 202612050001_sync_requests 很可能未应用到生产库: ' + e.message);
}
