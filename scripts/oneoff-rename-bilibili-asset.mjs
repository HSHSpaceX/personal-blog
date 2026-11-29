/* 一次性数据修复：把成员 moya 资源里 Bilibili 截图的 original_name 从多点文件名归一化为单点。
 * 仅改展示名；文件内容、object_path、mime/size、引用关系均不动。可逆（原名记录在会话日志）。
 * 背景：Publisher 的防伪装扩展名契约要求 original_name 基点无点（测试锁定），多点名导致 sync 持续 INVALID_MEDIA。
 * 原值: Screenshot_20251122_210356_tv.danmaku.bili_edit_1583692739221544.jpg
 * 新值: Screenshot_20251122_210356_tv_danmaku_bili_edit_1583692739221544.jpg
 */
const URL_BASE=process.env.SUPABASE_URL, KEY=process.env.SUPABASE_SERVICE_ROLE_KEY;
if(!URL_BASE?.trim()||!KEY?.trim()){console.error('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing');process.exit(2);}
const ASSET_ID='e3ad89d3-bbad-4108-95f2-1e2c50b95b7e';
const OWNER_ID='68ea532b-e1ce-4404-a2ce-8eb5dc47b2c6';
const OLD_NAME='Screenshot_20251122_210356_tv.danmaku.bili_edit_1583692739221544.jpg';
const NEW_NAME='Screenshot_20251122_210356_tv_danmaku_bili_edit_1583692739221544.jpg';
// 写入前先按 Publisher 契约校验新名，避免把一次失败换成另一次失败。
if(!new RegExp('^[^.]+\\.(jpe?g)$','i').test(NEW_NAME)||NEW_NAME.length>255||/[\\/\x00-\x1f]/.test(NEW_NAME)){
  console.error('new name would still fail the publisher contract; aborting without writing');process.exit(1);
}
const hdr={apikey:KEY,Authorization:'Bearer '+KEY,'Content-Type':'application/json'};
const base=URL_BASE+'/rest/v1/user_assets?id=eq.'+ASSET_ID+'&owner_id=eq.'+OWNER_ID;
// 1) 确认资源存在且当前正是待修复的旧值（防止覆盖已被改过的状态）。
const beforeRes=await fetch(base,{headers:{...hdr,Accept:'application/json'}});
const before=await beforeRes.json().catch(()=>null);
if(!beforeRes.ok||!Array.isArray(before)||before.length!==1){
  console.error('pre-check failed HTTP '+beforeRes.status+' rows='+(before?before.length:'?'));process.exit(1);
}
if(before[0].original_name!==OLD_NAME){
  console.log('name is not the expected old value; current='+before[0].original_name);
  console.log(before[0].original_name===NEW_NAME?'already fixed, nothing to do':'unrecognized state, aborting without writing');
  process.exit(before[0].original_name===NEW_NAME?0:1);
}
// 2) 只改 original_name（触发器允许；identity 字段一律不动）。
const res=await fetch(base,{method:'PATCH',headers:{...hdr,Prefer:'return=representation'},body:JSON.stringify({original_name:NEW_NAME})});
const rows=await res.json().catch(()=>null);
if(!res.ok||!Array.isArray(rows)||rows.length!==1){
  console.error('rename failed HTTP '+res.status+' '+(rows?JSON.stringify(rows).slice(0,300):'no body'));process.exit(1);
}
// 3) 确认写后的新值。
if(rows[0].original_name!==NEW_NAME){console.error('post-state unexpected: current='+rows[0].original_name);process.exit(1);}
console.log('renamed asset '+rows[0].id+': '+OLD_NAME+' -> '+rows[0].original_name);
