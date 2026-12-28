(function () {
  'use strict';
  var auth=window.BlogAuth,data=window.CommentEditData,$=function(id){return document.getElementById(id);};
  var generation=0,offset=0,queueOffset=0,selected=null,draft=null;
  var store=window.DraftStore,box=$('accountCommentText');
  function node(tag,text,cls){var n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;}
  var dateFormat=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'});
  function localDate(value){var d=new Date(value);return Number.isFinite(d.getTime())?dateFormat.format(d):String(value||'').slice(0,10);}
  function active(t){return t===generation&&!!auth.user();}
  function message(text){$('accountCommentsStatus').textContent=text;}
  function button(row,text,fn){var b=node('button',text,'btn');b.type='button';b.addEventListener('click',async function(){var t=generation;b.disabled=true;try{auth.requireUser();await fn(t);}catch(e){if(active(t))message(e.message);}finally{b.disabled=false;}});row.appendChild(b);}
  function AccountComment_SaveDraft(){
    if(!draft||!draft.dirty)return;
    if(box.value.trim()){
      if(!store.save(draft.key,{text:box.value}))return;
    }else store.clear(draft.key);
    draft.dirty=false;
  }
  function clear(){AccountComment_SaveDraft();draft=null;generation++;selected=null;offset=0;queueOffset=0;['accountCommentsList','accountCommentQueue','accountCommentsStatus','accountCommentIdentity'].forEach(function(id){$(id).replaceChildren();});$('accountCommentEditor').hidden=true;box.value='';}
  function editor(c){
    AccountComment_SaveDraft();
    selected=c;draft=store?{key:store.scope('comment-edit',auth.requireUser().id,c.id),dirty:false}:null;
    var record=draft&&store.load(draft.key);
    $('accountCommentEditor').hidden=false;
    box.value=record&&record.payload&&record.payload.text || (c.latest_edit?c.latest_edit.proposed_content:c.content);
    if(window.CommentEditor)window.CommentEditor.enhance(box,{draftKey:false,placeholder:'修改后的评论内容'});
    $('accountCommentIdentity').textContent='评论 / '+c.post_slug+' · '+c.status;
  }
  async function mine(t){var rows=await data.mine(offset);if(!active(t))return;$('accountCommentsList').replaceChildren();
    rows.forEach(function(c){var row=node('article',undefined,'public-content-card');row.appendChild(node('p',c.post_slug+' · '+localDate(c.created_at)+' · '+c.status));
      var contentEl=node('div',undefined,'public-text comment-body');
      if(window.CommentMarkdown){contentEl.innerHTML=window.CommentMarkdown.buildHtml(c.content,document.baseURI);}else{contentEl.textContent=c.content;}
      row.appendChild(contentEl);
      if(c.rejection_reason&&c.status==='rejected')row.appendChild(node('p','初次审核驳回原因：'+c.rejection_reason,'public-text'));
      if(c.latest_edit){row.appendChild(node('p','最新编辑：'+c.latest_edit.status));if(c.latest_edit.rejection_reason)row.appendChild(node('p','驳回原因：'+c.latest_edit.rejection_reason,'public-text'));}
      if(!(c.status==='approved'&&c.latest_edit&&c.latest_edit.status==='pending'&&!auth.isAdmin())){button(row,'编辑我的评论',function(){editor(c);});var _eb=row.lastElementChild;if(_eb){_eb.innerHTML='<img class="action-icon" src="assets/edit-line-256.png" alt="" aria-hidden="true">';_eb.setAttribute('title','编辑我的评论');_eb.setAttribute('aria-label','编辑我的评论');}}
      $('accountCommentsList').appendChild(row);});if(!rows.length)$('accountCommentsList').appendChild(node('p','暂无自己的评论。'));
    $('accountCommentsPrev').disabled=offset===0;$('accountCommentsNext').disabled=rows.length<20;
  }
  function reviewCard(e){var row=node('article',undefined,'public-content-card');row.appendChild(node('p','评论编辑 · '+localDate(e.created_at)));
    var prevEl=node('div',undefined,'public-text comment-body');if(window.CommentMarkdown){prevEl.innerHTML=window.CommentMarkdown.buildHtml(e.previous_content,document.baseURI);}else{prevEl.textContent=e.previous_content;}
    var propEl=node('div',undefined,'public-text comment-body');if(window.CommentMarkdown){propEl.innerHTML=window.CommentMarkdown.buildHtml(e.proposed_content,document.baseURI);}else{propEl.textContent=e.proposed_content;}
    row.appendChild(node('p','原正文：'));row.appendChild(prevEl);row.appendChild(node('p','新正文：'));row.appendChild(propEl);
    var reason=node('textarea');reason.maxLength=2000;reason.rows=2;reason.setAttribute('aria-label','拒绝此评论编辑的原因');row.appendChild(reason);
    button(row,'通过评论编辑',async function(t){auth.requireAdmin();await data.review(e.id,'approved',null);if(active(t))await refresh();});
    button(row,'拒绝评论编辑',async function(t){auth.requireAdmin();if(!reason.value.trim())throw Error('拒绝必须填写原因。');await data.review(e.id,'rejected',reason.value.trim());if(active(t))await refresh();});return row;
  }
  async function queue(t){if(!auth.isAdmin())return;var rows=await data.queue(queueOffset);if(!active(t)||!auth.isAdmin())return;$('accountCommentQueue').replaceChildren();rows.forEach(function(e){$('accountCommentQueue').appendChild(reviewCard(e));});if(!rows.length)$('accountCommentQueue').appendChild(node('p','暂无待审评论编辑。'));$('accountCommentQueuePrev').disabled=queueOffset===0;$('accountCommentQueueNext').disabled=rows.length<20;}
  async function refresh(){var t=++generation;try{auth.requireUser();await mine(t);await queue(t);if(!active(t))return;var params=new URLSearchParams(location.search);
    if(params.get('comment')){var c=await data.ownComment(params.get('comment'));if(active(t))editor(c);}
    if(params.get('edit')){var e=await data.getEdit(params.get('edit'));if(!active(t))return;
      if(e.author_id===auth.user().id){var own=await data.ownComment(e.comment_id);if(active(t))editor(own);}
      else if(auth.isAdmin())$('accountCommentQueue').replaceChildren(e.status==='pending'?reviewCard(e):node('p','该编辑已处理：'+e.status));
    }
  }catch(e){if(active(t))message(e.message);}}
  [['accountCommentsRefresh',function(t){return mine(t);}],['accountCommentsPrev',function(t){offset=Math.max(0,offset-20);return mine(t);}],['accountCommentsNext',function(t){offset+=20;return mine(t);}],
  ['accountCommentQueuePrev',function(t){queueOffset=Math.max(0,queueOffset-20);return queue(t);}],['accountCommentQueueNext',function(t){queueOffset+=20;return queue(t);}]]
  .forEach(function(entry){$(entry[0]).addEventListener('click',async function(){try{auth.requireUser();await entry[1](generation);}catch(e){message(e.message);}});});
  $('accountCommentSubmit').addEventListener('click',async function(){
    var t=generation,target=selected,editing=draft,text=box.value,submit=$('accountCommentSubmit');
    try{
      auth.requireUser();if(!target)throw Error('请选择自己的评论。');
      if(!text.trim()||Array.from(text).length>2000)throw Error('评论须为 1–2000 字。');
      submit.disabled=true;AccountComment_SaveDraft();await data.save(target.id,text);
      if(!active(t))return;
      if(selected===target&&text===box.value){
        $('accountCommentEditor').hidden=true;
        if(editing)store.clear(editing.key);
        draft=null;
        await refresh();
      }else{
        var saved=editing&&store.load(editing.key);
        if(saved&&saved.payload&&saved.payload.text===text)store.clear(editing.key);
        await mine(t);
      }
      message('评论修改已提交，通过前保留原公开正文。');
    }catch(e){if(active(t))message(e.message);}finally{submit.disabled=false;}
  });
  if(store){
    var commentDraftSoon=store.debounce(AccountComment_SaveDraft,500);
    box.addEventListener('input',function(){if(draft){draft.dirty=true;commentDraftSoon();}});
    window.addEventListener('pagehide',AccountComment_SaveDraft);
  }
  window.AccountComments={clear:clear,refresh:refresh};
})();
