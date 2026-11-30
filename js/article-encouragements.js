(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var actions = $('postActions');
  if (!actions) return;
  var auth = window.BlogAuth, data = window.BlogData;
  var dialog = $('postEncourageDialog'), form = $('postEncourageForm');
  var amountInput = $('postCoinAmount'), reasonInput = $('postCoinReason'), send = $('postCoinSend'), cancel = $('postCoinCancel');
  var article = null, cursor = null, loading = 0, opening = 0, transfer = null, retry = null, balance = null, owner = null;
  var numberFormat = new Intl.NumberFormat('zh-CN');
  var timeFormat = new Intl.DateTimeFormat('zh-CN', {timeZone:'Asia/Shanghai',dateStyle:'medium',timeStyle:'short'});
  var pageSize = 5;

  function ArticleCoin_Node(tag, text, css) {
    var node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (css) node.className = css;
    return node;
  }

  function ArticleCoin_Card(entry) {
    var item = ArticleCoin_Node('li',undefined,'encouragement-card');
    var header = ArticleCoin_Node('div',undefined,'encouragement-meta');
    var amount = ArticleCoin_Node('strong',undefined,'encouragement-amount');
    var icon = ArticleCoin_Node('span',undefined,'coin-icon');
    icon.setAttribute('aria-hidden','true');
    amount.append(icon,document.createTextNode(numberFormat.format(entry.amount)+' 枚拾光币'));
    var sender = entry.sender;
    var author = ArticleCoin_Node('span',sender.display_name);
    if (/^[a-zA-Z0-9_]{3,30}$/.test(sender.username||'')) {
      author = ArticleCoin_Node('a',sender.display_name);
      author.href = 'profile.html?username='+encodeURIComponent(sender.username);
      author.rel = 'nofollow';
    }
    var date = new Date(entry.created_at);
    var time = ArticleCoin_Node('time',timeFormat.format(date));
    time.dateTime = date.toISOString();
    header.append(amount,author,time);
    item.append(header,ArticleCoin_Node('p',entry.reason));
    return item;
  }

  async function ArticleCoin_Load(more) {
    if (!article || !data.articleEncouragements) return;
    var post=article, request=++loading, after=more?cursor:null;
    var button=$('postEncouragementMore'), list=$('postEncouragementList');
    button.disabled=true;
    try {
      var result=await data.articleEncouragements(post.slug,after);
      if (request!==loading || post!==article) return;
      if (!after) list.replaceChildren();
      var entries=result.entries.slice(0,pageSize);
      entries.forEach(function (row) { list.append(ArticleCoin_Card(row)); });
      cursor=entries.at(-1)||null;
      button.hidden=result.entries.length<=pageSize;
      var panel=$('postEncouragements'), wasHidden=panel.hidden;
      panel.hidden=!list.children.length;
      if(wasHidden&&!panel.hidden&&location.hash==='#postEncouragements')panel.scrollIntoView({block:'start'});
      $('postEncouragementStatus').textContent='';
      return result;
    } catch (error) {
      if (request!==loading || post!==article) return;
      if (more) $('postEncouragementStatus').textContent='暂时无法加载更多鼓励，请重试。';
      throw error;
    } finally {
      if (request===loading) button.disabled=false;
    }
  }

  function ArticleCoin_Show(post) {
    if (post===article || post&&article&&post.slug===article.slug) return;
    article=post;
    loading++;opening++;
    cursor=null;
    actions.hidden=!post;
    $('postEncouragements').hidden=true;
    $('postEncouragementList').replaceChildren();
    $('postActionStatus').textContent='';
    $('postShareLink').hidden=true;
    if(dialog.open)dialog.close();
    if(post)ArticleCoin_Load(false).catch(function () {});
  }

  async function ArticleCoin_Share() {
    if (!article) return;
    var url=new URL('posts/'+encodeURIComponent(article.slug),window.BlogConfig?.SITE_BASE_URL||document.baseURI).href;
    var status=$('postActionStatus'), field=$('postShareLink');
    status.textContent='';
    field.hidden=true;
    if (navigator.share) {
      try { await navigator.share({title:article.title,url:url}); return; }
      catch (error) { if(error.name==='AbortError')return; }
    }
    try {
      await navigator.clipboard.writeText(url);
      status.textContent='文章链接已复制。';
    } catch (error) {
      field.value=url;
      field.hidden=false;
      field.select();
      status.textContent='可复制下方链接分享文章。';
    }
  }

  function ArticleCoin_SetForm(enabled) {
    amountInput.disabled=!enabled;
    reasonInput.disabled=!enabled;
    send.disabled=!enabled;
    cancel.disabled=!!transfer;
  }

  async function ArticleCoin_Open() {
    if (!article || dialog.open || transfer) return;
    var post=article, request=++opening;
    var status=$('postActionStatus');
    status.textContent='';
    try {
      await auth.ready();
      if(request!==opening||post!==article)return;
      var user=auth.user();
      if (!user) {
        location.assign('login.html?next='+encodeURIComponent(location.pathname+location.search+location.hash));
        return;
      }
      var target=await data.articleEncouragements(post.slug);
      if(request!==opening||post!==article||auth.user()?.id!==user.id)return;
      if (!target.available||target.own_article) {
        status.textContent=target.own_article?'不能鼓励自己的文章。':'这篇文章暂时无法接收鼓励。';
        return;
      }
      owner=user.id;
      balance=null;
      $('postCoinBalance').textContent='—';
      $('postCoinStatus').textContent='正在读取余额…';
      ArticleCoin_SetForm(false);
      dialog.showModal();
      var availableBalance=Number(await data.coinBalance());
      if(request!==opening||!dialog.open||auth.user()?.id!==owner)return;
      balance=availableBalance;
      $('postCoinBalance').textContent=numberFormat.format(balance);
      $('postCoinStatus').textContent=balance>0?'':'余额为 0 枚。精选奖励、等级奖励和收到的鼓励会计入余额。';
      ArticleCoin_SetForm(balance>0);
      if(balance>0){amountInput.max=String(Math.min(balance,200));amountInput.focus();}
    } catch (error) {
      if(request===opening)(dialog.open?$('postCoinStatus'):status).textContent=error.message;
    }
  }

  function ArticleCoin_RequestId(key, amount, reason) {
    if(retry?.key===key&&retry.amount===amount&&retry.reason===reason)return retry.id;
    var id=crypto.randomUUID();
    try {
      var stored=JSON.parse(sessionStorage.getItem(key)||'null');
      if(stored?.amount===amount&&stored.reason===reason&&window.CommunitySchema.uuid(stored.id))id=stored.id;
      sessionStorage.setItem(key,JSON.stringify({id:id,amount:amount,reason:reason}));
    } catch (error) { /* The request identifier still protects the submitted transaction. */ }
    retry={key:key,amount:amount,reason:reason,id:id};
    return id;
  }

  async function ArticleCoin_Send(event) {
    event.preventDefault();
    if (transfer || !dialog.open || !article || auth.user()?.id!==owner || balance===null) return;
    var post=article, amount=Number(amountInput.value), reason=reasonInput.value.trim();
    if (!Number.isInteger(amount)||amount<1||amount>Math.min(200,balance)||!reason||Array.from(reason).length>200) {
      $('postCoinStatus').textContent='请输入可用余额内的整数金额，并填写鼓励理由。';
      return;
    }
    var key='blog-encouragement:'+owner+':'+post.slug;
    var attempt={id:ArticleCoin_RequestId(key,amount,reason),actor:owner};
    transfer=attempt;
    ArticleCoin_SetForm(false);
    $('postCoinStatus').textContent='正在送出鼓励…';
    try {
      await data.sendEncouragement(post.slug,amount,reason,attempt.id);
      if(retry?.id===attempt.id)retry=null;
      try {
        if(JSON.parse(sessionStorage.getItem(key)||'null')?.id===attempt.id)sessionStorage.removeItem(key);
      } catch (error) { /* Optional retry storage. */ }
      if(transfer!==attempt||auth.user()?.id!==attempt.actor||post!==article)return;
      form.reset();
      dialog.close();
      $('postActionStatus').textContent='已送出 '+amount+' 枚拾光币。';
      try { await ArticleCoin_Load(false); }
      catch (error) {
        if(transfer===attempt)$('postActionStatus').textContent='鼓励已送出，刷新页面可查看最新记录。';
      }
    } catch (error) {
      if(transfer===attempt)$('postCoinStatus').textContent=error.message;
    } finally {
      if(transfer===attempt){transfer=null;ArticleCoin_SetForm(balance>0);}
    }
  }

  $('postShare').addEventListener('click',ArticleCoin_Share);
  $('postEncourage').addEventListener('click',ArticleCoin_Open);
  $('postEncouragementMore').addEventListener('click',function () { ArticleCoin_Load(true).catch(function () {}); });
  form.addEventListener('submit',ArticleCoin_Send);
  cancel.addEventListener('click',function () { if(!transfer)dialog.close(); });
  dialog.addEventListener('cancel',function (event) { if(transfer)event.preventDefault(); });
  dialog.addEventListener('close',function () { opening++;owner=null; });
  document.addEventListener('blog-auth-change',function () {
    var newActor=auth.user()?.id;
    if(owner===null||owner===newActor)return;
    opening++;
    transfer=null;owner=null;balance=null;
    form.reset();
    ArticleCoin_SetForm(false);
    if(dialog.open)dialog.close();
  });
  window.ArticleEncouragements = {show:ArticleCoin_Show};
})();
