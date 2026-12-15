(function(){
  'use strict';
  var cards=window.PublicCards, config=window.BlogConfig;
  var grid=document.getElementById('memberGrid'), more=document.getElementById('memberMore');
  var status=document.getElementById('memberStatus'), size=24, offset=0;
  window.BlogTheme.setup();

  function Member_CreateCard(person){
    var link=cards.node('a',undefined,'member-card glass-card');
    link.href='profile.html?username='+encodeURIComponent(person.username);
    link.rel='nofollow';
    var img=cards.node('img');
    img.alt='';img.width=60;img.height=60;img.loading='lazy';img.referrerPolicy='no-referrer';
    img.src=cards.avatar(person.avatar_url);
    img.addEventListener('error',function(){img.src='assets/avatar-default.jpg';},{once:true});
    var identity=cards.node('div');
    identity.append(cards.node('h2',person.display_name||person.username),cards.node('p','@'+person.username));
    var joined=cards.node('time');joined.dateTime=person.created_at;
    joined.textContent='加入于 '+new Date(person.created_at).toLocaleDateString('zh-CN',{year:'numeric',month:'long',day:'numeric',timeZone:'Asia/Shanghai'});
    link.append(img,identity,cards.node('p',person.bio||'还没有简介。','member-bio'),joined);
    return link;
  }

  async function Member_LoadPage(){
    if(more.disabled)return;
    more.disabled=true;status.textContent='正在加载用户…';
    try{
      var url=new URL('/rest/v1/profiles',config.SUPABASE_URL);
      url.search=new URLSearchParams({select:'username,display_name,avatar_url,bio,created_at',order:'created_at.asc,username.asc',limit:size+1,offset:offset});
      var res=await fetch(url,{headers:{apikey:config.SUPABASE_PUBLISHABLE_KEY},credentials:'omit'});
      if(!res.ok)throw Error();
      var rows=await res.json(),page=rows.slice(0,size);
      grid.append(...page.map(Member_CreateCard));
      offset+=page.length;more.hidden=rows.length<=size;more.textContent='加载更多';
      status.textContent=offset?'已显示 '+offset+' 位用户':'暂无用户。';
    }catch(error){
      status.textContent='暂时无法读取用户列表。';more.textContent='重新加载';more.hidden=false;
    }finally{more.disabled=false;}
  }
  more.addEventListener('click',Member_LoadPage);
  Member_LoadPage();
})();
