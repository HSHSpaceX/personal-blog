(function () {
  'use strict';
  var auth=window.BlogAuth, data=window.CommunityData, schema=window.CommunitySchema;
  var $=function(id){return document.getElementById(id);};
  var names={article:'文章',moment:'动态',album:'图册'}, states={draft:'draft · 草稿',pending:'pending · 待审',approved:'approved · 已审核，等待站点同步',rejected:'rejected · 已驳回'};
  var generation=0, draft=null, preview=null, assets=[], policyTarget=null, timers=[], busy=false, selection=[], itemRows=[], contentType='article', pickerGeneration=0, viewMode='list';
  var baseline='', bodyBaseline='', coverSerial=0, featureSerial=0, featureReady=true, editSession=0, savedRevisionId=null, legacyMappings=[];
  var editor=window.ContentEditor?(window.EditorEngine&&window.EditorEngine.use()&&window.ContentEditor.createVditor?window.ContentEditor.createVditor:window.ContentEditor.create)({editor:$('communityRichEditor'),toolbar:$('communityToolbar'),textarea:$('communityText'),onChange:Community_UpdateDirty,onFallback:Community_SyncEditorView,onError:function(text){message(text,true);Community_UpdateDirty();},onTool:function(tool){if($('communitySourceWrap')&&!$('communitySourceWrap').hidden){var parsed=editorBody();editor.setBody(parsed);$('communitySourceWrap').hidden=true;Community_SyncEditorView();}if(tool.cmd==='insertFormula'){var formula=window.prompt('LaTeX 公式（纯文本）：');if(formula)editor.insertText('$$'+formula+'$$');}else Community_OpenPicker(tool.cmd==='insertLocalImage'?'image':tool.cmd==='insertLocalVideo'?'video':'all');}}):null;
  /* ---- 草稿暂存：离开页面后回来内容还在 ---- */
  var draftScope='';
  var draftSaveSoon=window.DraftStore?window.DraftStore.debounce(function(){Community_DraftSave();},800):null;
  function Community_SetOrigin(body){
    var select=$('communityOrigin'), link=$('communitySourceUrl');
    if(!select||!link)return;
    if(body){select.value=body.origin_type==='repost'?'repost':'original';link.value=body.source_url||'';}
    var repost=select.value==='repost';
    $('communitySourceField').hidden=!repost;link.disabled=!repost;link.required=repost;
  }
  function Community_GetOrigin(){
    var type=$('communityOrigin')?.value==='repost'?'repost':'original';
    return type==='repost'?{origin_type:type,source_url:$('communitySourceUrl').value.trim()}:{origin_type:type};
  }
  if($('communityOrigin'))$('communityOrigin').addEventListener('change',function(){Community_SetOrigin();});
  function Community_DraftPayload(){
    if(!draft)return null;
    var documentValue=null;try{documentValue=Community_ReadDocument();}catch(error){documentValue=null;}
    return {title:$('communityTitle')?$('communityTitle').value:'',category:$('communityCategory')?$('communityCategory').value:'',summary:$('communitySummary')?$('communitySummary').value:'',tags:$('communityTags')?$('communityTags').value:'',...Community_GetOrigin(),contains_ai_generated_content:$('communityContainsAi').checked,document:documentValue,assets:selection.map(function(a){return {asset_id:a.asset_id,caption:a.caption||''};})};
  }
  function Community_DraftSave(){if(!window.DraftStore||!draftScope||!Community_IsDirty())return;window.DraftStore.save(draftScope,Community_DraftPayload());}
  function Community_DraftTick(){if(draftSaveSoon)draftSaveSoon();Community_AutoSaveSoon();}
  /* 自动保存：停止输入 10 秒后写入服务器（仍会生成草稿版本），不用手动点「保存草稿」。 */
  var autoSaveTimer=null,lastAutoSave=0;
  function Community_AutoSave(){
    if(!draft||busy)return;
    if(location.search.indexOf('revision=')<0&&!draft.source&&!savedRevisionId){} /* 新建也保存 */
    if(!Community_IsDirty())return;
    var now=Date.now();if(now-lastAutoSave<12000)return;lastAutoSave=now;
    operation(function(token){return saveEditor(token,false);},null);
  }
  function Community_AutoSaveSoon(){if(autoSaveTimer)clearTimeout(autoSaveTimer);autoSaveTimer=setTimeout(function(){autoSaveTimer=null;Community_AutoSave();},10000);}
  function Community_DraftRestore(){
    if(!window.DraftStore||!draft||!draftScope)return;
    var record=window.DraftStore.load(draftScope);if(!record||!record.payload)return;
    var payload=record.payload;
    if($('communityTitle'))$('communityTitle').value=payload.title||'';
    if($('communityCategory')&&payload.category)$('communityCategory').value=payload.category;
    if($('communitySummary'))$('communitySummary').value=payload.summary||'';
    if($('communityTags'))$('communityTags').value=payload.tags||'';
    if(payload.origin_type)Community_SetOrigin(payload);
    if(typeof payload.contains_ai_generated_content==='boolean')$('communityContainsAi').checked=payload.contains_ai_generated_content;
    if(payload.document&&editor){try{editor.setBody({document:payload.document,asset_ids:(payload.assets||[]).map(function(asset){return asset.asset_id;})});}catch(error){}}
    if(payload.assets&&payload.assets.length){selection=payload.assets.map(function(a){return {asset_id:a.asset_id,caption:a.caption||''};});choices();Community_RenderCover();}
    message('已恢复 '+window.DraftStore.describe(record)+' 未保存的内容。');
  }
  function Community_DraftSaved(){
    if(!window.DraftStore||!draft)return;
    if(draftScope)window.DraftStore.clear(draftScope);
    draftScope=window.DraftStore.scope('community',(auth.user()?auth.user().id:'anon'),(draft.item&&draft.item.content_type)||contentType,(draft.item&&draft.item.id)||draft.slug||'');
  }
  function Community_DraftClear(){if(window.DraftStore&&draftScope)window.DraftStore.clear(draftScope);draftScope='';}
  window.addEventListener('pagehide',Community_DraftSave);
  window.addEventListener('beforeunload',Community_DraftSave);
  ['communityTitle','communityCategory','communitySummary','communityTags','communityText'].forEach(function(id){var el=$(id);if(el&&!el.dataset.draftBound){el.dataset.draftBound='1';el.addEventListener('input',Community_DraftTick);}});
  function Community_ReadDocument() { return $('communitySourceWrap')&&!$('communitySourceWrap').hidden?editor.parseSource($('communitySource').value,selection.map(function(p){return p.asset_id;}),100000):editor.getDocument(); }
  function Community_Snapshot(contentOnly) {
    if(!draft)return '';
    var documentValue;try{documentValue=editor?Community_ReadDocument():$('communityText').value;}catch(error){documentValue={invalid:$('communitySourceWrap')&&!$('communitySourceWrap').hidden?$('communitySource').value:$('communityRichEditor').innerHTML};}
    return JSON.stringify({featured:contentOnly?undefined:($('communityFeaturedSetting')&&!$('communityFeaturedSetting').hidden?$('communityFeatured').checked:undefined),title:$('communityTitle').value,document:documentValue,category:$('communityCategory').value,summary:$('communitySummary').value,tags:$('communityTags').value,...Community_GetOrigin(),containsAi:$('communityContainsAi').checked,cover:$('communityCover')?$('communityCover').value:'',assets:Array.from($('communityAssetChoices').querySelectorAll('[data-asset-choice]:checked')).map(function(el){var caption=Array.from($('communityAssetChoices').querySelectorAll('[data-asset-caption]')).find(function(c){return c.dataset.assetCaption===el.value;});return {id:el.value,caption:caption?caption.value:''};})});
  }
  function Community_IsDirty() { return !!draft && Community_Snapshot()!==baseline; }
  function Community_UpdateDirty() { $('communityEditor').dataset.dirty=String(Community_IsDirty()); Community_DraftTick(); }
  function Community_DiscardEditor() { Community_DraftClear();
    editSession++;coverSerial++;featureSerial++;draft=null;preview=null;selection=[];baseline='';bodyBaseline='';savedRevisionId=null;viewMode='list';pickerGeneration++;
    if(editor)editor.clear();Community_ResetViews();if($('communityCoverPreview'))$('communityCoverPreview').replaceChildren();if($('communityPreviewCover'))$('communityPreviewCover').replaceChildren();
    ['communityTitle','communityText','communityCategory','communitySummary','communityTags','communityCover'].forEach(function(id){if($(id))$(id).value='';});
    $('communityContainsAi').checked=false;Community_SetOrigin({});
    ['communityAssetChoices','communityPreviewBody','communityPreviewAssets','communityPreviewActions','communityPreviewAuthor'].forEach(function(id){$(id).replaceChildren();});
    timers.forEach(clearTimeout);timers=[];
    if($('communityResourcePicker')&&$('communityResourcePicker').open)$('communityResourcePicker').close();
    $('communityEditor').hidden=true;$('communityPreview').hidden=true;$('communityItems').hidden=false;Community_UpdateDirty();
  }
  function Community_ConfirmLeave(internal) {
    if(!internal&&busy&&draft){message('正在保存或提交，请等待操作结束。',true);return false;}
    if(!Community_IsDirty())return true;
    if(!window.confirm('有未保存的修改，确定离开并丢弃这些修改？'))return false;
    Community_DiscardEditor();return true;
  }
  function node(tag,text,cls){var n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;}
  function message(text,error,id){var el=$(id||'communityStatus');el.textContent=text;el.className='status-line '+(error?'err':'ok');}
  function active(token){return token===generation&&!!auth.user();}
  function button(parent,label,fn){var b=node('button',label,'btn');b.type='button';b.addEventListener('click',function(){operation(fn,b);});parent.appendChild(b);return b;}
  async function operation(fn,control){
    if(busy)return;busy=true;var token=generation;if(control){control.disabled=true;control.dataset.communityOperation=String(token);}
    try{auth.requireUser();await fn(token);}catch(e){if(active(token))message(e.message,true);}finally{if(token===generation){busy=false;if(control){control.disabled=false;delete control.dataset.communityOperation;}}}
  }
  function clear(){
    baseline='';bodyBaseline='';coverSerial++;featureSerial++;editSession++;savedRevisionId=null;
    draftScope='';$('communityContainsAi').checked=false;Community_SetOrigin({});
    generation++;pickerGeneration++;legacyMappings=[];draft=null;preview=null;assets=[];selection=[];itemRows=[];viewMode='list';policyTarget=null;busy=false;
    document.querySelectorAll('[data-community-operation]').forEach(function(control){control.disabled=false;delete control.dataset.communityOperation;});
    if(editor)editor.clear();Community_ResetViews();if($('communityResourcePicker')&&$('communityResourcePicker').open)$('communityResourcePicker').close();
    timers.forEach(clearTimeout);timers=[];
    ['communityItems','communityAssets','communityAssetChoices','communityAssetViewer','communityPreviewBody','communityPreviewAssets','communityPreviewActions','communityPreviewAuthor','communityReviewQueue','communityPolicyRows'].forEach(function(id){$(id).replaceChildren();});
    ['communityTitle','communityText','communityCategory','communitySummary','communityTags','communityRejectReason','communityPolicyUser','communityPolicyThreshold','communityUploadFile'].forEach(function(id){$(id).value='';});
    ['communityStatus','communityAssetStatus','communityPreviewTitle','communityPreviewState','communityPreviewReason','communityPolicyIdentity'].forEach(function(id){$(id).textContent='';});
    if($('communityCover'))$('communityCover').replaceChildren();
    ['communityCoverPreview','communityPreviewCover'].forEach(function(id){if($(id))$(id).replaceChildren();});if($('communityFeaturedSetting'))$('communityFeaturedSetting').hidden=true;
    if($('resourcePickerList'))$('resourcePickerList').replaceChildren();
    $('communityEditor').hidden=true;$('communityPreview').hidden=true;$('communityReviewControls').hidden=true;Community_UpdateDirty();
  }
  function revisionItem(row){return row.content_items;}
  function editorHref(row,type){
    var id=row&&row.id;
    type=type||(row&&row.content_items&&row.content_items.content_type)||'article';
    var url;
    if(type==='moment')url=new URL('moments.html',document.baseURI);
    else if(type==='album')url=new URL('gallery.html',document.baseURI);
    else url=new URL('account.html',document.baseURI);
    if(id){url.searchParams.set('revision',id);url.searchParams.set('edit',id);}
    return url.href;
  }
  function editorLink(parent,label,row,type){
    var link=node('a',label,'btn');link.href=editorHref(row,type);link.target='_blank';link.rel='noopener noreferrer';parent.appendChild(link);return link;
  }
  async function Community_RefreshItems(token){
    var rows=await data.listItems();
    if(active(token))renderItems(rows);
  }
  async function Community_DeleteDraft(item,revision,token){
    var prompt=item.published_revision_id?'删除当前修改草稿？':'删除这份草稿？';
    if(!window.confirm(prompt))return;
    await data.deleteDraft(item.id,revision&&revision.id);
    if(!active(token))return;
    if(window.DraftStore)window.DraftStore.clear(window.DraftStore.scope('community',item.author_id,item.content_type,item.id));
    if(draft&&draft.item.id===item.id)Community_DiscardEditor();
    try{await Community_RefreshItems(token);if(active(token))message('草稿已删除。');}
    catch(error){if(active(token))message('草稿已删除，列表暂未更新，请刷新。',true);}
  }
  async function Community_RequestDeletion(item,token){
    var reason=window.prompt('提交'+names[item.content_type]+'删除申请。审核通过后内容将下架，可填写最多 250 字的理由。','');
    if(reason===null)return;
    reason=reason.trim();
    if(Array.from(reason).length>250)throw Error('删除原因最多 250 字。');
    await data.requestDeletion(item.id,reason);
    if(!active(token))return;
    item.content_deletion_requests=[{status:'pending'}];
    renderItems(itemRows);
    message('删除申请已提交，等待管理员审核。');
    document.dispatchEvent(new Event('blog-review-change'));
  }
  function renderItems(items){
    itemRows=items;
    var user=auth.user();
    items=items.filter(function(item){return user&&!item.deleted_at&&item.author_id===user.id;});
    if(window.AccountRoute)items=items.filter(function(item){return item.content_type===contentType;});
    $('communityItems').replaceChildren();
    items.forEach(function(item){
      var latest=(item.content_revisions||[])[0],card=window.ContentCards.card(item,latest);
      var pending=(item.pending_revisions||[])[0]||(latest&&latest.status==='pending'?latest:null);
      var deletion=(item.content_deletion_requests||[])[0];
      if(latest&&latest.status==='pending')button(card.actions,'查看待审核版本',function(token){return openRevision(latest.id,token);});
      else if(latest)editorLink(card.actions,'继续编辑',latest,item.content_type);
      else button(card.actions,'继续创建草稿',function(){openEditor(item,null);});
      if(item.published_revision_id)button(card.actions,'查看当前发布版本',function(token){return openRevision(item.published_revision_id,token);});
      if(!pending&&(!latest||latest.status==='draft'||(!item.published_revision_id&&latest.status==='rejected'))){
        button(card.actions,'删除草稿',function(token){return Community_DeleteDraft(item,latest,token);}).classList.add('danger');
      }
      if(deletion&&deletion.status==='pending'){
        card.actions.before(node('p','删除申请待审核','content-card-note'));
      }else if(item.published_revision_id&&['article','album'].includes(item.content_type)){
        if(deletion&&deletion.status==='rejected')card.actions.before(node('p','删除申请未通过 · '+deletion.decision_reason,'content-card-note'));
        if(!pending)button(card.actions,'申请删除',function(token){return Community_RequestDeletion(item,token);}).classList.add('danger');
      }
      $('communityItems').appendChild(card.element);
    });
    if(auth.isAdmin()&&window.BLOG_POSTS){
      var source=contentType==='article'?window.BLOG_POSTS:contentType==='moment'?(window.BLOG_MOMENTS||[]):(window.SITE_ALBUMS||[]);
      source.filter(function(p){return p.visibility!=='private';}).forEach(function(p){var target=contentType==='article'?p.slug:p.id,map=legacyMappings.find(function(m){return m.target_type===(contentType==='article'?'post':contentType)&&m.target_id===target;});
        if(map&&((map.content_items&&map.content_items.deleted_at)||items.some(function(i){return i.id===map.item_id;})))return;
        if(((window.COMMUNITY_PUBLIC||{}).deleted||[]).some(function(d){return d.type===contentType&&d.legacy_id===target;}))return;
        var row=node('article',undefined,'community-row content-card glass-card');row.appendChild(node('h3',p.title||'历史动态'));row.appendChild(node('p',map?'已安全迁移 · 原 URL 与互动保留':'历史 Git 内容 · 等待站长审查迁移清单后导入'));
        var a=node('a','查看公开内容','btn');a.href=contentType==='article'?'posts/'+p.slug+'.html':contentType==='moment'?'moments.html#moment-'+p.id:'gallery.html?album='+p.id;row.appendChild(a);
        if(map)button(row,'查看迁移版本',async function(t){var item=await data.legacyRevision(map.item_id);if(active(t))await openRevision(item.published_revision_id,t);});
        $('communityItems').appendChild(row);
      });
    }
    if(!$('communityItems').children.length)$('communityItems').appendChild(node('p','还没有投稿。'));
  }
  function choices(){
    var visible=assets.slice();selection.forEach(function(p){if(!visible.some(function(a){return a.id.toLowerCase()===p.asset_id.toLowerCase();}))visible.push({id:p.asset_id.toLowerCase(),original_name:'已选附件（正在读取名称）',mime_type:draft&&draft.item.content_type==='album'||draft&&draft.source&&draft.source.body.cover_asset_id===p.asset_id?'image/png':'application/octet-stream'});});
    var selected=new Map(selection.map(function(photo){return [photo.asset_id.toLowerCase(),photo.caption||''];}));
    visible.sort(function(a,b){var ai=selection.findIndex(function(p){return p.asset_id.toLowerCase()===a.id.toLowerCase();}),bi=selection.findIndex(function(p){return p.asset_id.toLowerCase()===b.id.toLowerCase();});return (ai<0?10000:ai)-(bi<0?10000:bi);});
    $('communityAssetChoices').replaceChildren();
    visible.forEach(function(asset){
      if(draft&&draft.item.content_type==='album'&&!/^image\/(jpeg|png|webp)$/.test(asset.mime_type))return;
      var label=node('label',undefined,'community-asset-choice'), check=node('input');check.type='checkbox';check.value=asset.id;check.checked=selected.has(asset.id);check.dataset.assetChoice='';
      label.appendChild(check);label.appendChild(node('span',asset.original_name));
      if(draft&&draft.item.content_type==='album'){var caption=node('input');caption.type='text';caption.maxLength=200;caption.value=selected.get(asset.id)||'';caption.dataset.assetCaption=asset.id;caption.setAttribute('aria-label',asset.original_name+' 图片说明');label.appendChild(caption);}
      if(selected.has(asset.id)){['前移','后移'].forEach(function(text,index){button(label,text,function(){captureChoices();var at=selection.findIndex(function(p){return p.asset_id===asset.id;}),to=at+(index?1:-1);if(to>=0&&to<selection.length){var part=selection.splice(at,1)[0];selection.splice(to,0,part);choices();Community_UpdateDirty();}});});}
      $('communityAssetChoices').appendChild(label);
    });
    if(!visible.length)$('communityAssetChoices').appendChild(node('p','请先在“我的资源”上传文件。'));
    if($('communityCover')){var cover=$('communityCover').value;$('communityCover').replaceChildren(new Option('自动选择首张图片 / 保留旧封面',''));visible.filter(function(a){return (selected.has(a.id)||a.id===cover)&&/^image\/(jpeg|png|webp)$/.test(a.mime_type);}).forEach(function(a){$('communityCover').appendChild(new Option(a.original_name,a.id));});if(cover&&!Array.from($('communityCover').options).some(function(o){return o.value===cover;}))$('communityCover').appendChild(new Option('已保存的封面图片',cover));$('communityCover').value=cover;}
  }
  function captureChoices(){
    selection=Array.from($('communityAssetChoices').querySelectorAll('[data-asset-choice]:checked')).map(function(el){
      var caption=Array.from($('communityAssetChoices').querySelectorAll('[data-asset-caption]')).find(function(c){return c.dataset.assetCaption===el.value;});
      return {asset_id:el.value,caption:caption?caption.value:''};
    });
  }
  function openEditor(item,row){
    if(item.content_type!=='article'){location.assign((item.content_type==='moment'?'moments.html':'gallery.html')+(row?'?revision='+encodeURIComponent(row.id):''));return;}
    if(item.author_id&&item.author_id!==auth.requireUser().id)throw Error('只能编辑自己的内容。');
    /* 专注页的自动打开和账号刷新可能同时到达；同一版本已打开时不要重置输入。 */
    if(draft&&row&&draft.source&&draft.source.id===row.id&&!$('communityEditor').hidden)return;
    if(Community_IsDirty()&&!Community_ConfirmLeave(true))return;
    editSession++;featureSerial++;featureReady=true;savedRevisionId=row?row.id:null;$('communitySave').disabled=$('communitySubmit').disabled=false;$('communityFeatured').disabled=false;
    viewMode='edit';draft={item:item,source:row,slug:item.slug||'c-'+crypto.randomUUID()};preview=null;$('communityPreview').hidden=true;$('communityReviewControls').hidden=true;
    $('communityEditor').hidden=false;var body=row?row.body:{};
    $('communityItems').hidden=true;
    if(window.AccountRoute)window.AccountRoute.navigate(item.content_type==='moment'?'moments':item.content_type==='album'?'albums':'articles',true);
    $('communityEditorHeading').textContent='编辑'+names[item.content_type]+'草稿';
    $('communityEditorState').textContent=row?'保存会建立新的不可变草稿版本。':'新内容 · 保存后可继续编辑或提交。';
    $('communityTitle').value=row?row.title:'';$('communityText').value=body.text||body.description||'';
    $('communityText').maxLength=item.content_type==='article'?100000:2000;
    $('communityTextLabel').textContent=item.content_type==='album'?'图册描述':'正文';
    Community_ResetViews();if(editor)editor.setBody(body);
    if($('communityCategory')){var categories=window.BLOG_CATEGORY_GROUPS.flatMap(function(g){return g.cats.map(function(c){return c.name;});}).filter(function(c){return c!=='社区公务'||auth.isAdmin();});$('communityCategory').replaceChildren();categories.forEach(function(c){$('communityCategory').appendChild(new Option(c,c));});$('communityCategory').value=categories.includes(body.category)?body.category:'杂谈';$('communityCategoryNotice').textContent=body.category&&!categories.includes(body.category)?'旧分类「'+body.category+'」仍保留在历史版本；新版本请选择九类之一。':'';}
    $('communitySummary').value=body.summary||'';$('communityTags').value=(body.tags||[]).join(', ');
    Community_SetOrigin(body);
    $('communityContainsAi').checked=body.contains_ai_generated_content===true;
    $('communityArticleFields').hidden=item.content_type!=='article';
    $('communityAssetLegend').textContent=item.content_type==='album'?'选择图片并填写说明':'选择我的资源';
    var bodyImages=body.document?(body.document.blocks||[]).filter(function(b){return b.type==='asset';}).map(function(b){return b.asset_id;}):body.asset_ids||[];
    selection=(body.asset_ids||[]).filter(function(id){return id!==body.cover_asset_id||bodyImages.includes(id);}).map(function(id){return{asset_id:id};});
    if($('communityCover')){$('communityCover').replaceChildren(new Option('自动选择首张图片 / 保留旧封面',''));if(body.cover_asset_id)$('communityCover').appendChild(new Option('已保存的封面图片',body.cover_asset_id));$('communityCover').value=body.cover_asset_id||'';}
    if($('communityFeaturedSetting')){$('communityFeaturedSetting').hidden=!auth.isAdmin();$('communityFeatured').checked=!!item.featured;
      if(auth.isAdmin()&&row&&row.status==='draft'&&data.featuredPreference){featureReady=false;var featureToken=++featureSerial,featureSession=editSession,featureGeneration=generation;$('communityFeatured').disabled=true;$('communitySave').disabled=$('communitySubmit').disabled=true;data.featuredPreference(row.id).then(function(p){if(featureToken!==featureSerial||featureSession!==editSession||!active(featureGeneration))return;featureReady=true;var savedState=JSON.parse(baseline);$('communityFeatured').checked=p?p.featured:!!item.featured;savedState.featured=$('communityFeatured').checked;baseline=JSON.stringify(savedState);}).catch(function(error){if(featureToken===featureSerial&&featureSession===editSession&&active(featureGeneration))message('精选草稿设置读取失败，请重新打开后保存：'+error.message,true);}).finally(function(){if(featureToken===featureSerial&&featureSession===editSession&&active(featureGeneration)){$('communityFeatured').disabled=false;$('communitySave').disabled=$('communitySubmit').disabled=!featureReady;Community_UpdateDirty();}});}
    }
    if(data.assetInfo){var currentSession=editSession,currentToken=generation;Promise.all((body.asset_ids||[]).map(function(id){return{asset_id:id};}).filter(function(p){return !assets.some(function(a){return a.id===p.asset_id;});}).map(function(p){return data.assetInfo(p.asset_id);})).then(function(rows){if(currentSession!==editSession||!active(currentToken))return;rows.filter(Boolean).forEach(function(a){if(!assets.some(function(v){return v.id===a.id;}))assets.push(a);});captureChoices();choices();}).catch(function(error){if(currentSession===editSession&&active(currentToken))message('附件名称读取失败：'+error.message,true);});}
    draftScope=window.DraftStore?window.DraftStore.scope('community',(auth.user()?auth.user().id:'anon'),item.content_type,item.id||('new-'+item.content_type)):'';choices();Community_RenderCover();baseline=Community_Snapshot();bodyBaseline=Community_Snapshot(true);Community_UpdateDirty();Community_DraftRestore();Community_UpdateDirty();Community_RememberTarget(item.content_type,item.id||null,(row&&row.id)||null);$('communityTitle').focus();
  }
  function editorBody(){
    var type=draft.item.content_type, selected=Array.from($('communityAssetChoices').querySelectorAll('[data-asset-choice]:checked')).map(function(el){return el.value;});
    var body=type==='album'?{description:$('communityText').value,photos:selected.map(function(id){
      var caption=Array.from($('communityAssetChoices').querySelectorAll('[data-asset-caption]')).find(function(el){return el.dataset.assetCaption===id;});
      return{asset_id:id,caption:caption?caption.value:''};
    })}:{text:$('communityText').value,asset_ids:selected};
    if(type==='article'){if($('communityCategory'))body.category=$('communityCategory').value.trim()||'杂谈';body.summary=$('communitySummary').value;body.tags=$('communityTags').value.split(',').map(function(t){return t.trim();}).filter(Boolean);}
    if(type==='article')Object.assign(body,Community_GetOrigin());
    if(type==='article'&&$('communityContainsAi').checked)body.contains_ai_generated_content=true;
    if(editor){body.document=Community_ReadDocument();if(type==='album')body.description=schema.documentText(body.document);else body.text=schema.documentText(body.document);}
    if(type==='article'&&$('communityCover')&&$('communityCover').value){body.cover_asset_id=$('communityCover').value;if(!body.asset_ids.includes(body.cover_asset_id))body.asset_ids.push(body.cover_asset_id);}
    schema.validate(type,$('communityTitle').value,body);return body;
  }
  async function Community_SubmitArticle(id,type){return type!=='moment'&&type!=='album'&&auth.isAdmin()&&data.submitFeaturedArticle?data.submitFeaturedArticle(id):data.submit(id);}
  async function saveEditor(token,submit){
    if(!draft)throw Error('请先打开草稿。');if(auth.isAdmin()&&!featureReady)throw Error('精选设置尚未读取，请重新打开草稿。');var session=editSession;
    if(savedRevisionId&&(!draft.source||draft.source.id!==savedRevisionId)){var previous=await data.getRevision(savedRevisionId);if(!active(token)||session!==editSession)return;draft.item=revisionItem(previous);draft.source=previous;}
    var item=draft.item,title=$('communityTitle').value,body=editorBody(),snapshot=Community_Snapshot(),contentSnapshot=Community_Snapshot(true),featured=auth.isAdmin()&&$('communityFeatured').checked;
    var rid=contentSnapshot===bodyBaseline&&draft.source&&draft.source.status==='draft'?draft.source.id:item.id?await data.save(item,title,body,draft.source&&draft.source.id):await data.create(item.content_type,draft.slug,title,body);
    if(!active(token)||session!==editSession)return;
    if(!schema.uuid(rid))throw Error('后端未返回有效草稿版本，保存未确认。');
    savedRevisionId=rid;bodyBaseline=contentSnapshot;if(!auth.isAdmin()){baseline=snapshot;Community_UpdateDirty();}
    var saved;try{saved=await data.getRevision(rid);}catch(error){if(active(token)&&session===editSession)message('草稿已保存；暂无法读取保存版本：'+error.message,true);return;}
    if(!active(token)||session!==editSession)return;
    draft.item=revisionItem(saved);draft.source=saved;setRevisionUrl(rid);
    var alreadySubmitted=['pending','approved'].includes(saved.status);
    if(alreadySubmitted&&(!submit||snapshot!==baseline)){
      $('communityEditorState').textContent=(saved.status==='approved'?'文章已批准，等待静态同步。':'文章已提交，等待审核。')+(snapshot!==baseline?'当前修改尚未保存，再次保存会建立新草稿版本。':'');
      message($('communityEditorState').textContent);Community_UpdateDirty();await refreshLists(token);return;
    }
    if(auth.isAdmin()&&data.saveFeaturedPreference&&!alreadySubmitted){
      try{await data.saveFeaturedPreference(rid,featured);}catch(error){if(active(token)&&session===editSession){$('communityEditorState').textContent='正文草稿已保存；精选选择未确认，尚未提交，可重试保存。';message('草稿已保存；精选设置保存失败：'+error.message,true);Community_UpdateDirty();}return;}
      if(!active(token)||session!==editSession)return;
    }
    baseline=snapshot;Community_UpdateDirty();Community_DraftSaved();$('communityEditorState').textContent='正文已保存为草稿，尚未提交审核。';message(auth.isAdmin()?'草稿已保存；精选选择将在提交批准后生效。':'草稿已保存。');
    if(submit){
      try{if(!alreadySubmitted||auth.isAdmin())await Community_SubmitArticle(rid);}catch(error){
        if(!active(token)||session!==editSession)return;
        // A lost HTTP response can follow a committed submission. Read authority
        // before inviting a retry; never create another revision for that retry.
        try{var confirmed=await data.getRevision(rid);if(!active(token)||session!==editSession)return;if(!['pending','approved'].includes(confirmed.status))throw error;if(auth.isAdmin()&&data.featuredPreference){var preference=await data.featuredPreference(rid);if(!active(token)||session!==editSession)return;if(!preference||!preference.applied_at)throw Error('文章已批准；精选状态尚未确认，请在精选管理中核对。');}}
        catch(readError){if(active(token)&&session===editSession){if(confirmed&&confirmed.status==='approved'){$('communityEditorState').textContent='文章已批准；精选状态尚未确认，等待核对后静态同步。';message('文章已批准；精选确认未完成：'+readError.message,true);}else{$('communityEditorState').textContent='正文已保存为草稿；审核提交失败，可重试提交。';message('草稿已保存；提交审核失败：'+error.message,true);}}return;}
      }
      if(!active(token)||session!==editSession)return;
      if(Community_IsDirty())message('原正文已保存并提交；后续修改尚未保存。');
      else {await openRevision(rid,token,true);if(!active(token)||session!==editSession)return;message(auth.isAdmin()?'提交成功：文章已批准，精选状态已设置，等待静态同步与 Pages 部署。':'提交成功，请查看版本状态。');}
    }
    if(active(token)&&session===editSession)await refreshLists(token);
  }
  function Community_RememberTarget(type,id,revisionId){
    try{sessionStorage.setItem('blog-editor-target',JSON.stringify({type:type||'article',itemId:id||null,revisionId:revisionId||null,at:Date.now()}));}catch(error){}
  }
  function setRevisionUrl(id,type){Community_RememberTarget(type,draft&&draft.item&&draft.item.id,id);var url=new URL(location.href);url.searchParams.set('revision',id);url.searchParams.delete('editor');url.searchParams.delete('edit');type=type||(draft&&draft.item.content_type);url.hash=window.AccountRoute?type==='moment'?'moments':type==='album'?'albums':'articles':'content';history.replaceState(history.state,'',url.pathname+url.search+url.hash);if(window.AccountRoute)window.AccountRoute.refresh();}
  async function showAsset(id,container,token,caption){
    var result=await data.signedAsset(id);if(!active(token))return;
    var block=node('div',undefined,'community-asset-preview');
    if(/^image\/(jpeg|png|webp)$/.test(result.asset.mime_type)){var img=node('img');img.src=result.url;img.alt=caption||result.asset.original_name;block.appendChild(img);}
    var link=node('a','查看 '+result.asset.original_name);link.href=result.url;link.target='_blank';link.rel='noopener noreferrer nofollow';block.appendChild(link);
    if(caption)block.appendChild(node('p',caption));container.appendChild(block);
    timers.push(setTimeout(function(){block.replaceChildren(node('p','私有资源链接已过期，请重新预览。'));},Math.max(0,result.expiresAt-Date.now())));
  }
  async function previewRow(row,token){
    var item=revisionItem(row);
    /* 专注编辑页永远不进预览面板：直接打开编辑器。 */
    try{
      if(new URLSearchParams(location.search).get('editor')&&row&&row.id&&item.content_type==='article'&&item.author_id===auth.user().id){openEditor(item,row);return;}
    }catch(error){/* 回落到常规预览 */}viewMode=row.id?'preview':'edit-preview';preview=row;$('communityPreview').hidden=false;$('communityReviewControls').hidden=true;$('communityItems').hidden=true;
    $('communityPreviewTitle').textContent=row.title;$('communityPreviewState').textContent=states[row.status]||'文本预览';
    $('communityPreviewReason').textContent=row.rejection_reason?'驳回原因：'+row.rejection_reason:'';
    $('communityPreviewBody').replaceChildren();$('communityPreviewAssets').replaceChildren();$('communityPreviewActions').replaceChildren();$('communityPreviewAuthor').replaceChildren();$('communityRejectReason').value='';
    if(window.PublicCards&&window.BlogData&&item.author_id){
      try{var author=await window.BlogData.getProfile(item.author_id);if(!active(token))return;$('communityPreviewAuthor').replaceChildren(author?window.PublicCards.author(author):document.createTextNode('已注销用户'));}
      catch(e){if(!active(token))return;$('communityPreviewAuthor').textContent='作者资料暂不可用。';}
    }
    var body=row.body;if($('communityPreviewCover')){$('communityPreviewCover').replaceChildren();var cover=row.body.cover_asset_id;if(cover){var coverBlock=node('div');$('communityPreviewCover').appendChild(coverBlock);window.ResourceManager.previewInline(coverBlock,{id:cover,original_name:'文章封面',mime_type:'image/png'},function(){return active(token)&&preview===row;},function(t){timers.push(t);});}}
    // Schema validation and text nodes, never user HTML or body-controlled URLs.
    schema.validate(item.content_type,row.title,body);
    if(body.summary)$('communityPreviewBody').appendChild(node('p',body.summary));
    if(body.document)$('communityPreviewBody').innerHTML=schema.renderDocument(body.document,(body.asset_ids||[]).concat((body.photos||[]).map(function(p){return p.asset_id;})),item.content_type==='article'?100000:2000);
    else $('communityPreviewBody').appendChild(node('p',body.text||body.description||''));
    if(window.renderMathInElement)window.renderMathInElement($('communityPreviewBody'),{delimiters:[{left:'$$',right:'$$',display:true},{left:'$',right:'$',display:false}],trust:false,throwOnError:false});
    if(body.tags)$('communityPreviewBody').appendChild(node('p','标签：'+body.tags.join('、')));
    if(body.origin_type){
      var note=node('p',body.origin_type==='original'?'原创':'转载 · ','content-card-note');
      if(body.origin_type==='repost'){
        var source=node('a','查看原文 ↗');source.href=body.source_url;source.target='_blank';source.rel='noopener noreferrer nofollow';note.appendChild(source);
      }
      $('communityPreviewBody').prepend(note);
    }
    if(body.contains_ai_generated_content===true)$('communityPreviewBody').appendChild(node('p','包含AI生成内容','content-card-note'));
    if(row.id&&item.author_id===auth.user().id){
      if(row.status==='draft'){editorLink($('communityPreviewActions'),'继续编辑',row,item.content_type);button($('communityPreviewActions'),'提交此草稿',async function(t){await Community_SubmitArticle(row.id,item.content_type);if(active(t)){if(!new URLSearchParams(location.search).get('editor'))await openRevision(row.id,t);await refreshLists(t);}});}
      if((row.status==='rejected'||row.status==='approved')&&!((row.content_revision_trash||[]).concat(item.content_revision_trash||[]).some(function(t){return !t.restored_at;})))button($('communityPreviewActions'),row.status==='rejected'?'重新编辑':'修改并建立草稿',async function(t){
        if(active(t)){openEditor(item,row);message('编辑原版本；保存时建立新草稿，原公开版本保持可见。');}});
    }
    if(row.id&&row.status==='pending'&&auth.isAdmin())$('communityReviewControls').hidden=false;
    var list=item.content_type==='album'?body.photos:(body.asset_ids||[]).map(function(id){return{asset_id:id};});
    if(item.content_type==='article'&&body.document)list=list.filter(function(p){return p.asset_id!==body.cover_asset_id||body.document.blocks.some(function(b){return b.type==='asset'&&b.asset_id===p.asset_id;});});
    var target=$('communityPreviewAssets');
    for(var photo of list){try{await showAsset(photo.asset_id,target,token,photo.caption);}catch(e){if(active(token))target.appendChild(node('p','资源不可预览：'+e.message));}}
  }
  async function openRevision(id,token,internal,forceEdit){if(!internal&&!Community_ConfirmLeave(true))return;var session=editSession,row=await data.getRevision(id);if(!active(token)||session!==editSession)return;if(!auth.isAdmin()&&revisionItem(row).author_id!==auth.user().id)throw Error('此版本不存在或你没有访问权限。');
    /* 刷新或切回标签页时，自己的草稿文章直接回到编辑器，而不是停在预览面板。 */
    if(forceEdit&&revisionItem(row).content_type==='article'&&revisionItem(row).author_id===auth.user().id){openEditor(revisionItem(row),row);return;}
    draft=null;baseline='';Community_UpdateDirty();$('communityEditor').hidden=true;if(window.AccountRoute)window.AccountRoute.navigate(revisionItem(row).content_type==='moment'?'moments':revisionItem(row).content_type==='album'?'albums':'articles');setRevisionUrl(id,revisionItem(row).content_type);await previewRow(row,token);if(active(token)&&$('communityPreview').scrollIntoView)$('communityPreview').scrollIntoView({block:'start'});}
  async function refreshLists(token){
    if(auth.isAdmin()&&data.legacyMappings){var mappings=await data.legacyMappings();if(!active(token))return;legacyMappings=mappings;}
    await Community_RefreshItems(token);if(!active(token))return;
    assets=await data.listAssets();if(!active(token))return;$('communityAssets').replaceChildren();
    assets.forEach(function(asset){var row=node('div',undefined,'community-row');row.appendChild(node('p',asset.original_name+' · '+Math.ceil(asset.size_bytes/1024)+' KiB'));button(row,'查看私有资源',async function(t){$('communityAssetViewer').replaceChildren();await showAsset(asset.id,$('communityAssetViewer'),t);});$('communityAssets').appendChild(row);});
    if(!assets.length)$('communityAssets').appendChild(node('p','暂无私有资源。'));
    if(auth.isAdmin()){var queue=await data.listReviews();if(!active(token)||!auth.isAdmin())return;$('communityReviewQueue').replaceChildren();queue.forEach(function(row){var entry=node('div',undefined,'community-row');entry.appendChild(node('p',row.title+' · '+names[revisionItem(row).content_type]+' · 作者 '+revisionItem(row).author_id));button(entry,'预览与审核',function(t){return openRevision(row.id,t);});$('communityReviewQueue').appendChild(entry);});if(!queue.length)$('communityReviewQueue').appendChild(node('p','暂无待审内容。'));}
  }
  async function refresh(){var token=++generation;try{auth.requireUser();await refreshLists(token);if(!active(token))return;var params=new URLSearchParams(location.search),id=params.get('revision')||(schema.uuid(params.get('edit'))?params.get('edit'):null),editMode=params.has('edit');if(id&&!draft&&(!window.AccountRoute||!location.hash||['#content','#articles','#moments','#albums'].includes(location.hash)))await openRevision(id,token,true,editMode);}catch(e){if(active(token))message(e.message,true);}}
  async function decision(token,choice){auth.requireAdmin();if(!preview||preview.status!=='pending')throw Error('请先选择待审版本。');var reason=choice!=='approved'?$('communityRejectReason').value.trim():null;if(choice!=='approved'&&!reason)throw Error('退回或拒绝必须填写原因。');var id=preview.id;await data.review(id,choice,reason);if(active(token)){await openRevision(id,token);await refreshLists(token);message('审核决策已保存。');}}
  async function loadPolicy(token){auth.requireAdmin();var target=await data.policyUser($('communityPolicyUser').value.trim());var rows=await data.policyStatus(target.id);if(!active(token)||!auth.isAdmin())return;policyTarget=target;$('communityPolicyIdentity').textContent=target.username+' · '+target.id;$('communityPolicyRows').textContent=rows.map(function(r){return names[r.content_type]+'：每 '+r.review_every+' 次审核一次，首次发表总数 '+r.first_publish_count+'，距下次人工审核 '+r.until_review+' 次'+(r.review_due?'；审核关口阻塞 '+(r.gate_item_id||'等待下一次人工审批'):'');}).join('\n');}
  function openNewDraft(type,control){operation(function(){openEditor({content_type:type,author_id:auth.requireUser().id},null);},control);}
  window.CommunityEditorUI={openNew:function(type){openNewDraft(type,null);},openPicker:function(kind){Community_OpenPicker(kind||'all');},openEdit:function(id){return openRevision(id,generation,true,true);},openDraft:function(id){return operation(function(){return data.getRevision(id).then(function(row){var item=revisionItem(row);if(item.author_id!==auth.requireUser().id)throw Error('只能编辑自己的内容。');openEditor(item,row);});},null);}};
  if($('communityInsertAsset'))$('communityInsertAsset').addEventListener('click',function(){if(!draft){message('请先打开或新建一篇内容。',true);return;}Community_OpenPicker('all');});
  /* 新建内容在本页打开；需要干净页面时点「专注编辑」在新标签页打开 account.html?editor=article。 */
  document.querySelectorAll('[data-new-content]').forEach(function(b){b.addEventListener('click',function(){
    var type=b.dataset.newContent;
    openNewDraft(type,b);});});
  [['communitySave',function(t){return saveEditor(t,false);}],['communitySubmit',function(t){return saveEditor(t,true);}],['communityRefresh',refreshLists],['communityRefreshReviews',refreshLists],
    ['communityTextPreview',function(t){if(!draft)throw Error('请先打开草稿。');return previewRow({title:$('communityTitle').value,body:editorBody(),content_items:draft.item},t);}],
    ['communityApprove',function(t){return decision(t,'approved');}],['communityReturn',function(t){return decision(t,'returned');}],['communityReject',function(t){return decision(t,'trashed');}],['communityLoadPolicy',loadPolicy],
    ['communitySavePolicy',async function(t){auth.requireAdmin();if(!policyTarget)throw Error('请先查询目标用户。');var n=Number($('communityPolicyThreshold').value);if(!Number.isInteger(n)||n<1||n>10000)throw Error('周期须为 1–10000 的整数。');await data.setCycle(policyTarget.id,$('communityPolicyType').value,n);if(active(t)){await loadPolicy(t);message('用户审核周期已更新。');}}],
    ['communityUpload',async function(t){var file=$('communityUploadFile').files[0];if(!file)throw Error('请选择文件。');if(draft)captureChoices();message('正在上传…',false,'communityAssetStatus');await data.upload(file);if(active(t)){message('私有资源已上传。',false,'communityAssetStatus');$('communityUploadFile').value='';await refreshLists(t);if(active(t)&&draft)choices();if(active(t)&&window.AssetCenter)window.AssetCenter.refresh();}}]
  ].forEach(function(entry){if($(entry[0]))$(entry[0]).addEventListener('click',function(){operation(entry[1],$(entry[0]));});});
  function Community_SyncEditorView() {
    var usingVditor=editor?.engine==='vditor';
    $('communityRichEditor').hidden=usingVditor||!$('communitySourceWrap').hidden;
    if($('communityLegacyToolbar'))$('communityLegacyToolbar').hidden=usingVditor;
    $('communitySourceToggle').hidden=usingVditor;
  }
  function Community_ResetViews(){if(!$('communitySourceWrap'))return;$('communitySourceWrap').hidden=true;$('communitySource').value='';Community_SyncEditorView();$('communityMeta').hidden=true;$('communitySettingsToggle').setAttribute('aria-expanded','false');}
  if($('communitySettingsToggle'))$('communitySettingsToggle').addEventListener('click',function(){var show=$('communityMeta').hidden;$('communityMeta').hidden=!show;$('communitySettingsToggle').setAttribute('aria-expanded',String(show));});
  if($('communitySourceToggle'))$('communitySourceToggle').addEventListener('click',function(){try{if(editor.engine==='vditor')return;if(!$('communitySourceWrap').hidden){var body=editorBody();editor.setBody(body);$('communitySourceWrap').hidden=true;}else{$('communitySource').value=editor.getSource();$('communitySourceWrap').hidden=false;}Community_SyncEditorView();Community_UpdateDirty();}catch(error){message(error.message,true);}});
  $('communityCloseEditor').addEventListener('click',function(){if(Community_ConfirmLeave()){Community_DiscardEditor();if(window.EditorFocus&&window.EditorFocus.exit)window.EditorFocus.exit();}});
  $('communityEditor').addEventListener('input',Community_UpdateDirty);
  $('communityEditor').addEventListener('change',function(event){if(event.target.matches('[data-asset-choice]')){if(!event.target.checked&&editor){var id=event.target.value;if($('communitySourceWrap')&&!$('communitySourceWrap').hidden){var doc=Community_ReadDocument();doc.blocks=doc.blocks.filter(function(b){return b.type!=='asset'||b.asset_id!==id;});$('communitySource').value=schema.renderDocument(doc,selection.map(function(p){return p.asset_id;}),100000);}editor.removeAsset(id);}captureChoices();choices();}Community_UpdateDirty();});
  window.addEventListener('beforeunload',function(event){if(Community_IsDirty()||(window.CommunityManagement&&window.CommunityManagement.isDirty())){event.preventDefault();event.returnValue='';}});
  function Community_RenderCover(){
    if(!$('communityCoverPreview'))return;var id=$('communityCover').value,serial=++coverSerial,session=editSession,token=generation,box=$('communityCoverPreview');box.replaceChildren();$('communityClearCover').disabled=!id;$('communityChooseCover').textContent=id?'更换封面':'选择封面';
    if(!id){var legacy=draft&&(window.BLOG_POSTS||[]).find(function(p){return p.slug===draft.item.slug;});if(legacy&&legacy.cover){var old=node('img');old.src=window.PublicCards?window.PublicCards.avatar(legacy.cover):legacy.cover;old.alt='原文章封面';box.appendChild(old);}return;}
    var block=node('div'),asset=assets.find(function(a){return a.id===id;})||{id:id,original_name:'文章封面',mime_type:'image/png'};box.appendChild(block);window.ResourceManager.previewInline(block,asset,function(){return active(token)&&session===editSession&&serial===coverSerial;},function(t){timers.push(t);});
    var refresh=node('button','刷新封面预览','btn');refresh.type='button';refresh.addEventListener('click',Community_RenderCover);box.appendChild(refresh);
  }
  if($('communityChooseCover'))$('communityChooseCover').addEventListener('click',function(){if(!draft||busy)return;resourcePicker.open('image',{imageOnly:true,select:function(asset){captureChoices();if(!assets.some(function(a){return a.id===asset.id;}))assets.push(asset);if(!Array.from($('communityCover').options).some(function(o){return o.value===asset.id;}))$('communityCover').appendChild(new Option(asset.original_name,asset.id));$('communityCover').value=asset.id;choices();Community_RenderCover();Community_UpdateDirty();}});});
  if($('communityClearCover'))$('communityClearCover').addEventListener('click',function(){$('communityCover').value='';Community_RenderCover();Community_UpdateDirty();});
  if($('communityCover'))$('communityCover').addEventListener('change',Community_RenderCover);
  if($('communityChooseAssets'))$('communityChooseAssets').addEventListener('click',Community_OpenPicker);
  var resourcePicker=window.ResourceManager.picker({elements:{dialog:$('communityResourcePicker'),list:$('resourcePickerList'),search:$('resourcePickerSearch'),kind:$('resourcePickerKind'),prev:$('resourcePickerPrev'),next:$('resourcePickerNext'),status:$('resourcePickerStatus'),preview:$('resourcePickerViewer'),upload:$('resourcePickerUpload'),refresh:$('resourcePickerRefresh'),close:$('resourcePickerClose'),page:$('resourcePickerPage')},context:function(){return editSession;},active:function(session){return !!draft&&session===editSession;},select:function(asset){
    window.dispatchEvent(new CustomEvent('community-asset-selected',{detail:asset}));
    if(editor&&draft){var block=editor.insertAsset(asset.id,asset),token=generation,session=editSession;window.ResourceManager.previewInline(block,asset,function(){return active(token)&&session===editSession;},function(t){timers.push(t);});}Community_UpdateDirty();
  }});
  function Community_OpenPicker(kind){if(!draft){message('请先打开草稿。',true);return;}resourcePicker.open(kind);}
  window.addEventListener('workspace-route-change',function(event){var type=event.detail.type;if(event.detail.panel==='content'&&type){contentType=type;if($('communityListHeading'))$('communityListHeading').textContent='我的'+names[type];document.querySelectorAll('[data-new-content]').forEach(function(b){b.hidden=b.dataset.newContent!==type;});renderItems(itemRows);var editing=draft&&draft.item.content_type===type&&['edit','edit-preview'].includes(viewMode),previewing=preview&&revisionItem(preview).content_type===type&&['preview','edit-preview'].includes(viewMode);$('communityEditor').hidden=!editing;$('communityPreview').hidden=!previewing;$('communityItems').hidden=editing||previewing;}});
  window.addEventListener('community-asset-selected',function(event){if(!draft||!auth.user())return;var a=event.detail;if(draft.item.content_type==='album'&&!/^image\/(jpeg|png|webp)$/.test(a.mime_type)){message('图册只能选择图片。',true);return;}captureChoices();if(!assets.some(function(x){return x.id===a.id;}))assets.push(a);if(!selection.some(function(x){return x.asset_id===a.id;}))selection.push({asset_id:a.id,caption:''});choices();Community_UpdateDirty();});
  window.addEventListener('popstate',function(){if(auth.user()&&!draft)refresh();});
  window.CommunityUI={clear:clear,refresh:refresh,confirmLeave:Community_ConfirmLeave};
})();
