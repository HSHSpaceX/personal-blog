(function () {
  'use strict';
  function Workspace_Create(options) {
    var root=options.root, nav=options.nav, toggle=options.toggle, backdrop=options.backdrop, current='', enabled=false;
    var stateKey='accountWorkspacePosition', position=Number.isInteger((history.state||{})[stateKey])?history.state[stateKey]:0, acceptedURL=location.href, restoring=false;
    function Workspace_RecordPosition(value) { var state=Object.assign({},history.state);state[stateKey]=value;history.replaceState(state,'',location.href);position=value;acceptedURL=location.href; }
    Workspace_RecordPosition(position);
    var aliases={main:'overview',content:'articles',settings:'security'};
    var panels=Array.from(root.querySelectorAll('[data-workspace-panel]'));
    var routes={articles:'content',moments:'content',albums:'content'};
    var mobileQuery=window.matchMedia('(max-width: 700px)');
    function Workspace_StoredExpansion() {
      if(mobileQuery.matches||document.documentElement.classList.contains('editor-focus'))return false;
      try{return sessionStorage.getItem(options.key||'account-directory')==='true';}
      catch(error){return false;}
    }
    function Workspace_FitDirectory() {
      if(!enabled||mobileQuery.matches||!root.classList.contains('directory-open'))return;
      var top=Math.max(0,Math.ceil(root.getBoundingClientRect().top))+'px';
      if(root.style.getPropertyValue('--directory-visible-top')!==top)root.style.setProperty('--directory-visible-top',top);
    }
    function Workspace_RevealLink(link) {
      if(!link||!nav.clientHeight)return;
      var viewport=nav.getBoundingClientRect();
      var row=link.getBoundingClientRect();
      var topGap=row.top-viewport.top-4;
      var bottomGap=row.bottom-viewport.bottom+4;
      if(topGap<0)nav.scrollTop+=topGap;
      else if(bottomGap>0)nav.scrollTop+=bottomGap;
    }
    function Workspace_FocusLink(link) {
      link.focus({preventScroll:true});
      Workspace_RevealLink(link);
    }
    function Workspace_SetExpanded(expanded,remember) {
      root.classList.toggle('directory-open',expanded);toggle.setAttribute('aria-expanded',String(expanded));
      toggle.setAttribute('aria-label',expanded?'收起目录':'展开目录');
      toggle.title=expanded?'收起目录':'展开目录';
      if(backdrop)backdrop.hidden=!expanded;
      var body=root.querySelector('.workspace-body');
      if(body)body.inert=mobileQuery.matches&&expanded;
      if(expanded){
        Workspace_FitDirectory();
        Workspace_RevealLink(nav.querySelector('[aria-current="page"]'));
      }
      if(!mobileQuery.matches&&remember!==false)try{sessionStorage.setItem(options.key||'account-directory',String(expanded));}catch(error){/* Optional layout preference. */}
    }
    function Workspace_Show(route,focus) {
      if(!enabled)return;
      route=aliases[route]||route;var panelId=routes[route]||route;
      var panel=panels.find(function(p){return p.id===panelId && (!p.dataset.adminPanel || window.BlogAuth.isAdmin());});
      if(!panel){route='overview';panelId=route;panel=panels.find(function(p){return p.id===route;});}
      if(!panel)return;
      current=route;panels.forEach(function(p){p.hidden=p!==panel;});
      nav.querySelectorAll('[data-workspace-route]').forEach(function(a){if(a.dataset.workspaceRoute===route)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');});
      root.dataset.activeModule=route;
      if(panelId==='content')root.dataset.contentType=route==='moments'?'moment':route==='albums'?'album':'article';
      window.dispatchEvent(new CustomEvent('workspace-route-change',{detail:{route:route,panel:panelId,type:root.dataset.contentType}}));
      if(mobileQuery.matches)Workspace_SetExpanded(false);
      else {
        Workspace_FitDirectory();
        Workspace_RevealLink(nav.querySelector('[aria-current="page"]'));
      }
      if(focus){panel.setAttribute('tabindex','-1');panel.focus({preventScroll:true});}
      var frame=panel.querySelector('iframe[data-account-frame]');if(frame && !frame.getAttribute('src'))frame.src=frame.dataset.accountFrame;
    }
    function Workspace_Restore(internal) {
      if(!enabled)return;
      if(restoring){if(location.href===acceptedURL)restoring=false;return;}
      var next=(history.state||{})[stateKey];
      if(!Number.isInteger(next))next=internal?position:position+1;
      if(!internal && location.href!==acceptedURL && options.beforeLeave && !options.beforeLeave()){
        if(next!==position){restoring=true;history.go(position-next);}else history.replaceState(history.state,'',acceptedURL);
        return;
      }
      Workspace_RecordPosition(next);
      var route=location.hash.slice(1);if(!route){var q=new URLSearchParams(location.search);route=q.has('comment')?'my-comments':q.has('revision')?'articles':q.has('edit')?'profile':'overview';}
      Workspace_Show(route,false);
    }
    function Workspace_Navigate(route,internal) {
      if(restoring)return false;
      var hash=location.hash.slice(1);
      if((aliases[hash]||hash)===route){Workspace_Show(route,true);return true;}
      if(!internal&&enabled&&options.beforeLeave&&!options.beforeLeave())return false;
      var url=new URL(location.href);url.hash=route;var state=Object.assign({},history.state);state[stateKey]=position+1;
      history.pushState(state,'',url);Workspace_RecordPosition(position+1);Workspace_Show(route,true);return true;
    }
    toggle.addEventListener('click',function(){
      var expanded=toggle.getAttribute('aria-expanded')!=='true';
      Workspace_SetExpanded(expanded);
      if(!expanded)return;
      var link=nav.querySelector('[aria-current="page"]')||nav.querySelector('a:not([hidden])');
      if(link)Workspace_FocusLink(link);
    });
    if(backdrop)backdrop.addEventListener('click',function(){Workspace_SetExpanded(false);toggle.focus({preventScroll:true});});
    nav.addEventListener('click',function(e){var a=e.target.closest('[data-workspace-route]');if(a){e.preventDefault();Workspace_Navigate(a.dataset.workspaceRoute);}});
    nav.addEventListener('keydown',function(e){if(!['ArrowUp','ArrowDown','Home','End'].includes(e.key))return;var links=Array.from(nav.querySelectorAll('a,button')).filter(function(a){return !a.closest('[hidden]');});var index=links.indexOf(document.activeElement);if(index<0)return;e.preventDefault();var next=e.key==='Home'?0:e.key==='End'?links.length-1:(index+(e.key==='ArrowUp'?-1:1)+links.length)%links.length;Workspace_FocusLink(links[next]);});
    window.addEventListener('hashchange',function(){Workspace_Restore(false);});window.addEventListener('popstate',function(){Workspace_Restore(false);});
    document.addEventListener('keydown',function(e){if(e.key==='Escape'&&root.classList.contains('directory-open')){Workspace_SetExpanded(false);toggle.focus({preventScroll:true});}if(e.key==='Tab'&&root.classList.contains('directory-open')&&mobileQuery.matches){var focusable=[toggle].concat(Array.from(nav.querySelectorAll('a,button')).filter(function(a){return !a.closest('[hidden]');}));var first=focusable[0],last=focusable[focusable.length-1];if(e.shiftKey&&document.activeElement===first){e.preventDefault();Workspace_FocusLink(last);}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus({preventScroll:true});}}});
    mobileQuery.addEventListener('change',function(){
      if(!enabled)return;
      var expanded=Workspace_StoredExpansion();
      var restoreFocus=!expanded&&nav.contains(document.activeElement);
      Workspace_SetExpanded(expanded,false);
      if(restoreFocus)toggle.focus({preventScroll:true});
    });
    window.addEventListener('scroll',Workspace_FitDirectory,{passive:true});
    window.addEventListener('resize',Workspace_FitDirectory);
    Workspace_SetExpanded(Workspace_StoredExpansion(),false);
    return {navigate:Workspace_Navigate,refresh:function(){Workspace_Restore(true);},setEnabled:function(value){enabled=value;restoring=false;if(value){Workspace_Restore(true);Workspace_SetExpanded(Workspace_StoredExpansion(),false);}else {panels.forEach(function(p){p.hidden=true;});root.querySelectorAll('iframe[data-account-frame]').forEach(function(f){f.removeAttribute('src');});Workspace_SetExpanded(false,false);}}};
  }
  window.AccountWorkspace={create:Workspace_Create};
})();
