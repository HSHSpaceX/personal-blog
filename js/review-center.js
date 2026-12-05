(function(){
 'use strict';
 var root=document.getElementById('reviewWorkspace');if(!root)return;
 var auth=window.BlogAuth,data=window.CommunityData,schema=window.CommunitySchema,offset=0,generation=0,selected=null,busy=null,detailSerial=0,actorId=null;
 var $=function(id){return document.getElementById('review'+id);};
 function Review_Node(tag,text){var n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;}
 function Review_Active(t){return t===generation&&auth.user()&&auth.isAdmin();}
 async function Review_RPC(name,args){auth.requireAdmin();var r=await auth.client().rpc(name,args);if(r.error)throw Error(data.errorMessage(r.error));return r.data;}
 function Review_Status(text){$('Status').textContent=text;}
 function Review_EntryAction(row){return row.kind==='deletion'?'删除申请':row.is_edit?'修改':'新发布';}
 function Review_CloseDetail(){selected=null;detailSerial++;root.classList.remove('has-detail');$('Detail').hidden=true;}
 async function Review_Load(){var t=++generation;actorId=auth.user()&&auth.isAdmin()?auth.user().id:null;Review_CloseDetail();try{var rows=await Review_RPC('community_review_queue',{p_type:$('Type').value,p_status:$('Filter').value,p_search:$('Search').value,p_newest:$('Sort').value==='newest',p_limit:20,p_offset:offset});if(!Review_Active(t))return;$('Queue').replaceChildren();rows.forEach(function(r){var b=Review_Node('button');b.type='button';b.className='review-entry';b.append(Review_Node('strong',r.title),Review_Node('span',(r.author.display_name||r.author.username||r.author_id)+' · '+r.type+' · '+Review_EntryAction(r)),Review_Node('time',r.submitted||''));b.onclick=function(){if(Review_Active(t))Review_Show(r,t);};$('Queue').appendChild(b);});$('Prev').disabled=offset===0;$('Next').disabled=rows.length<20;$('Page').textContent='第 '+(offset/20+1)+' 页';if(!rows.length)$('Queue').appendChild(Review_Node('p','此筛选下暂无内容。'));Review_Status('');}catch(e){if(Review_Active(t))Review_Status(e.message);}}
 async function Review_Body(body,type,target,t,serial){target.replaceChildren();var refs=(body.asset_ids||[]).concat((body.photos||[]).map(function(p){return p.asset_id;}));if(body.document)target.innerHTML=schema.renderDocument(body.document,refs,type==='article'?100000:2000);else target.appendChild(Review_Node('p',body.text||body.description||''));for(var id of refs){try{var asset=await data.signedAsset(id);if(!Review_Active(t)||serial!==detailSerial)return;var n=Review_Node(asset.asset.mime_type.startsWith('image/')?'img':asset.asset.mime_type==='video/mp4'?'video':'a');if(n.tagName==='A'){n.href=asset.url;n.textContent=asset.asset.original_name;n.rel='noopener noreferrer';n.target='_blank';}else {n.src=asset.url;n.alt=asset.asset.original_name;if(n.tagName==='VIDEO'){n.controls=true;n.playsInline=true;}}target.appendChild(n);setTimeout(function(){if(n.isConnected)n.replaceWith(Review_Node('p','媒体预览过期，请重新选择版本。'));},Math.max(0,asset.expiresAt-Date.now()));}catch(e){if(Review_Active(t)&&serial===detailSerial)target.appendChild(Review_Node('p','媒体读取失败：'+e.message));}}}
 async function Review_Show(row,t){
  if(busy)return;
  var serial=++detailSerial,deletion=row.kind==='deletion';
  selected=row;$('Detail').hidden=false;root.classList.add('has-detail');
  $('Title').textContent=row.title;
  $('Meta').textContent=(row.author.display_name||row.author.username||'已注销用户')+' · '+row.type+' · '+Review_EntryAction(row)+(row.review_due?' · 周期必审关口':'')+' · '+row.status;
  $('Reason').value='';$('Decisions').hidden=row.status!=='pending';$('Restore').hidden=row.status!=='trashed';
  var decisions=$('Decisions');
  decisions.querySelector('label').textContent=deletion?'拒绝删除的原因':'退回 / 拒绝原因';
  decisions.querySelector('[data-review-decision="approved"]').textContent=deletion?'批准删除':'通过';
  decisions.querySelector('[data-review-decision="returned"]').textContent=deletion?'拒绝删除':'退回修改';
  decisions.querySelector('[data-review-decision="trashed"]').hidden=deletion;
  $('Previous').hidden=true;$('Previous').open=false;
  try{
   if(deletion){
    $('Body').replaceChildren(Review_Node('p',row.body.reason||'作者未填写删除原因。'));
    if(row.body.decision_reason)$('Body').append(Review_Node('p','拒绝理由 · '+row.body.decision_reason));
   }else await Review_Body(row.body,row.type,$('Body'),t,serial);
   if(!Review_Active(t)||serial!==detailSerial)return;
   $('Previous').querySelector('summary').textContent=deletion?'查看申请删除的公开版本':'对照原公开版本';
   $('Previous').hidden=!Object.keys(row.previous_body||{}).length;
   if(!$('Previous').hidden)await Review_Body(row.previous_body,row.type,$('PreviousBody'),t,serial);
  }catch(e){if(Review_Active(t)&&serial===detailSerial)Review_Status(e.message);}
  if(Review_Active(t)&&serial===detailSerial&&innerWidth<=700)$('Detail').scrollIntoView({block:'start'});
 }
 async function Review_Decide(choice){
  if(busy||!selected||selected.status!=='pending')return;
  var row=selected,t=generation,deletion=row.kind==='deletion',reason=choice==='approved'?null:$('Reason').value.trim();
  if(choice!=='approved'&&!reason){Review_Status(deletion?'请填写拒绝删除的原因。':'退回或拒绝必须填写原因。');$('Reason').focus();return;}
  if(deletion&&choice==='approved'&&!window.confirm('批准删除《'+row.title+'》？内容将在同步部署后下架。'))return;
  var operation={};busy=operation;$('Decisions').querySelectorAll('button').forEach(function(b){b.disabled=true;});
  try{
   if(deletion)await data.reviewDeletion(row.id,choice==='approved'?'approved':'rejected',reason);
   else{
    await window.BackendCapabilities.requireUpgrade();if(!Review_Active(t))return;
    await Review_RPC('community_review_entry',{p_kind:row.kind,p_id:row.id,p_decision:choice,p_reason:reason,p_expected:row.kind==='comment'?row.body.text:null});
    if(row.kind==='content'&&choice==='approved'&&Review_Active(t))data.requestAutomaticSync?.();
   }
   if(!Review_Active(t))return;
   var refreshed=Review_Load(),refreshGeneration=generation;
   await refreshed;
   if(!Review_Active(refreshGeneration))return;
   Review_Status(deletion?(choice==='approved'?'删除申请已通过，等待站点同步部署。':'已拒绝删除申请。'):'决策已保存。批准内容仍需服务器同步和部署。');
   document.dispatchEvent(new Event('blog-review-change'));document.dispatchEvent(new Event('blog-messages-change'));
  }catch(e){if(Review_Active(t))Review_Status(e.message);}
  finally{if(busy===operation){busy=null;$('Decisions').querySelectorAll('button').forEach(function(b){b.disabled=false;});}}
 }
 ['approved','returned','trashed'].forEach(function(choice){document.querySelector('[data-review-decision="'+choice+'"]').onclick=function(){Review_Decide(choice);};});
 async function Review_Restore(){
  if(busy||!selected||selected.status!=='trashed')return;
  var operation={},t=generation,row=selected,button=$('Restore');
  busy=operation;button.disabled=true;Review_Status('正在恢复编辑权限…');
  try{
   await window.BackendCapabilities.requireUpgrade();
   if(!Review_Active(t))return;
   if(row.kind==='content')await data.restore(row.id);
   else await Review_RPC('community_restore_comment',{p_kind:row.kind,p_id:row.id});
   if(!Review_Active(t))return;
   var refreshed=Review_Load(),refreshGeneration=generation;
   await refreshed;
   if(Review_Active(refreshGeneration))Review_Status(row.kind==='content'?'已允许作者重新编辑投稿。':'已恢复编辑权限。作者可以在「我的评论」中修改并重新提交。');
  }catch(e){if(Review_Active(t))Review_Status(e.message);}
  finally{if(busy===operation){busy=null;button.disabled=false;}}
 }
 $('Restore').onclick=Review_Restore;
 $('Back').onclick=Review_CloseDetail;$('Refresh').onclick=function(){offset=0;Review_Load();};$('Prev').onclick=function(){offset=Math.max(0,offset-20);Review_Load();};$('Next').onclick=function(){offset+=20;Review_Load();};
 window.addEventListener('workspace-route-change',function(e){if(e.detail.route==='review-center')Review_Load();});document.addEventListener('blog-auth-change',function(){var next=auth.user()&&auth.isAdmin()?auth.user().id:null;if(next===actorId)return;actorId=next;generation++;busy=null;Review_CloseDetail();$('Restore').disabled=false;$('Decisions').querySelectorAll('button').forEach(function(b){b.disabled=false;});$('Queue').replaceChildren();$('Body').replaceChildren();$('PreviousBody').replaceChildren();Review_Status('');});
})();
