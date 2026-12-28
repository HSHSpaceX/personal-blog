(function(){
 'use strict';
 var auth=window.BlogAuth,data=window.BlogData,cards=window.PublicCards;
 var generation=0;
 var dateFormat=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'});
 function localDate(value){var d=new Date(value);return Number.isFinite(d.getTime())?dateFormat.format(d):String(value||'').slice(0,10);}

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
  var owner={username:'hshspacex',displayName:'HSH(站长)',avatarUrl:'assets/icon.jpg'};
  if(window.COMMUNITY_PUBLIC&&Array.isArray(window.COMMUNITY_PUBLIC.items)){var ci=window.COMMUNITY_PUBLIC.items.filter(function(i){return i.id===id;})[0];if(ci&&ci.author)owner={username:ci.author.username||'',displayName:ci.author.display_name||'',avatarUrl:ci.author.avatar_url||''};}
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
   like.disabled=true;
   try{await data.toggleLike('content',id);await Discussion_Likes();}
   catch(error){if(token===generation&&!(error&&error.cancelled))status.textContent=error.message;}
   finally{like.disabled=false;}
  };

  var form=cards.node('form',undefined,'comment-form');
  var replyBanner=cards.node('div',undefined,'comment-reply-banner');replyBanner.hidden=true;
  function Discussion_ClearReply(){reply=null;replyBanner.hidden=true;replyBanner.replaceChildren();}
  function Discussion_SetReply(c){
   reply=c.id;
   var nick=c.guest_name||c.display_name||c.username||'读者';
   if(window.GuestIdentity&&window.GuestIdentity.replyBannerHTML)replyBanner.innerHTML=window.GuestIdentity.replyBannerHTML(nick,'');
   else replyBanner.textContent='回复 @'+nick;
   replyBanner.hidden=false;
   if(editor)editor.focus();else input.focus();
  }
  replyBanner.addEventListener('click',function(event){if(event.target.closest('.comment-reply-cancel')){Discussion_ClearReply();if(editor)editor.focus();else input.focus();}});
  var input=cards.node('textarea');input.rows=3;input.maxLength=2000;input.placeholder='写下你的评论…';input.setAttribute('aria-label','图册评论');
  var foot=cards.node('div',undefined,'comment-form-foot');
  var send=cards.node('button','提交评论','comment-submit');send.type='submit';
  foot.append(send);form.append(replyBanner,input,foot);slot.append(form);
  var guestFields=window.GuestIdentity&&window.GuestIdentity.mountFields?window.GuestIdentity.mountFields(form,input):null;
  var editor=window.CommentEditor?.enhance(input,{placeholder:'写下评论，支持 Markdown 与图片…',
   draftKey:window.DraftStore?.scope('comment','community-'+id,auth.user()?.id||'anon')});

  async function Discussion_Page(){
   var result=await auth.client().rpc('community_public_comments_v2',{p_item_id:id,p_limit:20,p_offset:offset});
   if(result&&result.error&&(['PGRST202','42883'].includes(result.error.code)||/Could not find the function/i.test(result.error.message||'')))result=await auth.client().rpc('community_public_comments',{p_item_id:id,p_limit:20,p_offset:offset});
   if(token!==generation)return;
   if(result.error)throw result.error;
   list.replaceChildren();paging.replaceChildren();
   result.data.forEach(function(c){
    var row=cards.node('article',undefined,'comment-item');
    var meta=cards.node('div',undefined,'album-comment-meta');
    var date=cards.node('time',localDate(c.created_at));date.dateTime=c.created_at;
    var guestInfo=c.guest_id?{id:c.guest_id,provider:c.guest_provider,name:c.guest_name||'',githubLogin:c.guest_login||'',avatarUrl:c.guest_avatar||'',emailHint:c.guest_hint||'',website:c.guest_website||''}:null;
    var encourage=guestInfo?null:window.Encouragements?.commentButton(c);
    var points=guestInfo?null:window.ShiguangPoints?.comment(c);
    var commentMenu=window.GuestIdentity&&window.GuestIdentity.commentMenu?window.GuestIdentity.commentMenu({
     encourageId:encourage?c.id:'',
     pointsId:points?c.id:'',
     pointsLabel:c.nick||c.display_name||c.username||'',
     pointsHidden:points?points.button.hidden:false
    }):'';
    if(guestInfo){
     var guestAuthor=cards.node('span',undefined,'public-author guest-author');
     var guestImg=cards.node('img');guestImg.src=/^(https:\/\/|assets\/guest-avatars\/)/.test(guestInfo.avatarUrl)?guestInfo.avatarUrl:'assets/avatar-default.jpg';guestImg.alt=(guestInfo.name||'访客')+'的头像';guestImg.width=36;guestImg.height=36;guestImg.loading='lazy';
     guestAuthor.appendChild(guestImg);var guestNameEl=guestInfo.website?cards.node('a',guestInfo.name||'访客','guest-name-link'):cards.node('strong',guestInfo.name||'访客');if(guestInfo.website){guestNameEl.href='https://'+guestInfo.website;guestNameEl.target='_blank';guestNameEl.rel='noopener nofollow';guestNameEl.title='访问他的网站';}guestAuthor.appendChild(guestNameEl);
     if(window.GuestIdentity){var guestBadges=cards.node('span',undefined,'guest-badges');guestBadges.innerHTML=window.GuestIdentity.cardHTML(guestInfo)+window.GuestIdentity.levelHTML();guestAuthor.appendChild(guestBadges);}
     meta.append(guestAuthor);
    }else meta.append(cards.author(c));
    var authorBadgeHTML=window.GuestIdentity&&window.GuestIdentity.authorBadge?window.GuestIdentity.authorBadge(c,owner):'';
    if(authorBadgeHTML){var badgeSlot=cards.node('span',undefined,'author-badge-slot');badgeSlot.innerHTML=authorBadgeHTML;meta.append(badgeSlot);}
    var side=cards.node('span',undefined,'album-comment-side');side.append(date);
    if(commentMenu){var moreSlot=cards.node('span',undefined,'comment-more-slot');moreSlot.innerHTML=commentMenu;side.append(moreSlot);}
    meta.append(side);
    var body=cards.node('div',undefined,'comment-content');
    if(window.CommentMarkdown)body.innerHTML=window.CommentMarkdown.buildHtml(c.content,document.baseURI);
    else body.textContent=c.content;
    if(c.parent_id)row.append(meta,cards.node('p','回复评论','comment-parent-hint'),body);
    else row.append(meta,body);
    var actions=cards.node('div',undefined,'comment-foot');
    var clientHTML=window.GuestIdentity&&window.GuestIdentity.clientLabel?window.GuestIdentity.clientLabel(c):'';
    if(clientHTML){var clientSlot=cards.node('span',undefined,'comment-client-slot');clientSlot.innerHTML=clientHTML;actions.append(clientSlot);}
    var button=cards.node('button','回复','comment-reply-btn');button.type='button';
    button.onclick=function(){Discussion_SetReply(c);};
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
   if(!body||Array.from(body).length>2000){status.textContent='请输入 1–2000 字的评论。';return;}
   if(send.disabled)return;
   send.disabled=true;
   try{
    if(!actor){
     /* 未登录访客：先确认访客身份（名字+邮箱或 GitHub），再以访客身份评论（纯文字）。 */
     var guest=window.GuestIdentity;if(!guest){status.textContent='访客评论暂时不可用，请稍后再试。';return;}
     if(Array.from(body).length>1000){status.textContent='游客评论不能超过 1000 字，登录后可发表更长评论。';return;}
     if(/!\[[^\]]*\]\(/.test(body)||/<\s*(?:img|picture|svg|video|audio|iframe|object|embed)\b/i.test(body)||/data:image\//i.test(body)||/https?:\/\/[^\s)]+\.(?:png|jpe?g|gif|webp|svg|bmp|avif)\b/i.test(body)){status.textContent='访客评论不支持图片，请用文字和链接。';return;}
     var info=guestFields?guestFields.values():{name:'',email:'',githubLinked:false,token:guest.token()};
     if(!info.githubLinked){
      if(!info.name){status.textContent='请填写你的名字。';return;}
      if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(info.email)){status.textContent='请填写正确的邮箱地址（用于接收回复提醒，不会公开）。';return;}
     }
     var saved=await data.addGuestComment('community-'+id,body,{token:info.token||'',name:info.githubLinked?'':info.name,email:info.githubLinked?'':info.email,avatar:info.githubLinked?undefined:info.avatarSend,website:info.githubLinked?undefined:info.websiteSend,parentId:reply});
     if(token!==generation)return;
     guest.absorb(saved);
     input.value='';Discussion_ClearReply();offset=0;
     status.textContent='评论已提交，审核通过后公开。';
     await Discussion_Page();
     return;
    }
    await data.addComment('community-'+id,body,reply);
    if(token!==generation||auth.user()?.id!==actor)return;
    input.value='';Discussion_ClearReply();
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
