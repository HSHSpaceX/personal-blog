(function () {
  'use strict';
  var auth=window.BlogAuth,data=window.PublicProfileData,cards=window.PublicCards;
  window.BlogTheme.setup();
  var $=function(id){return document.getElementById(id);};
  var target=null,generation=0,pageGeneration=0,tab='moment',offset=0,legacyRows=[],legacyIndex=0,pageStartLegacy=0,cursors=[],hasNext=false,mappedSeen=new Set();
  var factsGeneration=0,levelGeneration=0,followers=0;
  var coverPreview='',removeCover=false;
  function Profile_IsBackground(value){
    return /^cover-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(webp|jpg|png)$/.test(value);
  }
  function Profile_ShowBackground(url){
    var img=$('profileBackdrop');
    img.hidden=!url;
    if(url)img.src=url;else img.removeAttribute('src');
  }
  function Profile_PreviewBackground(url){
    if(coverPreview)URL.revokeObjectURL(coverPreview);
    coverPreview=url&&url.startsWith('blob:')?url:'';
    var preview=$('profileBackgroundPreview');
    preview.hidden=!url;$('profileBackgroundReset').hidden=!url;
    if(url)preview.src=url;else preview.removeAttribute('src');
  }
  $('profileBackdrop').addEventListener('error',function(){Profile_ShowBackground('');});
  $('profileBackgroundInput').addEventListener('change',function(){
    var file=this.files[0];if(!file)return;
    var valid=['image/jpeg','image/png','image/webp'].includes(file.type)&&file.size<=20*1024*1024;
    removeCover=false;
    if(!valid)this.value='';
    Profile_PreviewBackground(valid?URL.createObjectURL(file):$('profileBackdrop').getAttribute('src'));
    $('profileBackgroundStatus').textContent=valid?'保存资料后生效':'请选择 20 MB 内的 JPG、PNG 或 WebP 图片。';
  });
  $('profileBackgroundReset').addEventListener('click',function(){
    $('profileBackgroundInput').value='';removeCover=true;Profile_PreviewBackground('');
    $('profileBackgroundStatus').textContent='保存资料后恢复默认背景。';
  });
  async function Profile_SaveDetails(changes,actor,token){
    var file=$('profileBackgroundInput').files[0],old=target.background_path,storage;
    if(file||removeCover){
      changes.background_path=null;
      if(file){
        file=await window.ImageCompress.compress(file);
        var ext={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'}[file.type];
        if(!ext||file.size>2097152)throw Error('背景图压缩后仍超过 2 MB，请选择较小的图片。');
        if(token!==generation||auth.requireUser().id!==actor)return;
        changes.background_path='cover-'+crypto.randomUUID()+'.'+ext;
        storage=auth.client().storage.from('avatars');
        var result=await storage.upload(actor+'/'+changes.background_path,file,{contentType:file.type,upsert:false,cacheControl:'31536000'});
        if(result.error)throw Error('背景图上传失败，请稍后重试。');
      }
    }
    if(token!==generation||auth.requireUser().id!==actor)return;
    await window.BlogData.saveProfile(changes,actor);
    if('background_path' in changes&&Profile_IsBackground(old)&&token===generation&&auth.user()?.id===actor){
      try{await (storage||auth.client().storage.from('avatars')).remove([actor+'/'+old]);}catch(e){ /* Keep the saved cover. */ }
    }
  }
  function status(text,error){$('profileStatus').textContent=text;$('profileStatus').className='status-line '+(error?'err':'ok');}
  function clear(){if(window.ProfileComments)window.ProfileComments.clear();generation++;pageGeneration++;target=null;$('profileCards').replaceChildren();$('profileDetail').replaceChildren();$('profileLogout').hidden=true;$('profileEditor').hidden=true;$('profileOwnLinks').hidden=true;$('followBtn').hidden=true;$('profileMessage').hidden=true;$('profileMessage').removeAttribute('href');var levelEl=$('profileLevel');if(levelEl){levelEl.hidden=true;levelEl.replaceChildren();}
    $('profileFacts').hidden=true;$('profilePoints').replaceChildren();$('profileActivity').replaceChildren();followers=0;
    Profile_ShowBackground('');Profile_PreviewBackground('');removeCover=false;$('profileBackgroundStatus').textContent='';
    ['profileBackgroundInput','profileUsernameInput','profileDisplayInput','profileBioInput','profileAvatarInput'].forEach(function(id){$(id).value='';});}
  function Profile_RefreshFacts(profile,token){
    if(!data.facts)return;
    var request=++factsGeneration;
    data.facts({username:profile.username}).then(function(facts){
      if(token!==generation||request!==factsGeneration||!facts||facts.username!==profile.username)return;
      $('profilePoints').textContent=facts.points+' 分';
      $('profileActivity').replaceChildren(cards.visitTime(facts.last_visit_at));
      $('profileFacts').hidden=false;
    }).catch(function(){ /* Public profile facts can be temporarily unavailable. */ });
  }
  function Profile_RefreshVisibleFacts(){
    if(target&&document.visibilityState==='visible')Profile_RefreshFacts(target,generation);
  }
  function Profile_RefreshLevel(profile,token){
    if(!window.SiteLevels)return;
    var request=++levelGeneration;
    window.SiteLevels.profileLevel(profile,followers).then(function(info){
      if(token!==generation||request!==levelGeneration)return;
      var host=$('profileLevel');if(!host)return;
      host.innerHTML=window.SiteLevels.profileCardHTML(info,{compact:true});host.hidden=false;
    }).catch(function(){ /* Keep the rest of the profile usable. */ });
  }
  async function load(){
    clear();var token=generation;
    document.querySelectorAll('[data-private-entry]').forEach(function(el){el.hidden=true;});
    try{
      await auth.ready();if(token!==generation)return;
      document.querySelectorAll('[data-private-entry]').forEach(function(el){el.hidden=!auth.user();});
      var params=new URLSearchParams(location.search),query=params.get('username')?{username:params.get('username')}:{id:params.get('id')||(auth.user()&&auth.user().id)};
      if(!query.username&&!query.id)query={username:'hshspacex'};
      var loaded=await data.profile(query);if(token!==generation)return;target=loaded;
      if(!target)throw Error('找不到该用户资料。');
      $('profileName').textContent=target.display_name||target.username;$('profileUsername').textContent='@'+target.username;$('profileBio').textContent=target.bio||'还没有简介。';$('profileAvatar').src=cards.avatar(target.avatar_url);
      if(Profile_IsBackground(target.background_path)&&window.CommunitySchema.uuid(target.id)){
        Profile_ShowBackground(window.BlogConfig.SUPABASE_URL+'/storage/v1/object/public/avatars/'+target.id+'/'+target.background_path);
      }
      Profile_RefreshFacts(target,token);
      var own=!!auth.user()&&auth.user().id===target.id;$('profileOwnLinks').hidden=!own;$('profileLogout').hidden=!own;$('profileMessage').hidden=own;var messageTarget='messages.html?user='+encodeURIComponent(target.id);$('profileMessage').href=auth.user()?messageTarget:'login.html?next='+encodeURIComponent(messageTarget);
      $('profileEditor').hidden=!own||params.get('edit')!=='1';
      if(own){Profile_PreviewBackground($('profileBackdrop').getAttribute('src'));$('profileUsernameInput').value=target.username;$('profileDisplayInput').value=target.display_name;$('profileBioInput').value=target.bio;}
      if(auth.user()&&!own){$('followBtn').hidden=false;var following=await window.BlogData.following(target.id);if(token!==generation)return;$('followBtn').textContent=following?'取消关注':'关注';}
      var counts=await data.counts(target.id);if(token!==generation)return;$('profileFollowers').textContent=counts[0]+' 粉丝';$('profileFollowing').textContent=counts[1]+' 关注';
      followers=Number(counts[0])||0;
      Profile_RefreshLevel(target,token);
      tab=params.get('tab')||'moment';if(!['moment','article','album','comment','likes','followers','following'].includes(tab))tab='moment';
      await changeTab(tab,true);
      if(token!==generation)return;
      if(params.get('item')){var card=await data.item(params.get('item'));if(token!==generation)return;$('profileDetail').replaceChildren(cards.content(card,true));if(window.ProfileComments)await window.ProfileComments.show(params.get('item'));}
      status('公开主页。');
    }catch(e){if(token===generation)status(e.message,true);}
  }
  function followCard(p,token){
    var row=cards.node('article',undefined,'public-user-card');row.appendChild(cards.author(p));row.appendChild(cards.node('p',p.bio||'还没有简介。','public-text'));
    if(auth.user()&&auth.user().id!==p.id){var b=cards.node('button','关注','btn');b.type='button';row.appendChild(b);
      window.BlogData.following(p.id).then(function(has){if(token===pageGeneration)b.textContent=has?'取消关注':'关注';});
      b.addEventListener('click',async function(){var actor=auth.user();if(!actor)return;b.disabled=true;try{var has=await window.BlogData.toggleFollow(p.id);if(token===pageGeneration&&auth.user()&&auth.user().id===actor.id)b.textContent=has?'取消关注':'关注';}catch(e){if(token===pageGeneration)status(e.message,true);}finally{b.disabled=false;}});
    }return row;
  }
  async function showPage(){
    var token=++pageGeneration,identity=generation;var rows;
    $('profileCards').replaceChildren();$('profilePrev').disabled=true;$('profileNext').disabled=true;
    try{
      if(tab==='followers'||tab==='following')rows=await data[tab](target.id,offset);
      else if(tab==='likes')rows=await data.likes(target.id,offset);
      else rows=await data.content(target.id,tab,offset);
      if(token!==pageGeneration||identity!==generation)return;
      // Community data is paged by the server; append a bounded slice of the
      // legacy compatibility stream once Community pages end, without ownership.
      hasNext=rows.length===20;pageStartLegacy=legacyIndex;
      if(tab==='likes')rows=rows.map(data.resolveLegacy).filter(Boolean);
      if(!['followers','following','likes','comment'].includes(tab)){rows.forEach(function(r){if(['post','moment','album'].includes(r.target_type)&&!r.legacy)mappedSeen.add(r.target_type+':'+r.target_id);});if(rows.length<20){var extra=[];while(legacyIndex<legacyRows.length&&rows.length+extra.length<20){var candidate=legacyRows[legacyIndex++];if(!mappedSeen.has(candidate.target_type+':'+candidate.target_id))extra.push(candidate);}rows=rows.concat(extra);hasNext=legacyIndex<legacyRows.length;}}
      rows.forEach(function(r){$('profileCards').appendChild(tab==='followers'||tab==='following'?followCard(r,token):cards.content(r));});
      if(!rows.length)$('profileCards').appendChild(cards.node('p','暂无公开内容。'));
      $('profilePageLabel').textContent='第 '+(cursors.length+1)+' 页';$('profilePrev').disabled=cursors.length===0;$('profileNext').disabled=!hasNext;
    }catch(e){if(token===pageGeneration)status(e.message,true);}
  }
  async function changeTab(next,restoring){if(!restoring){var url=new URL(location.href);url.searchParams.set('tab',next);if(location.href!==url.href)history.pushState({},'',url);}tab=next;offset=0;legacyIndex=0;cursors=[];mappedSeen.clear();legacyRows=target.username.toLowerCase()==='hshspacex'?data.legacy(tab):[];
    document.querySelectorAll('[data-profile-tab]').forEach(function(b){b.setAttribute('aria-pressed',String(b.dataset.profileTab===tab));});await showPage();}
  document.querySelectorAll('[data-profile-tab]').forEach(function(b){b.addEventListener('click',function(){if(target)changeTab(b.dataset.profileTab);});});
  $('profileFollowers').addEventListener('click',function(){if(target)changeTab('followers');});$('profileFollowing').addEventListener('click',function(){if(target)changeTab('following');});
  $('profileNext').addEventListener('click',function(){cursors.push({offset:offset,legacyIndex:pageStartLegacy});offset+=20;showPage();});
  $('profilePrev').addEventListener('click',function(){var prev=cursors.pop();if(prev){offset=prev.offset;legacyIndex=prev.legacyIndex;showPage();}});
  $('profileEdit').addEventListener('click',function(){$('profileEditor').hidden=false;$('profileEditor').scrollIntoView({block:'start'});});
  $('profileSave').addEventListener('click',async function(){var token=generation;try{var actor=auth.requireUser().id;if(!target||target.id!==actor)throw Error('只能编辑自己的资料。');var username=$('profileUsernameInput').value.trim();if(!/^[a-zA-Z0-9_]{3,30}$/.test(username))throw Error('用户名须为 3–30 个英文、数字或下划线。');$('profileSave').disabled=true;
    await Profile_SaveDetails({username:username,display_name:$('profileDisplayInput').value.trim(),bio:$('profileBioInput').value.trim()},actor,token);if(token!==generation)return;
    var file=$('profileAvatarInput').files[0];if(file)await window.BlogData.uploadAvatar(file,actor);if(token!==generation)return;
    var url=new URL(location.href);url.searchParams.delete('id');url.searchParams.set('username',username);history.replaceState({},'',url);await load();status('资料已保存。');
    }catch(e){if(token===generation){status(e.message,true);$('profileBackgroundStatus').textContent=e.message;}}finally{$('profileSave').disabled=false;}});
  $('followBtn').addEventListener('click',async function(){var token=generation;if(!auth.user()||!target)return;try{$('followBtn').disabled=true;await window.BlogData.toggleFollow(target.id);if(token===generation)await load();}catch(e){if(token===generation)status(e.message,true);}finally{$('followBtn').disabled=false;}});
  $('profileLogout').addEventListener('click',async function(){clear();await auth.signOut();await load();});
  document.addEventListener('shiguang-points-change',function(event){
    if(!target||event.detail?.username&&event.detail.username!==target.username)return;
    Profile_RefreshFacts(target,generation);
    Profile_RefreshLevel(target,generation);
  });
  document.addEventListener('blog-visit-recorded',function(event){
    if(target?.id===event.detail?.userId)Profile_RefreshFacts(target,generation);
  });
  document.addEventListener('visibilitychange',Profile_RefreshVisibleFacts);
  window.addEventListener('pageshow',function(event){if(event.persisted)Profile_RefreshVisibleFacts();});
  window.addEventListener('popstate',load);document.addEventListener('blog-auth-change',load);load();
})();
