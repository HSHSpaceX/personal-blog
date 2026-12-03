(function(){
 'use strict';
 var auth=window.BlogAuth,data=window.BlogData,cards=window.PublicCards;
 var generation=0;

 function Discussion_Clear(){
  generation++;
  var slot=document.getElementById('communityDiscussion');
  if(slot){slot.hidden=true;slot.replaceChildren();}
 }

 async function Discussion_Show(id,toolbar){
  Discussion_Clear();
  if(!id||!cards)return;
  var token=generation,offset=0,reply=null,slot=document.getElementById('communityDiscussion');
  if(!slot){
   slot=cards.node('section',undefined,'comments-section album-discussion');slot.id='communityDiscussion';
   document.getElementById('albumView').append(slot);
  }
  slot.hidden=false;
  var title=cards.node('h2','评论与回复','comments-title');
  var list=cards.node('div',undefined,'comment-list');
  var paging=cards.node('div',undefined,'album-discussion-paging');
  var status=cards.node('p',undefined,'status-line');status.setAttribute('role','status');
  slot.append(title,list,paging,status);

  var like=cards.node('button',undefined,'glass-action album-like');like.type='button';
  like.setAttribute('aria-label','点赞');like.setAttribute('aria-pressed','false');
  like.innerHTML='<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 21s-7.6-4.9-10-9.4C.4 8.5 2.5 4.9 6 4.9c2 0 3.4 1.1 4.2 2.4h3.6c.8-1.3 2.2-2.4 4.2-2.4 3.5 0 5.6 3.6 4 6.7C19.6 16.1 12 21 12 21z"/></svg><span>…</span>';
  toolbar.prepend(like);
  async function Discussion_Likes(){
   var likes=await data.likes('content',[id]);
   if(token!==generation)return;
   var result=likes[id]||{count:0,liked:false};
   like.querySelector('span').textContent=String(result.count);
   like.setAttribute('aria-pressed',String(result.liked));
   like.setAttribute('aria-label',result.liked?'取消点赞':'点赞');
  }
  function Discussion_Login(){location.href='login.html?next='+encodeURIComponent(location.pathname+location.search+location.hash);}
  like.onclick=async function(){
   if(!auth.user()){Discussion_Login();return;}
   like.disabled=true;
   try{await data.toggleLike('content',id);await Discussion_Likes();}
   catch(error){if(token===generation)status.textContent=error.message;}
   finally{like.disabled=false;}
  };

  var form=cards.node('form',undefined,'comment-form');
  var input=cards.node('textarea');input.rows=3;input.maxLength=2000;input.placeholder='写下你的评论…';input.setAttribute('aria-label','图册评论');
  var foot=cards.node('div',undefined,'comment-form-foot');
  var send=cards.node('button','提交评论','comment-submit');send.type='submit';
  var cancel=cards.node('button','取消回复','comment-reply-btn');cancel.type='button';cancel.hidden=true;
  cancel.onclick=function(){reply=null;cancel.hidden=true;status.textContent='';};
  foot.append(send,cancel);form.append(input,foot);slot.append(form);
  var editor=window.CommentEditor?.enhance(input,{placeholder:'写下评论，支持 Markdown 与图片…',
   draftKey:window.DraftStore?.scope('comment','community-'+id,auth.user()?.id||'anon')});

  async function Discussion_Page(){
   var result=await auth.client().rpc('community_public_comments',{p_item_id:id,p_limit:20,p_offset:offset});
   if(token!==generation)return;
   if(result.error)throw result.error;
   list.replaceChildren();paging.replaceChildren();
   result.data.forEach(function(c){
    var row=cards.node('article',undefined,'comment-item');
    var meta=cards.node('div',undefined,'album-comment-meta');
    var date=cards.node('time',c.created_at.slice(0,10));date.dateTime=c.created_at;
    meta.append(cards.author(c),date);
    var body=cards.node('div',undefined,'comment-content');
    if(window.CommentMarkdown)body.innerHTML=window.CommentMarkdown.buildHtml(c.content,document.baseURI);
    else body.textContent=c.content;
    if(c.parent_id)row.append(meta,cards.node('p','回复评论','comment-parent-hint'),body);
    else row.append(meta,body);
    var actions=cards.node('div',undefined,'comment-foot');
    var encourage=window.Encouragements?.commentButton(c);
    if(encourage)actions.append(encourage);
    var points=window.ShiguangPoints?.comment(c);
    if(points)actions.append(points.button);
    var button=cards.node('button','回复','comment-reply-btn');button.type='button';
    button.onclick=function(){reply=c.id;cancel.hidden=false;status.textContent='回复 @'+(c.display_name||c.username||'读者');if(editor)editor.focus();else input.focus();};
    actions.append(button);row.append(actions);
    if(points)row.append(points.records);
    list.append(row);
   });
   window.ShiguangPoints?.loadComments(list);
   if(!result.data.length)list.append(cards.node('p','还没有评论。','empty-state'));
   if(offset||result.data.length===20){
    [['上一页',offset===0,-20],['下一页',result.data.length<20,20]].forEach(function(entry){
     var button=cards.node('button',entry[0],'glass-action');button.type='button';button.disabled=entry[1];
     button.onclick=async function(){
      var actions=Array.from(paging.children).map(function(item){var disabled=item.disabled;item.disabled=true;return {item:item,disabled:disabled};});
      offset+=entry[2];
      try{await Discussion_Page();}
      catch(error){if(token===generation){offset-=entry[2];status.textContent=error.message;actions.forEach(function(action){action.item.disabled=action.disabled;});}}
     };
     paging.append(button);
    });
   }
   window.SiteLightbox?.watch(list);
  }

  form.onsubmit=async function(event){
   event.preventDefault();
   var actor=auth.user()?.id,body=input.value.trim();
   if(!actor){Discussion_Login();return;}
   if(!body||Array.from(body).length>2000){status.textContent='请输入 1–2000 字的评论。';return;}
   if(send.disabled)return;
   send.disabled=true;
   try{
    await data.addComment('community-'+id,body,reply);
    if(token!==generation||auth.user()?.id!==actor)return;
    input.value='';reply=null;cancel.hidden=true;
    var drafts=window.DraftStore;if(drafts)drafts.clear(drafts.scope('comment','community-'+id,actor));
    status.textContent='评论已提交，审核通过后公开。';offset=0;
    await Discussion_Page();
   } catch(error){if(token===generation)status.textContent=error.message;}
   finally{send.disabled=false;}
  };
  try{
   await auth.ready();if(token!==generation)return;
   await Promise.all([Discussion_Likes().catch(function(){like.querySelector('span').textContent='—';}),Discussion_Page()]);
   if(token===generation&&location.hash==='#communityDiscussion')slot.scrollIntoView({block:'start'});
  }catch(error){if(token===generation)status.textContent=error.message;}
 }

 window.CommunityDiscussion={clear:Discussion_Clear,show:Discussion_Show};
})();
