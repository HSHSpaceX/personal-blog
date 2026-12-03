(function () {
  'use strict';
  var auth=window.BlogAuth,data=window.BlogData,cards=window.PublicCards;
  var labels={article:'文章',album:'图册',comment:'评论',username:'用户名'};
  var names=/^[a-zA-Z0-9_]{3,30}$/;
  var ids=/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  var formatTime=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'medium',timeStyle:'short'});
  var state=new WeakMap(),requests=new Map();
  var dialog=null,activeGrant=null,account=null;

  function Points_Node(tag,text,cls) {
    var element=document.createElement(tag);
    if(text!==undefined)element.textContent=text;
    if(cls)element.className=cls;
    return element;
  }

  function Points_Admin() {
    return auth?.isAdmin()?auth.user()?.id||null:null;
  }

  function Points_Icon() {
    var icon=Points_Node('span',undefined,'points-icon');
    icon.setAttribute('aria-hidden','true');
    return icon;
  }

  function Points_Button(kind,id,label,compact) {
    var button=Points_Node('button',undefined,'glass-action points-action'+(compact?' glass-action-icon':''));
    button.type='button';button.hidden=!Points_Admin();
    button.dataset.pointsGrant=kind;button.dataset.pointsId=id;
    if(label)button.dataset.pointsLabel=label;
    button.setAttribute('aria-label','为'+labels[kind]+'发放拾光分');
    button.setAttribute('aria-haspopup','dialog');button.title='发放拾光分';
    button.append(Points_Icon());
    if(!compact)button.append(' 加分');
    return button;
  }

  function Points_AlbumId(album) {
    return album.community?'item:'+album.id:String(album.id);
  }

  function Points_AlbumButton(album) {
    if(!album||album.visibility==='private')return null;
    return Points_Button('album',Points_AlbumId(album),album.title,true);
  }

  function Points_Records(kind,id) {
    var slot=Points_Node('section',undefined,'points-records');
    slot.dataset.pointsRecords=kind;slot.dataset.pointsId=id;
    slot.setAttribute('aria-label','获得的拾光分');slot.hidden=true;
    return slot;
  }

  function Points_Comment(comment) {
    if(comment.legacy||!ids.test(comment.id||'')||!(comment.profileId||comment.author_id)||(comment.status&&comment.status!=='approved'))return null;
    return {button:Points_Button('comment',comment.id,comment.nick||comment.display_name||comment.username,true),records:Points_Records('comment',comment.id)};
  }

  function Points_Block(person,date) {
    var profile=person||{},named=names.test(profile.username||'');
    var owner=Points_Node(named?'a':'span',undefined,'encouragement-sender');
    if(named){owner.href='profile.html?username='+encodeURIComponent(profile.username);owner.rel='nofollow';}
    var image=Points_Node('img',undefined,'encouragement-avatar');
    image.src=cards?.avatar(profile.avatar_url)||'assets/avatar-default.jpg';
    image.alt='';image.width=36;image.height=36;image.loading='lazy';image.dataset.noLightbox='';
    image.addEventListener('error',function(){image.src='assets/avatar-default.jpg';},{once:true});
    var identity=Points_Node('span',undefined,'encouragement-identity');
    identity.append(Points_Node('strong',profile.display_name||profile.username||'已注销用户'));
    var value=new Date(date);
    if(date&&!Number.isNaN(value.getTime())){
      var time=Points_Node('time',formatTime.format(value));time.dateTime=value.toISOString();identity.append(time);
    }
    owner.append(image,identity);
    return owner;
  }

  function Points_Card(entry,sent) {
    var card=Points_Node('li',undefined,'encouragement-card points-card');
    var meta=Points_Node('div',undefined,'encouragement-meta');
    var amount=Points_Node('strong',undefined,'encouragement-amount points-amount');
    amount.append(Points_Icon(),entry.amount+' 拾光分');
    meta.append(Points_Block(sent?entry.recipient:entry.sender,entry.created_at),amount);card.append(meta);
    if(sent)card.append(Points_Node('p',entry.target_kind==='username'?'通过用户名直接发放':labels[entry.target_kind]+(entry.content_title?' · '+entry.content_title:''),'points-origin'));
    if(entry.reason)card.append(Points_Node('p',entry.reason));
    return card;
  }

  function Points_State(slot) {
    var page=state.get(slot);
    if(page)return page;
    var comment=slot.dataset.pointsRecords==='comment';
    var title=Points_Node(comment?'h4':'h2','获得的拾光分');
    var list=Points_Node('ol',undefined,'encouragement-list');
    var more=Points_Node('button','查看更多拾光分','glass-action');
    var feedback=Points_Node('p',undefined,'coin-status');feedback.setAttribute('role','status');
    more.type='button';more.hidden=true;
    more.addEventListener('click',function(){Points_Read(slot,true);});
    slot.append(title,list,more,feedback);
    page={list:list,more:more,feedback:feedback,cursor:null,version:0};state.set(slot,page);
    return page;
  }

  function Points_Render(slot,result,append) {
    var page=state.get(slot),entries=result?.available?result.entries.slice(0,5):[];
    if(!append)page.list.replaceChildren();
    page.list.append.apply(page.list,entries.map(function(entry){return Points_Card(entry,false);}));
    page.cursor=entries.at(-1)||page.cursor;
    slot.hidden=!page.list.childElementCount;
    page.more.hidden=(result?.entries?.length||0)<=5;
    page.feedback.textContent='';
    if(!append&&!slot.hidden&&slot.id&&location.hash==='#'+slot.id)slot.scrollIntoView({block:'start'});
  }

  async function Points_Read(slot,append) {
    if(!data?.targetPoints)return;
    var page=Points_State(slot),version=++page.version;
    page.more.disabled=true;
    try{
      var result=await data.targetPoints(slot.dataset.pointsRecords,slot.dataset.pointsId,append?page.cursor:null);
      if(slot.isConnected&&version===page.version)Points_Render(slot,result,append);
    }catch(error){if(append&&version===page.version)page.feedback.textContent='暂时无法加载更多拾光分，请重试。';}
    finally{if(version===page.version)page.more.disabled=false;}
  }

  async function Points_ReadComments(slots) {
    var batch=slots.map(function(slot){return {slot:slot,version:++Points_State(slot).version};});
    try{
      var result=await data.commentPoints(batch.map(function(item){return item.slot.dataset.pointsId;}));
      batch.forEach(function(item){
        if(item.slot.isConnected&&state.get(item.slot).version===item.version)
          Points_Render(item.slot,result[item.slot.dataset.pointsId],false);
      });
    }catch(error){ /* A missing optional points feature does not block comments. */ }
  }

  function Points_LoadComments(root) {
    if(!data?.commentPoints)return;
    var slots=Array.from(root.querySelectorAll('[data-points-records="comment"]')).filter(function(slot){return !state.has(slot);});
    for(var start=0;start<slots.length;start+=50)Points_ReadComments(slots.slice(start,start+50));
  }

  function Points_ShowContent(kind,id,label,toolbar,after,recordId) {
    var previous=toolbar.querySelector('[data-points-grant="'+kind+'"]');
    if(previous)previous.remove();
    var slot=document.getElementById(recordId);
    if(!id){slot?.remove();return;}
    toolbar.append(Points_Button(kind,id,label,kind==='album'));
    if(slot?.dataset.pointsId===id)return;
    slot?.remove();slot=Points_Records(kind,id);slot.id=recordId;
    after.insertAdjacentElement('afterend',slot);Points_Read(slot,false);
  }

  function Points_ShowArticle(post) {
    var toolbar=document.getElementById('postActions'),after=document.getElementById('postEncouragements');
    if(toolbar&&after)Points_ShowContent('article',post?.slug,post?.title,toolbar,after,'postPoints');
  }

  function Points_ShowAlbum(album,toolbar,after) {
    var visible=album&&album.visibility!=='private';
    Points_ShowContent('album',visible?Points_AlbumId(album):null,album?.title,toolbar,after,'albumPoints');
  }

  function Points_Status(element,text,error) {
    element.textContent=text;element.classList.toggle('err',!!error);
  }

  function Points_CreateDialog() {
    var root=Points_Node('dialog',undefined,'coin-dialog points-dialog');root.id='pointsGrantDialog';
    root.setAttribute('aria-labelledby','pointsGrantHeading');
    root.innerHTML='<header class="coin-dialog-header"><span class="points-icon" aria-hidden="true"></span><h2 id="pointsGrantHeading">发放拾光分</h2><button class="glass-action glass-action-icon" type="button" aria-label="关闭发放">×</button></header>'+
      '<p class="points-description"></p><form><fieldset class="points-grant-fields"><label for="pointsGrantAmount">分数</label><input id="pointsGrantAmount" type="number" inputmode="numeric" min="1" max="100" value="1" required>'+
      '<label for="pointsGrantReason">发放理由</label><textarea id="pointsGrantReason" rows="3" maxlength="400" required></textarea><p class="coin-dialog-hint">发放记录和理由会在内容下公开展示。</p>'+
      '<div class="coin-dialog-actions"><button class="glass-action points-action" type="submit">确认发放</button></div></fieldset></form><p class="coin-status" role="status"></p>';
    document.body.append(root);
    dialog={root:root,form:root.querySelector('form'),fields:root.querySelector('fieldset'),close:root.querySelector('header button'),
      label:root.querySelector('.points-description'),amount:root.querySelector('input'),reason:root.querySelector('textarea'),status:root.querySelector('[role="status"]')};
    dialog.close.addEventListener('click',function(){root.close();});
    root.addEventListener('close',function(){if(!root.open)activeGrant=null;});
    root.addEventListener('cancel',function(event){if(dialog.fields.disabled)event.preventDefault();});
    dialog.form.addEventListener('submit',Points_SubmitDialog);
  }

  function Points_Open(button) {
    var actor=Points_Admin();
    if(!actor||!data?.grantPoints||dialog?.root.open)return;
    var kind=button.dataset.pointsGrant,id=button.dataset.pointsId;
    if(!['article','album','comment'].includes(kind)||!id)return;
    if(!dialog)Points_CreateDialog();
    activeGrant={actor:actor,kind:kind,id:id};
    dialog.form.reset();dialog.fields.disabled=false;dialog.close.disabled=false;
    var label=button.dataset.pointsLabel;
    dialog.label.textContent=kind==='comment'?(label?'评论者：'+label:'发放给这条评论的作者'):(labels[kind]+'：'+(label||id));
    Points_Status(dialog.status,'');dialog.root.showModal();dialog.amount.focus();
  }

  function Points_Request(actor,kind,id,amount,reason) {
    var key='blog-points:'+actor+':'+kind+':'+id,saved=requests.get(key);
    var request=saved?.amount===amount&&saved.reason===reason&&ids.test(saved.id)?saved:{id:crypto.randomUUID(),amount:amount,reason:reason};
    requests.set(key,request);
    return {key:key,id:request.id};
  }

  async function Points_Send(target,amount,reason) {
    if(!Number.isInteger(amount)||amount<1||amount>100||!reason||Array.from(reason).length>200)
      throw Error('请输入 1–100 的整数分数，并填写 1–200 字的理由。');
    if(Points_Admin()!==target.actor)throw Error('管理员账号已变化，请重新打开。');
    var request=Points_Request(target.actor,target.kind,target.id,amount,reason);
    var receipt=await data.grantPoints(target.kind,target.id,amount,reason,request.id);
    if(requests.get(request.key)?.id===request.id)requests.delete(request.key);
    return receipt;
  }

  function Points_Refresh(target) {
    document.querySelectorAll('[data-points-records]').forEach(function(slot){
      if(slot.dataset.pointsRecords===target.kind&&slot.dataset.pointsId===target.id)Points_Read(slot,false);
    });
    document.dispatchEvent(new CustomEvent('shiguang-points-change',{detail:{username:target.kind==='username'?target.id:null}}));
  }

  async function Points_SubmitDialog(event) {
    event.preventDefault();
    var target=activeGrant;
    if(!target||dialog.fields.disabled)return;
    var amount=Number(dialog.amount.value),reason=dialog.reason.value.trim();
    dialog.fields.disabled=true;dialog.close.disabled=true;Points_Status(dialog.status,'正在发放…');
    try{
      await Points_Send(target,amount,reason);
      Points_Refresh(target);
      if(activeGrant!==target||Points_Admin()!==target.actor)return;
      dialog.form.reset();Points_Status(dialog.status,'已发放 '+amount+' 拾光分。');
    }catch(error){if(activeGrant===target)Points_Status(dialog.status,error.message,true);}
    finally{if(activeGrant===target){dialog.fields.disabled=false;dialog.close.disabled=false;}}
  }

  function Points_BuildAccount(panel) {
    panel.classList.add('points-account');
    panel.innerHTML='<h2><span class="points-icon" aria-hidden="true"></span> 拾光分</h2>'+
      '<p class="hint">1、2、3、5 分分别可达到 V4、V5、V6、V7。</p>'+
      '<form id="pointsRecipientSearch" class="points-search"><label for="pointsQuery">查找用户名</label><div><input id="pointsQuery" type="search" minlength="2" maxlength="80" required><button class="glass-action" type="submit">查找</button></div></form>'+
      '<p id="pointsSearchStatus" class="coin-status" role="status"></p>'+
      '<form id="pointsAccountGrant"><fieldset class="points-grant-fields" disabled><label for="pointsRecipient">收分用户</label><select id="pointsRecipient" required></select>'+
      '<label for="pointsAccountAmount">分数</label><input id="pointsAccountAmount" type="number" inputmode="numeric" min="1" max="100" value="1" required>'+
      '<label for="pointsAccountReason">发放理由</label><textarea id="pointsAccountReason" rows="3" maxlength="400" required></textarea>'+
      '<p class="coin-dialog-hint">直接发放的理由仅发放人和收分人可见。</p><button type="submit" class="glass-action points-action">确认发放</button></fieldset></form>'+
      '<p id="pointsGrantStatus" class="coin-status" role="status"></p>'+
      '<section class="post-encouragements" aria-labelledby="pointsSentHeading"><h3 id="pointsSentHeading">我送出的拾光分</h3><ol id="pointsSentList" class="encouragement-list"></ol>'+
      '<p id="pointsSentStatus" class="coin-status" role="status"></p><div class="points-account-actions"><button type="button" id="pointsSentRefresh" class="glass-action">刷新记录</button>'+
      '<button type="button" id="pointsSentMore" class="glass-action" hidden>下一页</button></div></section>';
    var find=function(selector){return panel.querySelector(selector);};
    account={panel:panel,search:find('#pointsRecipientSearch'),query:find('#pointsQuery'),searchStatus:find('#pointsSearchStatus'),
      grant:find('#pointsAccountGrant'),fields:find('#pointsAccountGrant fieldset'),recipient:find('#pointsRecipient'),amount:find('#pointsAccountAmount'),
      reason:find('#pointsAccountReason'),grantStatus:find('#pointsGrantStatus'),sent:find('#pointsSentList'),
      sentStatus:find('#pointsSentStatus'),refresh:find('#pointsSentRefresh'),more:find('#pointsSentMore'),actor:null,version:0,read:0,searchVersion:0,cursor:null,submitting:false};
    account.search.addEventListener('submit',Points_SearchRecipients);
    account.query.addEventListener('input',function(){
      account.searchVersion++;account.recipient.replaceChildren();account.fields.disabled=true;Points_Status(account.searchStatus,'');
    });
    account.grant.addEventListener('submit',Points_SubmitAccount);
    account.more.addEventListener('click',function(){Points_ReadSent(true);});
    account.refresh.addEventListener('click',function(){Points_ReadSent(false);});
  }

  function Points_ClearAccount() {
    if(!account)return;
    account.actor=null;account.version++;account.searchVersion++;account.read++;account.cursor=null;
    account.submitting=false;account.search.reset();account.grant.reset();
    account.query.disabled=false;account.search.querySelector('button').disabled=false;
    account.recipient.replaceChildren();account.fields.disabled=true;
    account.sent.replaceChildren();account.more.hidden=true;account.more.disabled=false;account.refresh.disabled=false;
    [account.searchStatus,account.grantStatus,account.sentStatus].forEach(function(element){Points_Status(element,'');});
  }

  function Points_AccountActive(actor,version) {
    return !account.panel.hidden&&actor&&Points_Admin()===actor&&account.actor===actor&&account.version===version;
  }

  async function Points_SearchRecipients(event) {
    event.preventDefault();
    if(account.submitting||!data?.pointsRecipients)return;
    var actor=account.actor,version=account.version,search=++account.searchVersion,query=account.query.value.trim();
    if(!Points_AccountActive(actor,version))return;
    account.recipient.replaceChildren();account.fields.disabled=true;
    if(Array.from(query).length<2){Points_Status(account.searchStatus,'请输入至少 2 个字符。',true);return;}
    Points_Status(account.searchStatus,'正在查找用户…');
    try{
      var rows=await data.pointsRecipients(query);
      if(!Points_AccountActive(actor,version)||search!==account.searchVersion)return;
      var matches=rows.filter(function(profile){return names.test(profile.username||'');});
      account.recipient.append(new Option('选择收分用户',''));
      matches.forEach(function(profile){account.recipient.append(new Option((profile.display_name||profile.username)+' · @'+profile.username,profile.username));});
      account.fields.disabled=!matches.length;
      Points_Status(account.searchStatus,matches.length?'请选择收分用户。':'没有匹配的用户。');
      if(matches.length)account.recipient.focus();
    }catch(error){if(Points_AccountActive(actor,version)&&search===account.searchVersion)Points_Status(account.searchStatus,error.message,true);}
  }

  async function Points_ReadSent(append) {
    var actor=account.actor,version=account.version,read=++account.read;
    if(!Points_AccountActive(actor,version)||!data?.pointsSent)return;
    account.more.disabled=true;account.refresh.disabled=true;
    Points_Status(account.sentStatus,'正在读取记录…');
    try{
      var result=await data.pointsSent(append?account.cursor:null);
      if(!Points_AccountActive(actor,version)||read!==account.read)return;
      if(!append){account.sent.replaceChildren();account.cursor=null;}
      account.sent.append.apply(account.sent,result.entries.map(function(entry){return Points_Card(entry,true);}));
      account.cursor=result.entries.at(-1)||account.cursor;
      account.more.hidden=!result.has_more||!account.cursor;
      Points_Status(account.sentStatus,account.sent.childElementCount?'':'还没有送出的拾光分。');
    }catch(error){if(Points_AccountActive(actor,version)&&read===account.read)Points_Status(account.sentStatus,error.message,true);}
    finally{if(Points_AccountActive(actor,version)&&read===account.read){account.more.disabled=false;account.refresh.disabled=false;}}
  }

  async function Points_SubmitAccount(event) {
    event.preventDefault();
    var actor=account.actor,version=account.version,username=account.recipient.value;
    if(!Points_AccountActive(actor,version)||account.submitting||!names.test(username))return;
    var target={actor:actor,kind:'username',id:username};
    var amount=Number(account.amount.value),reason=account.reason.value.trim();
    account.submitting=true;account.fields.disabled=true;account.query.disabled=true;account.search.querySelector('button').disabled=true;
    Points_Status(account.grantStatus,'正在发放…');
    try{
      await Points_Send(target,amount,reason);
      Points_Refresh(target);
      if(!Points_AccountActive(actor,version))return;
      account.amount.value='1';account.reason.value='';account.recipient.value='';
      Points_Status(account.grantStatus,'已向 @'+username+' 发放 '+amount+' 拾光分。');
      Points_ReadSent(false);
    }catch(error){if(Points_AccountActive(actor,version))Points_Status(account.grantStatus,error.message,true);}
    finally{if(Points_AccountActive(actor,version)){
      account.fields.disabled=false;account.submitting=false;account.query.disabled=false;account.search.querySelector('button').disabled=false;
    }}
  }

  var panel=document.getElementById('points');
  if(panel){
    Points_BuildAccount(panel);
    window.addEventListener('workspace-route-change',function(event){
      var actor=Points_Admin();
      if(event.detail.route!=='points'||!actor){Points_ClearAccount();return;}
      if(account.actor===actor)return;
      Points_ClearAccount();account.actor=actor;Points_ReadSent(false);
    });
  }
  document.addEventListener('blog-auth-change',function(){
    var actor=Points_Admin();
    document.querySelectorAll('[data-points-grant]').forEach(function(button){button.hidden=!actor;});
    requests.forEach(function(request,key){if(!actor||!key.startsWith('blog-points:'+actor+':'))requests.delete(key);});
    if(activeGrant&&activeGrant.actor!==actor){activeGrant=null;dialog.root.close();}
    if(account?.actor&&account.actor!==actor)Points_ClearAccount();
  });
  document.addEventListener('click',function(event){
    var button=event.target.closest('button[data-points-grant]');
    if(button)Points_Open(button);
  });
  window.ShiguangPoints={showArticle:Points_ShowArticle,showAlbum:Points_ShowAlbum,albumButton:Points_AlbumButton,
    comment:Points_Comment,loadComments:Points_LoadComments,clearAccount:Points_ClearAccount};
})();
