(function () {
  'use strict';
  var auth=window.BlogAuth,data=window.BlogData;
  var $=function(id){return document.getElementById(id);};
  var labels={article:'文章',album:'图册',moment:'动态',comment:'评论'};
  var classifiers={article:'篇',album:'本',moment:'条',comment:'条'};
  var amountFormat=new Intl.NumberFormat('zh-CN');
  var timeFormat=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'medium',timeStyle:'short'});
  var pageSize=5, article=null, articleCursor=null, articleRead=0;
  var dialog=null, sheet=null, sending=null, retry=null;
  var shareDialog=null, toast=null, toastTimer=null;

  function Encourage_Node(tag,text,css) {
    var el=document.createElement(tag);
    if(text!==undefined)el.textContent=text;
    if(css)el.className=css;
    return el;
  }

  function Encourage_Button(kind,id) {
    var button=Encourage_Node('button',undefined,'glass-action glass-action-icon glass-action-coin');
    button.type='button';
    button.setAttribute('aria-label','鼓励这'+classifiers[kind]+labels[kind]);
    button.setAttribute('aria-haspopup','dialog');
    button.title='鼓励';
    button.dataset.encourageKind=kind;
    button.dataset.encourageId=id;
    var icon=Encourage_Node('span',undefined,'coin-icon');
    icon.setAttribute('aria-hidden','true');button.append(icon);
    return button;
  }

  function Encourage_ContentButton(kind,item) {
    return Encourage_Button(kind,item.community?'item:'+item.id:item.id);
  }

  function Encourage_CommentButton(comment) {
    if(comment.legacy||(comment.status&&comment.status!=='approved')||!(comment.profileId||comment.author_id))return null;
    return Encourage_Button('comment',comment.id);
  }

  function Share_Set(button,path,title) {
    button.dataset.shareUrl=new URL(path,window.BlogConfig?.SITE_BASE_URL||document.baseURI).href;
    button.dataset.shareTitle=title;
  }

  function Share_Button(path,title,label) {
    var button=Encourage_Node('button',undefined,'glass-action glass-action-icon');
    button.type='button';button.title='分享';button.setAttribute('aria-label',label);
    var icon=Encourage_Node('span',undefined,'share-icon');
    icon.setAttribute('aria-hidden','true');button.append(icon);
    Share_Set(button,path,title);
    return button;
  }

  function Encourage_Toast(message) {
    if(!toast) {
      toast=Encourage_Node('p',undefined,'coin-toast');toast.setAttribute('role','status');
      document.body.append(toast);
    }
    clearTimeout(toastTimer);toast.textContent=message;toast.hidden=false;
    toastTimer=setTimeout(function(){toast.hidden=true;},2300);
  }

  function Share_ShowLink(url) {
    if(!shareDialog) {
      shareDialog=Encourage_Node('dialog',undefined,'coin-dialog');
      shareDialog.setAttribute('aria-labelledby','shareLinkHeading');
      shareDialog.innerHTML='<h2 id="shareLinkHeading">分享链接</h2><label for="shareLinkValue">复制链接</label><input id="shareLinkValue" readonly><div class="coin-dialog-actions"><button class="glass-action" type="button">完成</button></div>';
      shareDialog.querySelector('button').onclick=function(){shareDialog.close();};
      document.body.append(shareDialog);
    }
    var field=$('shareLinkValue');field.value=url;
    if(!shareDialog.open)shareDialog.showModal();
    field.focus();field.select();
  }

  async function Share_Copy(button) {
    var url=button.dataset.shareUrl;
    if(navigator.share) {
      try{await navigator.share({title:button.dataset.shareTitle,url:url});return;}
      catch(error){if(error.name==='AbortError')return;}
    }
    try{await navigator.clipboard.writeText(url);Encourage_Toast('链接已复制。');}
    catch(error){Share_ShowLink(url);}
  }

  function Encourage_Card(entry) {
    var item=Encourage_Node('li',undefined,'encouragement-card');
    var meta=Encourage_Node('div',undefined,'encouragement-meta');
    var sender=entry.sender||{},named=/^[a-zA-Z0-9_]{3,30}$/.test(sender.username||'');
    var author=Encourage_Node(named?'a':'span',undefined,'encouragement-sender');
    if(named){author.href='profile.html?username='+encodeURIComponent(sender.username);author.rel='nofollow';}
    var avatar=Encourage_Node('img',undefined,'encouragement-avatar');
    avatar.src=window.PublicCards?.avatar(sender.avatar_url)||'assets/avatar-default.jpg';
    avatar.alt='';avatar.width=36;avatar.height=36;avatar.loading='lazy';
    avatar.addEventListener('error',function(){avatar.src='assets/avatar-default.jpg';},{once:true});
    var identity=Encourage_Node('span',undefined,'encouragement-identity');
    identity.append(Encourage_Node('strong',sender.display_name||sender.username||'已注销用户'));
    var date=new Date(entry.created_at);
    if(!Number.isNaN(date.getTime())) {
      var time=Encourage_Node('time',timeFormat.format(date));time.dateTime=date.toISOString();identity.append(time);
    }
    author.append(avatar,identity);
    var amount=Encourage_Node('strong',undefined,'encouragement-amount');
    var icon=Encourage_Node('span',undefined,'coin-icon');icon.setAttribute('aria-hidden','true');
    amount.append(icon,amountFormat.format(entry.amount)+' 枚拾光币');
    meta.append(author,amount);item.append(meta,Encourage_Node('p',entry.reason));
    return item;
  }

  function Encourage_Read(target,before) {
    return target.kind==='article'?data.articleEncouragements(target.id,before):data.targetEncouragements(target.kind,target.id,before);
  }

  function Encourage_RenderPage(list,button,result,append) {
    if(!append)list.replaceChildren();
    var entries=result.entries.slice(0,pageSize);
    list.append.apply(list,entries.map(Encourage_Card));
    button.hidden=result.entries.length<=pageSize;
    return entries.at(-1)||null;
  }

  async function Encourage_ArticlePage(more) {
    if(!article||!data.articleEncouragements)return;
    var request=++articleRead,button=$('postEncouragementMore'),after=more?articleCursor:null;
    button.disabled=true;
    try {
      var result=await Encourage_Read(article,after);
      if(request!==articleRead)return;
      var panel=$('postEncouragements'),list=$('postEncouragementList'),wasHidden=panel.hidden;
      articleCursor=Encourage_RenderPage(list,button,result,!!after);
      panel.hidden=!list.children.length;
      if(wasHidden&&!panel.hidden&&location.hash==='#postEncouragements')panel.scrollIntoView({block:'start'});
      $('postEncouragementStatus').textContent='';
    } catch(error) {
      if(request===articleRead&&more)$('postEncouragementStatus').textContent='暂时无法加载更多鼓励，请重试。';
      throw error;
    } finally {if(request===articleRead)button.disabled=false;}
  }

  function Encourage_ShowArticle(post) {
    if(post?.slug===article?.id)return;
    window.ShiguangPoints?.showArticle(post);
    article=post?{kind:'article',id:post.slug}:null;articleRead++;articleCursor=null;
    $('postActions').hidden=!post;$('postEncouragements').hidden=true;
    $('postEncouragementList').replaceChildren();
    if(!post)return;
    Share_Set($('postShare'),'posts/'+encodeURIComponent(post.slug),post.title);
    $('postEncourage').dataset.encourageId=post.slug;
    Encourage_ArticlePage(false).catch(function(){});
  }

  function Encourage_FormEnabled(enabled) {
    $('postCoinAmount').disabled=!enabled;$('postCoinReason').disabled=!enabled;
    $('postCoinSend').disabled=!enabled;$('coinClose').disabled=!!sending;
  }

  function Encourage_Balance(value) {
    sheet.balance=value;$('postCoinBalance').textContent=amountFormat.format(value);
    $('postCoinAmount').max=String(Math.max(1,Math.min(value,200)));
    Encourage_FormEnabled(value>0);
  }

  function Encourage_CreateDialog() {
    dialog=Encourage_Node('dialog',undefined,'coin-dialog');dialog.id='postEncourageDialog';
    dialog.setAttribute('aria-labelledby','coinDialogHeading');
    dialog.innerHTML='<header class="coin-dialog-header"><span class="coin-icon" aria-hidden="true"></span><h2 id="coinDialogHeading"></h2><button class="glass-action glass-action-icon" id="coinClose" type="button" aria-label="关闭鼓励">×</button></header>'+
      '<p class="coin-status" id="postCoinStatus" role="status"></p><a class="glass-action" id="coinLogin" hidden>登录后鼓励</a>'+
      '<form id="postEncourageForm" hidden><p class="coin-balance-line">余额 <strong id="postCoinBalance">—</strong> 枚拾光币</p>'+
      '<label for="postCoinAmount">鼓励金额</label><input id="postCoinAmount" type="number" inputmode="numeric" min="1" max="200" step="1" value="1" required>'+
      '<label for="postCoinReason">鼓励理由</label><textarea id="postCoinReason" rows="3" maxlength="400" placeholder="写下想对作者说的话" required></textarea>'+
      '<p class="coin-dialog-hint">金额、头像、昵称、时间和理由会公开显示。</p><div class="coin-dialog-actions"><button class="glass-action glass-action-coin" id="postCoinSend" type="submit">送出鼓励</button></div></form>'+
      '<section class="coin-dialog-history" id="coinDialogHistory" hidden aria-labelledby="coinHistoryHeading"><h3 id="coinHistoryHeading">收到的鼓励</h3><ol class="encouragement-list" id="coinDialogList"></ol><p class="coin-status" id="coinDialogEmpty">还没有鼓励。</p><button class="glass-action" id="coinDialogMore" type="button" hidden>查看更多鼓励</button></section>';
    document.body.append(dialog);
    $('postEncourageForm').addEventListener('submit',Encourage_Send);
    $('coinClose').onclick=function(){if(!sending)Encourage_Close();};
    $('coinDialogMore').onclick=function(){
      var current=sheet;
      Encourage_DialogPage(current,true).catch(function(error){if(current===sheet)$('postCoinStatus').textContent=error.message;});
    };
    dialog.addEventListener('cancel',function(event){event.preventDefault();if(!sending)Encourage_Close();});
  }

  function Encourage_Close() {
    sheet=null;sending=null;
    if(dialog?.open)dialog.close();
  }

  async function Encourage_DialogPage(current,more) {
    var request=++current.read,button=$('coinDialogMore');button.disabled=true;
    try {
      var result=await Encourage_Read(current.target,more?current.cursor:null);
      if(current!==sheet||request!==current.read)return;
      if(current.target.kind!=='article'){
        var list=$('coinDialogList');
        current.cursor=Encourage_RenderPage(list,button,result,more);
        $('coinDialogHistory').hidden=!result.available;$('coinDialogEmpty').hidden=!!list.children.length;
      }
      return result;
    } finally {if(current===sheet&&request===current.read)button.disabled=false;}
  }

  async function Encourage_Open(button) {
    if(sheet||!auth||!data)return;
    var target={kind:button.dataset.encourageKind,id:button.dataset.encourageId};
    if(!Object.hasOwn(labels,target.kind)||!target.id)return;
    if(!dialog)Encourage_CreateDialog();
    var current={target:target,viewer:undefined,balance:null,cursor:null,read:0};sheet=current;
    $('coinDialogHeading').textContent='鼓励'+labels[target.kind];
    $('postCoinStatus').textContent='正在读取鼓励记录…';
    $('coinDialogHistory').hidden=true;$('coinLogin').hidden=true;
    var form=$('postEncourageForm');form.reset();form.hidden=true;
    Encourage_FormEnabled(false);dialog.showModal();
    try {
      await auth.ready();
      if(current!==sheet)return;
      current.viewer=auth.user()?.id||null;
      var result=await Encourage_DialogPage(current,false);
      if(current!==sheet)return;
      var status=$('postCoinStatus');
      if(!result.available){status.textContent='这'+classifiers[target.kind]+labels[target.kind]+'暂时无法接收鼓励。';return;}
      if(result.own_target||result.own_article){status.textContent='这是你发布的'+labels[target.kind]+'。';return;}
      if(!current.viewer){
        status.textContent='';
        var login=$('coinLogin');login.href='login.html?next='+encodeURIComponent(location.pathname+location.search+location.hash);login.hidden=false;
        return;
      }
      form.hidden=false;$('postCoinBalance').textContent='—';status.textContent='正在读取余额…';
      var available=Number(await data.coinBalance());
      if(current!==sheet)return;
      Encourage_Balance(available);
      status.textContent=available>0?'':'余额为 0 枚拾光币。';
      if(available>0)$('postCoinAmount').focus();
    } catch(error) {if(current===sheet)$('postCoinStatus').textContent=error.message;}
  }

  function Encourage_RequestId(key,amount,reason) {
    if(retry?.key===key&&retry.amount===amount&&retry.reason===reason)return retry.id;
    var id=crypto.randomUUID();
    try {
      var saved=JSON.parse(sessionStorage.getItem(key)||'null');
      if(saved?.amount===amount&&saved.reason===reason&&window.CommunitySchema.uuid(saved.id))id=saved.id;
      sessionStorage.setItem(key,JSON.stringify({id:id,amount:amount,reason:reason}));
    } catch(error) { /* In-memory retry still works when storage is unavailable. */ }
    retry={key:key,amount:amount,reason:reason,id:id};return id;
  }

  async function Encourage_Send(event) {
    event.preventDefault();
    var current=sheet;
    if(sending||!current?.viewer||auth.user()?.id!==current.viewer||current.balance===null)return;
    var target=current.target,form=$('postEncourageForm'),status=$('postCoinStatus');
    var amount=Number($('postCoinAmount').value),reason=$('postCoinReason').value.trim();
    if(!Number.isInteger(amount)||amount<1||amount>Math.min(200,current.balance)||!reason||Array.from(reason).length>200){
      status.textContent='请输入可用余额内的整数金额，并填写 1–200 字的理由。';return;
    }
    var key='blog-encouragement:'+current.viewer+':'+(target.kind==='article'?target.id:target.kind+':'+target.id);
    var request=Encourage_RequestId(key,amount,reason);sending=current;
    Encourage_FormEnabled(false);status.textContent='正在送出鼓励…';
    try {
      var receipt=await (target.kind==='article'?data.sendEncouragement(target.id,amount,reason,request):
        data.sendTargetEncouragement(target.kind,target.id,amount,reason,request));
      if(retry?.id===request)retry=null;
      try{if(JSON.parse(sessionStorage.getItem(key)||'null')?.id===request)sessionStorage.removeItem(key);}catch(error){}
      if(current!==sheet)return;
      form.reset();sending=null;
      var message='已送出 '+amountFormat.format(amount)+' 枚拾光币。';
      if(target.kind==='article'){
        Encourage_Close();Encourage_Toast(message);
        try{await Encourage_ArticlePage(false);}catch(error){Encourage_Toast('鼓励已送出，刷新页面可查看记录。');}
      }else{
        Encourage_Balance(Number(receipt.balance));status.textContent=message;
        try{await Encourage_DialogPage(current,false);}catch(error){if(current===sheet)status.textContent='鼓励已送出，重新打开可查看记录。';}
      }
    } catch(error) {if(current===sheet)status.textContent=error.message;}
    finally {if(sending===current){sending=null;Encourage_FormEnabled(current.balance>0);}}
  }

  document.addEventListener('click',function(event){
    var button=event.target.closest('button[data-encourage-kind],button[data-share-url]');
    if(!button)return;
    if(button.dataset.shareUrl)Share_Copy(button);else Encourage_Open(button);
  });
  document.addEventListener('blog-auth-change',function(){
    if(sheet?.viewer!==undefined&&sheet.viewer!==(auth.user()?.id||null))Encourage_Close();
  });
  if($('postEncouragementMore'))$('postEncouragementMore').onclick=function(){Encourage_ArticlePage(true).catch(function(){});};
  window.Encouragements={showArticle:Encourage_ShowArticle,contentButton:Encourage_ContentButton,
    commentButton:Encourage_CommentButton,shareButton:Share_Button};
})();
