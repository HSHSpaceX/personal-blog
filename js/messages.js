(function () {
  'use strict';
  var auth=window.BlogAuth, data=window.MessageData, blog=window.BlogData, cards=window.PublicCards;
  var $=function(id){return document.getElementById(id);};
  var generation=0,identity=null,notificationSerial=0,threadsSerial=0,threadSerial=0,historySerial=0,assetSerial=0,countSerial=0;
  var notificationOffset=0,threadsOffset=0,assetOffset=0,orphanOffset=0,selectedThread=null;
  var threadListKey=null;
  var newestMessage = 0, lastInboxRead = 0, historyRequest = null;
  var history=new Map(),attachments=[],imageTimers=[],uploading=0,sending=false,oldest=null,peerRead=0,sendRetry=null;
  var messageTime=new Intl.DateTimeFormat('zh-CN',{dateStyle:'short',timeStyle:'short'});
  window.BlogTheme.setup();
  function node(tag,text,cls){return cards.node(tag,text,cls);}
  function active(token){return token===generation&&auth.user()&&auth.user().id===identity;}
  function chatActive(token,serial){return active(token)&&serial===threadSerial;}
  function status(text,chat){$(chat?'dmChatStatus':'messagesStatus').textContent=text||'';}
  function button(parent,label,fn){
    var b=node('button',label,'btn');b.type='button';parent.appendChild(b);
    b.addEventListener('click',async function(){var token=generation;b.disabled=true;
      try{if(active(token))await fn(token);}catch(e){if(active(token))status(e.message);}finally{b.disabled=false;}
    });return b;
  }
  function clearImages(){imageTimers.forEach(clearTimeout);imageTimers=[];}
  function clearChat(){
    newestMessage = 0;
    historyRequest = null;
    threadSerial++;historySerial++;selectedThread=null;history.clear();oldest=null;attachments=[];uploading=0;sending=false;peerRead=0;sendRetry=null;$('dmPanel').classList.remove('chat-open');if($('dmImagePreview')){if($('dmImagePreview').open)$('dmImagePreview').close();$('dmImagePreviewBody').replaceChildren();}
    clearImages();['dmHistory','dmPeer','dmChatStatus','dmAttachments'].forEach(function(id){$(id).replaceChildren();});
    $('dmBody').value='';$('dmImages').value='';$('dmSend').disabled=false;$('dmChat').hidden=true;$('dmComposer').hidden=false;
    $('dmPlaceholder').hidden=false;$('dmNewMessages').hidden=true;$('dmOlder').disabled=true;
    Messages_UpdateSelectedThread();
  }
  function clear(){
    generation++;notificationSerial++;threadsSerial++;assetSerial++;countSerial++;identity=null;clearChat();
    notificationOffset=threadsOffset=assetOffset=orphanOffset=0;
    lastInboxRead = 0;
    threadListKey=null;$('dmThreadPager').hidden=true;
    ['messagesList','dmThreads','dmUnsent','dmOrphans','messagesStatus','notificationPage'].forEach(function(id){$(id).replaceChildren();});
    $('notificationUnread').textContent='0';$('dmUnread').textContent='0';$('messagePanels').hidden=true;
  }
  function changed(values){
    document.dispatchEvent(new CustomEvent('blog-messages-change', {
      detail:{actor:identity,notifications:values[0],direct:values[1]}
    }));
  }
  async function counts(token){
    var serial=++countSerial,values=await Promise.all([blog.notificationCount(),data.unread()]);
    if(!active(token)||serial!==countSerial)return;
    lastInboxRead = Date.now();
    $('notificationUnread').textContent=String(values[0]);$('dmUnread').textContent=String(values[1]);changed(values);
  }
  function action(item){
    var encouragement=item.type==='coin_encouragement';
    var points=item.type==='points_granted';
    if(points&&item.target_type==='profile'&&data.uuid(item.target_id))return ['profile.html?id='+item.target_id,'查看拾光分'];
    if(item.type==='coin_featured'||((encouragement||points)&&!item.comment_id&&item.target_kind==='article')){
      var slug=item.target_type==='post'?item.target_id:item.target_slug;
      if(item.target_kind==='article'&&/^[a-z0-9][a-z0-9-]{0,159}$/.test(slug||'')){
        var section=points?'#postPoints':encouragement?'#postEncouragements':'';
        return ['posts/'+encodeURIComponent(slug)+'.html'+section,'查看文章'];
      }
      return null;
    }
    if(item.type==='coin_level')return ['account.html#coins','查看拾光币明细'];
    if(/^content_(approved|rejected|returned|trashed)$/.test(item.type)&&data.uuid(item.revision_id))return ['account.html?revision='+item.revision_id+'#content',item.type==='content_trashed'?'查看拒绝原因与回收站':item.type==='content_approved'?'查看发布版本':'查看原因并重新编辑'];
    if(item.type==='content_featured'&&data.uuid(item.revision_id))return ['account.html?revision='+item.revision_id+'#articles','查看精选文章版本'];
    if(/^comment_edit_(approved|rejected)$/.test(item.type)&&data.uuid(item.comment_edit_id))return ['account.html?edit='+item.comment_edit_id+'#my-comments','查看评论修改 / 重新编辑'];
    if(/^comment_(approved|rejected)$/.test(item.type)&&data.uuid(item.comment_id))return ['account.html?comment='+item.comment_id+'#my-comments','查看我的评论 / 重新编辑'];
    if(item.type==='direct_message'&&data.uuid(item.dm_thread_id))return ['messages.html?thread='+item.dm_thread_id+'&tab=dm','打开私信'];
    if(item.type==='follow'&&data.uuid(item.target_id))return ['profile.html?id='+item.target_id,'查看主页'];
    if(!encouragement&&!points&&!['content_like','comment_like','content_comment','comment_reply'].includes(item.type))return null;
    var id=item.target_id;
    var albumSection=(encouragement||points)&&item.comment_id?'#communityDiscussion':points?'#albumPoints':'';
    if(item.target_type==='content'&&data.uuid(id)){
      if(item.target_kind==='article'&&/^[a-z0-9][a-z0-9-]{0,159}$/.test(item.target_slug||''))return ['posts/'+item.target_slug+'.html'+(encouragement||points?'#commentsSection':''),'查看文章'];
      if(item.target_kind==='moment')return ['moments.html#community-'+id,'查看动态'];
      if(item.target_kind==='album')return ['gallery.html?community='+id+albumSection,'查看图册'];return null;}
    if(!/^[a-zA-Z0-9_-]{1,160}$/.test(id||''))return null;
    if(item.target_type==='post')return [id==='about'?'about.html#commentsSection':'posts/'+encodeURIComponent(id)+'.html#commentsSection','查看文章'];
    if(item.target_type==='moment')return ['moments.html#moment-'+encodeURIComponent(id),'查看动态'];
    if(item.target_type==='album')return ['gallery.html?album='+encodeURIComponent(id)+albumSection,'查看图册'];return null;
  }
  function notificationCard(item){
    var row=node('article',undefined,'comment-item message-item'+(item.read?'':' unread'));
    if(item.actorUsername)row.appendChild(cards.author({username:item.actorUsername,display_name:item.actorName,avatar_url:item.actorAvatar}));else row.appendChild(node('strong','系统'));
    row.appendChild(node('p',(item.created_at||'').slice(0,16).replace('T',' '),'muted'));
    row.appendChild(node('p',item.title,'public-text'));if(item.body)row.appendChild(node('p',item.body,'public-text'));
    var route=action(item);
    if(route){var link=node('a',route[1],'btn');link.href=route[0];link.rel='nofollow';row.appendChild(link);
      link.addEventListener('click',async function(event){event.preventDefault();var token=generation;
        try{await blog.markNotificationsRead(item.id);if(active(token))location.assign(route[0]);}catch(e){if(active(token))status(e.message);}
      });
    }
    if(!item.read)button(row,'标为已读',async function(token){await blog.markNotificationsRead(item.id);if(active(token)){await notifications(token);await counts(token);}});
    return row;
  }
  async function notifications(token){
    var serial=++notificationSerial;$('messagesList').replaceChildren();var rows=await blog.listNotifications(notificationOffset,20);
    if(!active(token)||serial!==notificationSerial)return;
    rows.forEach(function(row){$('messagesList').appendChild(notificationCard(row));});
    if(!rows.length)$('messagesList').appendChild(node('p','还没有通知。'));
    $('notificationPrev').disabled=notificationOffset===0;$('notificationNext').disabled=rows.length<20;$('notificationPage').textContent='第 '+(notificationOffset/20+1)+' 页';
  }
  function Messages_Time(value,fallback){
    var timestamp=Date.parse(value);
    if(!Number.isFinite(timestamp))return node('span',fallback);
    var date=new Date(timestamp),time=node('time',messageTime.format(date));
    time.dateTime=date.toISOString();return time;
  }
  function Messages_UpdateSelectedThread(){
    $('dmThreads').querySelectorAll('button[data-thread]').forEach(function(row){
      if(row.dataset.thread===selectedThread)row.setAttribute('aria-current','true');
      else row.removeAttribute('aria-current');
    });
  }
  function Messages_ThreadRow(thread){
    var row=node('div'),control=node('button',undefined,'dm-thread');
    control.type='button';control.dataset.thread=thread.id;
    var avatar=node('img');avatar.src=cards.avatar(thread.avatar_url);avatar.alt='';
    if(data.uuid(thread.peer_id))avatar.dataset.avatarId=thread.peer_id;
    else if(/^[a-zA-Z0-9_]{3,30}$/.test(thread.username||''))avatar.dataset.avatarUser=thread.username;
    var info=node('span',undefined,'dm-thread-info');
    var name=thread.display_name||thread.username||'已注销用户';
    var last=Messages_Time(thread.last_message_at,'尚无消息');last.className='dm-thread-meta';
    info.append(node('strong',name,'dm-thread-name'),last);
    control.append(avatar,info);
    var unread=Number(thread.unread_count)||0;
    if(unread>0){
      var badge=node('span',unread>99?'99+':String(unread),'dm-unread');
      badge.setAttribute('aria-label',unread+' 条未读');control.appendChild(badge);
    }
    control.addEventListener('click',function(){openThread(thread.id,false,true);});
    row.appendChild(control);return row;
  }
  async function threads(token){
    var serial=++threadsSerial,offset=threadsOffset,list=$('dmThreads');
    var rows=await data.threads(offset);
    if(!active(token)||serial!==threadsSerial)return;
    var key=JSON.stringify([offset,rows]);
    if(key!==threadListKey){
      var focused=list.contains(document.activeElement)?document.activeElement.dataset.thread:null;
      var scrollTop=list.scrollTop;
      list.replaceChildren(...rows.map(Messages_ThreadRow));
      if(!rows.length)list.appendChild(node('p','还没有会话。从对方主页点击「私信」开始。','dm-empty'));
      threadListKey=key;
      list.scrollTop=scrollTop;
      if(focused){
        var replacement=Array.from(list.querySelectorAll('button[data-thread]')).find(function(control){return control.dataset.thread===focused;});
        (replacement||$('dmConversationsHeading')).focus({preventScroll:true});
      }
    }
    Messages_UpdateSelectedThread();
    $('dmThreadsPrev').disabled=offset===0;$('dmThreadsNext').disabled=rows.length<20;
    $('dmThreadPager').hidden=$('dmThreadsPrev').disabled&&$('dmThreadsNext').disabled;
  }
  async function image(parent,asset,token,serial){
    var caption=node('span','图片加载中…','muted');parent.appendChild(caption);
    try{var signed=await data.signedAsset(asset.id);if(!chatActive(token,serial)||!parent.isConnected)return;
      var img=node('img');img.className='dm-image';img.alt=asset.original_name||'私信图片';img.src=signed.url;caption.remove();parent.appendChild(img);img.tabIndex=0;img.setAttribute('role','button');img.setAttribute('aria-label','预览 '+img.alt);function Messages_PreviewImage(){if(!chatActive(token,serial)||Date.now()>=signed.expiresAt)return;var preview=img.cloneNode();preview.removeAttribute('role');preview.removeAttribute('tabindex');$('dmImagePreviewBody').replaceChildren(preview);$('dmImagePreview').showModal();imageTimers.push(setTimeout(function(){$('dmImagePreview').close();$('dmImagePreviewBody').replaceChildren();},Math.max(0,signed.expiresAt-Date.now())));}img.addEventListener('click',Messages_PreviewImage);img.addEventListener('keydown',function(e){if(e.key==='Enter')Messages_PreviewImage();});
      imageTimers.push(setTimeout(function(){img.removeAttribute('src');img.remove();if(parent.isConnected)parent.appendChild(node('span','图片链接已过期，刷新聊天可重新查看。','muted'));},Math.max(0,signed.expiresAt-Date.now())));
    }catch(e){if(chatActive(token,serial)&&caption.isConnected)caption.textContent='图片不可用：'+e.message;}
  }
  function Messages_UpdateReceipts(readThrough) {
    peerRead = Number(readThrough) || 0;
    $('dmHistory').querySelectorAll('[data-receipt]').forEach(function (el) {
      el.textContent = Number(el.dataset.receipt) <= peerRead ? '已读' : '已发送';
    });
  }
  function renderHistory(token,serial,refreshImages){
    var existing = new Map();
    if (!refreshImages) {
      $('dmHistory').querySelectorAll('[data-message-id]').forEach(function (row) {
        existing.set(row.dataset.messageId, row);
      });
    }
    var fragment = document.createDocumentFragment();
    Array.from(history.values()).sort(function(a,b){return Number(a.message_no)-Number(b.message_no);}).forEach(function(m){
      // Messages are immutable. Reuse the live image and its original expiry timer.
      if (existing.has(m.id)) {
        fragment.appendChild(existing.get(m.id));
        return;
      }
      var own=m.sender_id===identity,row=node('article',undefined,'dm-message '+(own?'dm-mine':'dm-theirs'));
      row.dataset.messageId = m.id;
      row.setAttribute('aria-label',own?'我发送的消息':'对方发送的消息');
      if(m.body)row.appendChild(node('p',m.body,'dm-message-body'));
      (m.assets||[]).forEach(function(a){var slot=node('div',undefined,'dm-image-slot');row.appendChild(slot);image(slot,a,token,serial);});
      var meta=node('footer',undefined,'dm-message-meta');meta.appendChild(Messages_Time(m.created_at,''));
      if(own){
        var receipt = node('span',Number(m.message_no)<=peerRead?'已读':'已发送');
        receipt.dataset.receipt = m.message_no;
        meta.appendChild(receipt);
      }
      row.appendChild(meta);fragment.appendChild(row);
    });
    $('dmHistory').replaceChildren(fragment);
    if(!history.size)$('dmHistory').appendChild(node('p','会话尚无消息。','dm-empty'));
  }
  function Messages_ShowLatest(){
    var scroll=$('dmHistory');scroll.scrollTop=scroll.scrollHeight;$('dmNewMessages').hidden=true;
  }
  async function loadHistory(token,serial,older,state,refreshImages){
    var request=++historySerial,id=selectedThread,scroll=$('dmHistory'),top=scroll.scrollTop,height=scroll.scrollHeight,nearBottom=height-top-scroll.clientHeight<100,previous=history.size;
    var loadEarlier=$('dmOlder'),olderDisabled=loadEarlier.disabled,rows,info;
    historyRequest = request;
    loadEarlier.disabled=true;
    try{
      rows=await data.messages(id,older?oldest:null);
      if(!chatActive(token,serial)||request!==historySerial)return;
      info=state || await (data.threadState || data.threadInfo)(id);
      // A tab returning from the background may have missed more than one page.
      while (!older && newestMessage && rows.length && Number(rows.at(-1).message_no) > newestMessage + 1) {
        var cursor = Number(rows.at(-1).message_no);
        var page = await data.messages(id,cursor);
        if(!chatActive(token,serial)||request!==historySerial)return;
        if (!page.length || Number(page.at(-1).message_no) >= cursor) break;
        rows = rows.concat(page);
      }
    }
    catch(error){if(chatActive(token,serial)&&request===historySerial)loadEarlier.disabled=olderDisabled;throw error;}
    finally { if (historyRequest === request) historyRequest = null; }
    if(!chatActive(token,serial)||request!==historySerial)return;
    rows.forEach(function(row){history.set(row.id,row);});if(rows.length)oldest=Math.min(oldest||Infinity,Number(rows.at(-1).message_no));
    Messages_UpdateReceipts(info.peer_read_no);
    if(previous!==history.size||refreshImages||!scroll.hasChildNodes()){
      renderHistory(token,serial,refreshImages);
      if(older)scroll.scrollTop=top+scroll.scrollHeight-height;
      else if(nearBottom||!previous)Messages_ShowLatest();
      else{scroll.scrollTop=top;if(previous!==history.size)$('dmNewMessages').hidden=false;}
    }
    loadEarlier.disabled=older||!previous?rows.length<20:olderDisabled;
    if(older || !rows.length)return;
    var latest = Number(rows[0].message_no);
    var needsRead = latest > (Number(info.own_read_no) || 0);
    if (needsRead) await data.markRead(id,latest);
    if (!chatActive(token,serial) || request !== historySerial) return;
    var changedThread = latest > newestMessage;
    newestMessage = Math.max(newestMessage, latest);
    if (needsRead || (changedThread && previous)) await Promise.all([counts(token), threads(token)]);
  }
  async function openThread(id,restoring,focusChat){
    if(selectedThread===id&&!$('dmComposer').hidden){if(focusChat)$('dmPeer').focus();return;}
    clearChat();var token=generation,serial=threadSerial;selectedThread=id;$('dmChat').hidden=false;$('dmPlaceholder').hidden=true;$('dmPanel').classList.add('chat-open');status('正在读取会话…',true);
    $('dmPeer').textContent='私信';Messages_UpdateSelectedThread();
    if(focusChat)$('dmPeer').focus({preventScroll:true});
    try{var info=await data.threadInfo(id);if(!chatActive(token,serial))return;$('dmPeer').replaceChildren(cards.author(info.peer));
      var url=new URL(location.href);url.searchParams.delete('user');url.searchParams.set('thread',id);url.searchParams.set('tab','dm');if(location.href!==url.href)window.history[restoring?'replaceState':'pushState']({},'',url);
      await loadHistory(token,serial,false,info);if(chatActive(token,serial))status('',true);
    }catch(e){if(chatActive(token,serial)){$('dmHistory').replaceChildren();status(e.message,true);$('dmComposer').hidden=true;}}
  }
  async function selectTab(tab,token,restoring){
    if(!restoring){var url=new URL(location.href);url.searchParams.set('tab',tab);if(tab!=='dm'){url.searchParams.delete('thread');url.searchParams.delete('user');}if(url.href!==location.href)window.history.pushState({},'',url);}
    var dm=tab==='dm';$('dmPanel').hidden=!dm;$('notificationsPanel').hidden=dm;$('notificationTab').setAttribute('aria-pressed',String(!dm));$('dmTab').setAttribute('aria-pressed',String(dm));
    if(dm)await threads(token);else{clearChat();await notifications(token);}
  }
  function renderAttachments(){
    $('dmAttachments').replaceChildren();attachments.forEach(function(a){var row=node('div',undefined,'dm-attachment');row.appendChild(node('span',a.original_name,'public-text'));var slot=node('div',undefined,'dm-image-slot');row.appendChild(slot);image(slot,a,generation,threadSerial);
      button(row,'移出本条消息',function(){attachments=attachments.filter(function(x){return x.id!==a.id;});renderAttachments();});$('dmAttachments').appendChild(row);
    });$('dmSend').disabled=uploading>0||sending;
  }
  async function assets(token){
    var serial=++assetSerial,pages=await Promise.all([data.unsent(assetOffset),data.orphans(orphanOffset)]);if(!active(token)||serial!==assetSerial)return;
    $('dmUnsent').replaceChildren();$('dmOrphans').replaceChildren();
    pages[0].forEach(function(a){var row=node('article',undefined,'dm-attachment');row.appendChild(node('span',a.original_name+' · '+a.size_bytes+' B','public-text'));
      button(row,'加入当前消息',function(){if(!selectedThread||$('dmComposer').hidden)throw Error('请先打开会话。');if(attachments.length>=4)throw Error('每条消息最多 4 张图片。');if(!attachments.some(function(x){return x.id===a.id;}))attachments.push(a);renderAttachments();});
      button(row,'删除未发送图片',async function(t){await data.removeAsset(a.id);if(active(t)){attachments=attachments.filter(function(x){return x.id!==a.id;});renderAttachments();await assets(t);}});$('dmUnsent').appendChild(row);
    });
    pages[1].forEach(function(o){var row=node('article',undefined,'dm-attachment');row.appendChild(node('span',o.object_path,'public-text'));button(row,'清理未登记上传',async function(t){await data.removeOrphan(o.object_id);if(active(t))await assets(t);});$('dmOrphans').appendChild(row);});
    if(!pages[0].length)$('dmUnsent').appendChild(node('p','暂无未发送图片。'));if(!pages[1].length)$('dmOrphans').appendChild(node('p','暂无未登记上传。'));
    $('dmAssetsPrev').disabled=assetOffset===0;$('dmAssetsNext').disabled=pages[0].length<20;$('dmOrphansPrev').disabled=orphanOffset===0;$('dmOrphansNext').disabled=pages[1].length<20;
  }
  async function load(){
    clear();var token=generation;
    try{await auth.ready();if(token!==generation)return;if(!auth.user()){location.replace('login.html?next='+encodeURIComponent('messages.html'+location.search));return;}
      identity=auth.user().id;$('messagePanels').hidden=false;var params=new URLSearchParams(location.search),dm=params.get('tab')==='dm'||params.has('thread')||params.has('user');
      await selectTab(dm?'dm':'notifications',token,true);if(!active(token))return;
      if(params.has('user')){var tid=await data.getThread(params.get('user'));if(!active(token))return;await openThread(tid,true);}else if(params.has('thread'))await openThread(params.get('thread'),true);
      if(active(token)&&!lastInboxRead)await counts(token);
    }catch(e){if(token===generation)status(e.message);}
  }
  [['notificationTab',function(t){return selectTab('notifications',t);}],['dmTab',function(t){return selectTab('dm',t);}],['notificationRefresh',notifications],
   ['notificationPrev',function(t){notificationOffset=Math.max(0,notificationOffset-20);return notifications(t);}],['notificationNext',function(t){notificationOffset+=20;return notifications(t);}],
   ['notificationReadAll',async function(t){await blog.markNotificationsRead();if(active(t)){await notifications(t);await counts(t);}}],
   ['dmThreadsRefresh',threads],['dmThreadsPrev',function(t){threadsOffset=Math.max(0,threadsOffset-20);return threads(t);}],['dmThreadsNext',function(t){threadsOffset+=20;return threads(t);}],
   ['dmOlder',function(t){return loadHistory(t,threadSerial,true);}],['dmChatRefresh',function(t){return loadHistory(t,threadSerial,false,null,true);}],
   ['dmAssetsRefresh',assets],['dmAssetsPrev',function(t){assetOffset=Math.max(0,assetOffset-20);return assets(t);}],['dmAssetsNext',function(t){assetOffset+=20;return assets(t);}],
   ['dmOrphansPrev',function(t){orphanOffset=Math.max(0,orphanOffset-20);return assets(t);}],['dmOrphansNext',function(t){orphanOffset+=20;return assets(t);}]]
  .forEach(function(entry){$(entry[0]).addEventListener('click',function(){var token=generation;if(active(token))Promise.resolve(entry[1](token)).catch(function(e){if(active(token))status(e.message);});});});
  $('dmImages').addEventListener('change',async function(){
    var token=generation,serial=threadSerial,files=Array.from($('dmImages').files||[]);$('dmImages').value='';if(!selectedThread||!active(token))return;
    if(attachments.length+uploading+files.length>4){status('每条消息最多 4 张图片。',true);return;}uploading+=files.length;renderAttachments();
    for(var file of files){if(!chatActive(token,serial))break;
      try{var a=await data.upload(file);if(chatActive(token,serial))attachments.push(a);}catch(e){if(chatActive(token,serial))status('上传未完成：'+e.message+'；未登记上传可在清理区处理。',true);}
      finally{if(chatActive(token,serial)){uploading--;renderAttachments();}}
    }
  });
  $('dmComposer').addEventListener('submit',async function(event){
    event.preventDefault();var token=generation,serial=threadSerial,id=selectedThread;if(!active(token)||!id||uploading||sending)return;
    var body=$('dmBody').value,ids=attachments.map(function(a){return a.id;});if(Array.from(body).length>4000||(!body.trim()&&!ids.length)){status('请输入 1–4000 字或选择图片。',true);return;}
    var payload=JSON.stringify([id,body,ids]);if(!sendRetry||sendRetry.payload!==payload)sendRetry={payload:payload,nonce:crypto.randomUUID()};
    sending=true;renderAttachments();try{await data.send(id,body,ids,sendRetry.nonce);if(chatActive(token,serial)){$('dmBody').value='';attachments=[];sendRetry=null;renderAttachments();await loadHistory(token,serial,false);if(chatActive(token,serial)){Messages_ShowLatest();status('已发送。',true);}}}
    catch(e){if(chatActive(token,serial))status('发送未确认：'+e.message+'。可点击发送重试，同一请求不会重复发送。',true);}finally{if(chatActive(token,serial)){sending=false;renderAttachments();}}
  });
  document.addEventListener('blog-auth-change',load);
  $('dmBack').addEventListener('click',function(){
    var previous=selectedThread;
    clearChat();var url=new URL(location.href);url.searchParams.delete('thread');window.history.pushState({},'',url);
    var row=Array.from($('dmThreads').querySelectorAll('button[data-thread]')).find(function(control){return control.dataset.thread===previous;});
    (row||$('dmConversationsHeading')).focus({preventScroll:true});
    var token=generation;threads(token).catch(function(e){if(active(token))status(e.message);});
  });
  if($('dmImageClose'))$('dmImageClose').addEventListener('click',function(){$('dmImagePreview').close();$('dmImagePreviewBody').replaceChildren();});
  $('dmNewMessages').addEventListener('click',Messages_ShowLatest);
  $('dmHistory').addEventListener('scroll',function(){
    if(this.scrollHeight-this.clientHeight-this.scrollTop<24)$('dmNewMessages').hidden=true;
  });
  window.addEventListener('popstate',load);
  var polling = false;
  async function Messages_Poll() {
    var token = generation, serial = threadSerial, request = historySerial;
    if (!active(token) || document.hidden || polling || historyRequest !== null || sending) return;
    polling = true;
    try {
      if (selectedThread && !$('dmPanel').hidden && !$('dmComposer').hidden) {
        var state = await (data.threadState || data.threadInfo)(selectedThread);
        if (!chatActive(token, serial) || request !== historySerial || document.hidden) return;
        if (Number(state.last_no) !== newestMessage) {
          await loadHistory(token, serial, false, state);
        } else if (Number(state.peer_read_no) !== peerRead) {
          Messages_UpdateReceipts(state.peer_read_no);
        }
      }
      if (!active(token) || document.hidden || Date.now() - lastInboxRead < 30000) return;
      await counts(token);
      if (active(token) && !$('dmPanel').hidden) await threads(token);
    } catch (error) {
      if (chatActive(token, serial)) status(error.message);
    } finally {
      polling = false;
    }
  }
  setInterval(Messages_Poll, 8000);
  document.addEventListener('visibilitychange', Messages_Poll);
  window.MessageCenter={clear:clear,refresh:load,action:action};load();
})();
