(function () {
  'use strict';
  var auth=window.BlogAuth,cards=window.PublicCards,slot=document.getElementById('profileDiscussion');
  var generation=0,item=null,offset=0,reply=null;
  function clear(){generation++;item=null;offset=0;reply=null;slot.replaceChildren();}
  function node(tag,text,cls){return cards.node(tag,text,cls);}
  var dateFormat=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'});
  function localDate(value){var d=new Date(value);return Number.isFinite(d.getTime())?dateFormat.format(d):String(value||'').slice(0,10);}
  /* 访客评论作者：头像 + 名字 + 邮箱/GitHub 卡片 + V0 访客（客人不能设置头像）。 */
  function guestAuthorRow(c){
    if(!c.guest_id)return null;
    var guestInfo={id:c.guest_id,provider:c.guest_provider||'email',name:c.guest_name||'',githubLogin:c.guest_login||'',avatarUrl:c.guest_avatar||'',emailHint:c.guest_hint||'',website:c.guest_website||''};
    var wrap=node('span',undefined,'public-author guest-author');
    var img=document.createElement('img');
    img.src=/^(https:\/\/|assets\/guest-avatars\/)/.test(guestInfo.avatarUrl)?guestInfo.avatarUrl:'assets/avatar-default.jpg';
    img.alt=(guestInfo.name||'访客')+'的头像';img.width=36;img.height=36;img.loading='lazy';
    wrap.appendChild(img);
    var nameEl;
    if(guestInfo.website){nameEl=node('a',guestInfo.name||'访客','guest-name-link');nameEl.href='https://'+guestInfo.website;nameEl.target='_blank';nameEl.rel='noopener nofollow';nameEl.title='访问他的网站';}
    else nameEl=node('strong',guestInfo.name||'访客');
    wrap.appendChild(nameEl);
    if(window.GuestIdentity){
      var badges=node('span',undefined,'guest-badges');
      badges.innerHTML=window.GuestIdentity.cardHTML(guestInfo)+window.GuestIdentity.levelHTML();
      wrap.appendChild(badges);
    }
    return wrap;
  }
  async function page(token){
    var result=await auth.client().rpc('community_public_comments_v2',{p_item_id:item,p_limit:20,p_offset:offset});
    if(result&&result.error&&(['PGRST202','42883'].includes(result.error.code)||/Could not find the function/i.test(result.error.message||'')))result=await auth.client().rpc('community_public_comments',{p_item_id:item,p_limit:20,p_offset:offset});
    if(result.error)throw result.error;if(token!==generation)return;
    slot.replaceChildren(node('h2','评论与回复'));
    var status=node('p',undefined,'status-line');status.setAttribute('role','status');slot.appendChild(status);
    var replyBanner=node('div',undefined,'comment-reply-banner');replyBanner.hidden=true;
    function clearReply(){reply=null;replyBanner.hidden=true;replyBanner.replaceChildren();}
    function setReplyTo(c){reply=c.id;var nick=c.guest_name||c.display_name||c.username||'读者';if(window.GuestIdentity&&window.GuestIdentity.replyBannerHTML)replyBanner.innerHTML=window.GuestIdentity.replyBannerHTML(nick,'');else replyBanner.textContent='回复 @'+nick;replyBanner.hidden=false;var ta=slot.querySelector('form textarea');if(ta)ta.focus();}
    replyBanner.addEventListener('click',function(event){if(event.target.closest('.comment-reply-cancel')){clearReply();var ta=slot.querySelector('form textarea');if(ta)ta.focus();}});
    var owner={username:'hshspacex',displayName:'HSH(站长)',avatarUrl:'assets/icon.jpg'};
    if(window.COMMUNITY_PUBLIC&&Array.isArray(window.COMMUNITY_PUBLIC.items)){var ci=window.COMMUNITY_PUBLIC.items.filter(function(i){return i.id===item;})[0];if(ci&&ci.author)owner={username:ci.author.username||'',displayName:ci.author.display_name||'',avatarUrl:ci.author.avatar_url||''};}
    result.data.forEach(function(c){
      var guestInfo=c.guest_id?true:false;
      var row=node('article',undefined,'public-content-card');
      row.appendChild(guestAuthorRow(c)||cards.author(c));
      var authorBadgeHTML=window.GuestIdentity&&window.GuestIdentity.authorBadge?window.GuestIdentity.authorBadge(c,owner):'';
      if(authorBadgeHTML){var badgeSlot=node('span',undefined,'author-badge-slot');badgeSlot.innerHTML=authorBadgeHTML;row.appendChild(badgeSlot);}
      row.appendChild(node('p',localDate(c.created_at),'muted'));
      var contentEl=node('div',undefined,'public-text comment-body');
      if(window.CommentMarkdown){contentEl.innerHTML=window.CommentMarkdown.buildHtml(c.content,document.baseURI);}else{contentEl.textContent=c.content;}
      row.appendChild(contentEl);
      if(c.parent_id)row.appendChild(node('p','回复评论','muted'));
      var actions=node('div',undefined,'comment-foot');
      var clientHTML=window.GuestIdentity&&window.GuestIdentity.clientLabel?window.GuestIdentity.clientLabel(c):'';
      if(clientHTML){var clientSlot=node('span',undefined,'comment-client-slot');clientSlot.innerHTML=clientHTML;actions.appendChild(clientSlot);}
      var encourage=guestInfo?null:window.Encouragements?.commentButton(c);
      var points=guestInfo?null:window.ShiguangPoints?.comment(c);
      var canEdit=!!(auth.user()&&c.author_id===auth.user().id);
      var menuHTML=window.GuestIdentity&&window.GuestIdentity.commentMenu?window.GuestIdentity.commentMenu({
        editHref:canEdit?'account.html?comment='+encodeURIComponent(c.id)+'#my-comments':'',
        encourageId:encourage?c.id:'',
        pointsId:points?c.id:'',
        pointsLabel:c.display_name||c.username||c.guest_name||'',
        pointsHidden:points?points.button.hidden:false
      }):'';
      if(menuHTML){var moreSlot=node('span',undefined,'comment-more-slot public-comment-more');moreSlot.innerHTML=menuHTML;row.appendChild(moreSlot);}
      var b=node('button','回复','comment-reply-btn');b.type='button';
      b.addEventListener('click',function(){setReplyTo(c);});
      actions.appendChild(b);
      if(actions.children.length)row.appendChild(actions);
      if(points)row.append(points.records);
      slot.appendChild(row);
    });
    window.ShiguangPoints?.loadComments(slot);
    if(!result.data.length)slot.appendChild(node('p','暂无公开评论。'));
    var paging=node('div',undefined,'admin-row');
    [['上一页评论',offset===0,-20],['下一页评论',result.data.length<20,20]].forEach(function(entry){var b=node('button',entry[0],'btn');b.type='button';b.disabled=entry[1];b.addEventListener('click',function(){offset+=entry[2];var request=++generation;page(request).catch(function(e){if(request===generation)status.textContent=e.message;});});paging.appendChild(b);});slot.appendChild(paging);
    var form=node('form'),label=node('label','发表评论（支持 Markdown 排版；未登录访客只能用文字）'),text=node('textarea'),send=node('button','提交评论','btn primary');
    text.maxLength=2000;text.rows=3;text.setAttribute('aria-label','评论正文');send.type='submit';form.append(replyBanner,label,text,send);slot.appendChild(form);
    var guestFields=window.GuestIdentity&&window.GuestIdentity.mountFields?window.GuestIdentity.mountFields(form,text):null;
    if(window.CommentEditor)window.CommentEditor.enhance(text,{placeholder:'写下评论，支持 **加粗**、*斜体*、[链接](url)、`代码`…'});
    form.addEventListener('submit',async function(event){event.preventDefault();var actor=auth.user(),body=text.value,revision=generation;
      if(!body.trim()){status.textContent='请输入评论内容。';return;}
      if(Array.from(body).length>2000){status.textContent='请输入 1–2000 字。';return;}
      send.disabled=true;
      try{
        if(!actor){
          /* 未登录访客：确认访客身份（名字+邮箱或 GitHub）后以访客身份评论（纯文字）。 */
          var guest=window.GuestIdentity;if(!guest){status.textContent='访客评论暂时不可用，请稍后再试。';return;}
          if(Array.from(body).length>1000){status.textContent='游客评论不能超过 1000 字，登录后可发表更长评论。';return;}
          if(/!\[[^\]]*\]\(/.test(body)||/<\s*(?:img|picture|svg|video|audio|iframe|object|embed)\b/i.test(body)||/data:image\//i.test(body)||/https?:\/\/[^\s)]+\.(?:png|jpe?g|gif|webp|svg|bmp|avif)\b/i.test(body)){status.textContent='访客评论不支持图片，请用文字和链接。';return;}
          var info=guestFields?guestFields.values():{name:'',email:'',githubLinked:false,token:guest.token()};
          if(!info.githubLinked){
            if(!info.name){status.textContent='请填写你的名字。';return;}
            if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(info.email)){status.textContent='请填写正确的邮箱地址（用于接收回复提醒，不会公开）。';return;}
          }
          var saved=await window.BlogData.addGuestComment('community-'+item,body,{token:info.token||'',name:info.githubLinked?'':info.name,email:info.githubLinked?'':info.email,avatar:info.githubLinked?undefined:info.avatarSend,website:info.githubLinked?undefined:info.websiteSend,parentId:reply});
          if(revision!==generation)return;
          guest.absorb(saved);
          text.value='';clearReply();status.textContent='评论已提交，审核通过后公开。';
          return;
        }
        await window.BlogData.addComment('community-'+item,body,reply);if(revision!==generation||!auth.user()||auth.user().id!==actor.id)return;
        text.value='';clearReply();status.textContent=auth.isAdmin()?'评论已公开。':'评论已提交，审核通过后公开。';if(auth.isAdmin())await page(revision);
      }catch(e){if(revision===generation)status.textContent=e.message;}finally{send.disabled=false;}
    });
  }
  async function show(id){clear();item=id;var token=generation;try{await page(token);}catch(e){if(token===generation)slot.appendChild(node('p',e.message));}}
  document.addEventListener('blog-auth-change',clear);window.ProfileComments={clear:clear,show:show};
})();
