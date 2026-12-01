(function () {
  'use strict';
  var $=function(id){return document.getElementById(id);};
  var panel=$('coins');
  if(!panel)return;
  var auth=window.BlogAuth,data=window.BlogData;
  var list=$('accountCoinList'),status=$('accountCoinStatus'),more=$('accountCoinMore'),refresh=$('accountCoinRefresh');
  var filters=Array.from(panel.querySelectorAll('[data-coin-direction]'));
  var metrics={balance:$('accountCoinBalance'),income:$('accountCoinIncome'),expense:$('accountCoinExpense')};
  var labels={article:'文章',album:'图册',moment:'动态',comment:'评论'};
  var amounts=new Intl.NumberFormat('zh-CN');
  var times=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'medium',timeStyle:'short'});
  var owner=null,serial=0,direction='all',cursor=null;

  function Wallet_Node(tag,value,css) {
    var node=document.createElement(tag);
    if(value)node.textContent=value;
    if(css)node.className=css;
    return node;
  }

  function Wallet_Status(message,error) {
    status.textContent=message;
    status.classList.toggle('err',!!error);
  }

  function Wallet_Filter(next) {
    direction=next;
    filters.forEach(function(button){button.setAttribute('aria-pressed',String(button.dataset.coinDirection===next));});
  }

  function Wallet_Clear() {
    serial++;owner=null;cursor=null;
    Wallet_Filter('all');Wallet_Status('');
    Object.values(metrics).forEach(function(metric){metric.textContent='—';});
    list.replaceChildren();list.removeAttribute('aria-busy');
    more.hidden=true;more.disabled=false;refresh.disabled=false;
  }

  function Wallet_Entry(entry) {
    var incoming=entry.direction==='income';
    var title=entry.kind==='featured'?'精选奖励':entry.kind==='level'?'V'+entry.level+' 等级奖励':incoming?'收到鼓励':'送出鼓励';
    var row=Wallet_Node('li',undefined,'coin-wallet-entry');
    var text=Wallet_Node('div',undefined,'coin-wallet-entry-text');
    var details=Wallet_Node('div',undefined,'coin-wallet-entry-details');
    var type=labels[entry.content_kind];
    var subject=entry.content_title?(type?type+' · ':'')+entry.content_title:type;
    if(subject)details.append(Wallet_Node('span',subject));
    if(entry.counterparty)details.append(Wallet_Node('span',(incoming?'来自 ':'送给 ')+entry.counterparty));
    var date=new Date(entry.created_at);
    var time=Wallet_Node('time',times.format(date));time.dateTime=entry.created_at;details.append(time);
    text.append(Wallet_Node('strong',title),details);
    if(entry.reason)text.append(Wallet_Node('p',entry.reason,'coin-wallet-entry-reason'));
    var amount=Wallet_Node('span',(incoming?'+':'−')+amounts.format(entry.amount)+' 枚','coin-wallet-entry-amount');
    amount.dataset.direction=entry.direction;
    row.append(text,amount);
    return row;
  }

  async function Wallet_Load(append) {
    var actor=owner;
    if(!actor||auth.user()?.id!==actor||panel.hidden)return;
    var request=++serial,after=append?cursor:null;
    function current(){return request===serial&&owner===actor&&auth.user()?.id===actor&&!panel.hidden;}
    if(!append){cursor=null;more.hidden=true;list.replaceChildren();}
    more.disabled=true;refresh.disabled=true;list.setAttribute('aria-busy','true');
    Wallet_Status(append?'正在加载更多明细…':'正在加载拾光币明细…');
    try{
      var statement=await data.coinStatement(direction,after);
      if(!current())return;
      Object.keys(metrics).forEach(function(key){metrics[key].textContent=amounts.format(statement[key]);});
      list.append.apply(list,statement.entries.map(Wallet_Entry));
      cursor=statement.entries.at(-1)||after;
      more.hidden=!statement.has_more||!cursor;
      Wallet_Status(list.children.length?'':direction==='all'?'还没有拾光币流水。':direction==='income'?'还没有收入记录。':'还没有支出记录。');
    }catch(error){
      if(current())Wallet_Status('暂时无法加载拾光币明细，请重试。',true);
    }finally{
      if(current()){more.disabled=false;refresh.disabled=false;list.removeAttribute('aria-busy');}
    }
  }

  filters.forEach(function(button){button.addEventListener('click',function(){
    if(direction===button.dataset.coinDirection)return;
    Wallet_Filter(button.dataset.coinDirection);Wallet_Load(false);
  });});
  more.addEventListener('click',function(){Wallet_Load(true);});
  refresh.addEventListener('click',function(){Wallet_Load(false);});
  window.addEventListener('workspace-route-change',function(event){
    if(event.detail.route!=='coins'){if(owner)Wallet_Clear();return;}
    var next=auth.user()?.id;
    if(!next||next===owner)return;
    Wallet_Clear();owner=next;Wallet_Load(false);
  });
  window.addEventListener('pageshow',function(event){if(event.persisted)Wallet_Load(false);});
  window.AccountCoins={clear:Wallet_Clear};
})();
