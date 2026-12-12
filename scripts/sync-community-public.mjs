// Service-side publisher. CLI production access is main Actions only.
import {readFile,writeFile,rename} from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {r2FromEnv} from './r2-storage.mjs';
import {cloudinaryConfigFromEnv,createCloudinary} from './cloudinary-storage.mjs';
import {Storage_Headers,Storage_LoadProjects,Storage_SelectProject} from '../lib/community-storage.mjs';
const require=createRequire(import.meta.url), publicData=require('../js/community-public.js'),schema=require('../js/community-schema.js');
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const extensions=schema.mime;
export class PublicationError extends Error{constructor(code){super(code);this.code=code;}}
const fail=code=>{throw new PublicationError(code);};
const stableJSON=value=>JSON.stringify(value,null,2)+'\n';
export function validateMedia(asset,bytes=null){
 const suffix=extensions[asset.mime_type],meta=asset.storage_metadata||{};
 if(!UUID.test(asset.id)||!UUID.test(asset.owner_id)||asset.bucket_id!=='community-assets'||!suffix||
 !new RegExp('^'+asset.owner_id+'/[0-9a-f-]{36}\\.'+(suffix==='jpg'?'jpe?g':suffix)+'$','i').test(asset.object_path)||
 !Number.isInteger(Number(asset.size_bytes))||Number(asset.size_bytes)<1||Number(asset.size_bytes)>94371840||
 Number(meta.size)!==Number(asset.size_bytes)||meta.mimetype!==asset.mime_type||(bytes!==null&&bytes.length!==Number(asset.size_bytes))||
 typeof asset.original_name!=='string'||asset.original_name.length>255||/[\\/\x00-\x1f]/.test(asset.original_name)||
 !new RegExp('^[^.]+\\.'+(suffix==='jpg'?'jpe?g':suffix)+'$','i').test(asset.original_name))fail('INVALID_MEDIA');
 if(asset.storage_project_id!=null&&!UUID.test(asset.storage_project_id))fail('INVALID_MEDIA');
 if(asset.publication_archive_path!=null&&asset.publication_archive_path!=='publication-archive/'+asset.id+'.'+asset.object_path.split('.').pop())fail('INVALID_MEDIA');
 if(bytes===null)return suffix;
 const b=Buffer.from(bytes),prefix=b.subarray(0,16),mime=asset.mime_type;
 const good=mime==='image/jpeg'?b.length>=4&&b[0]===255&&b[1]===216&&b[2]===255:
 mime==='image/png'?b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):
 mime==='image/webp'?b.length>=12&&prefix.subarray(0,4).toString()==='RIFF'&&prefix.subarray(8,12).toString()==='WEBP':
 mime==='application/pdf'?prefix.subarray(0,5).toString()==='%PDF-':
 mime==='video/mp4'?b.length>=12&&prefix.subarray(4,8).toString()==='ftyp'&&['isom','iso2','mp41','mp42','avc1','M4V '].includes(prefix.subarray(8,12).toString()):
 mime==='text/plain'?b.length<=94371840&&!b.includes(0)&&!/[<>]/.test(new TextDecoder('utf-8',{fatal:true}).decode(b)):false;
 if(!good)fail('INVALID_MEDIA');return suffix;
}
export async function desiredSnapshot(rows,adapter,previousItems=new Map()){
 const items=[],media=[];if(!Array.isArray(rows))fail('INVALID_SNAPSHOT');
 for(const row of rows){
  let refs;try{refs=schema.validate(row.content_type,row.title,row.body);}catch{fail('INVALID_SNAPSHOT');}
  if(!Array.isArray(row.assets)||row.assets.length!==refs.length||row.assets.some(a=>!refs.includes(a.id)))fail('INVALID_MEDIA');
  const item={id:row.id,revision_id:row.revision_id,content_type:row.content_type,slug:row.slug,title:row.title,body:row.body,published_at:row.published_at,
   author:{username:row.author?.username,display_name:row.author?.display_name||'',avatar_url:row.author?.avatar_url||''},assets:[]};
  if('featured' in row)item.featured=row.featured;
  if(row.legacy)item.legacy=row.legacy;
  if(row.content_type==='album'&&'album_edited_at' in row)item.updated_at=row.album_edited_at;
  // Avatar URLs must be durable HTTPS/local profile values, never a signed URL.
  if(/[?&](token|signature)=/i.test(item.author.avatar_url)||/\/object\/sign\/|\/(community-assets|dm-media)\//.test(item.author.avatar_url))item.author.avatar_url='';
  for(const a of [...row.assets].sort((a,b)=>a.id.localeCompare(b.id))){
   const extension=validateMedia(a);
   const name='community/'+row.id+'/'+row.revision_id+'/'+a.id+'.'+extension;
   const previous=previousItems.get(row.id);
   const saved=previous?.revision_id===row.revision_id && previous.assets.find(asset=>asset.id===a.id&&asset.mime_type===a.mime_type);
   const url=adapter.publicURL(name,saved?.url);
   // The committed snapshot records a completed upload of this immutable asset.
   if(!saved||saved.url!==url){
    const bytes=await adapter.download(a.object_path,a);
    validateMedia(a,bytes);
    media.push({name,bytes,mime:a.mime_type});
   }
   item.assets.push({id:a.id,mime_type:a.mime_type,name:a.original_name,url});
  }items.push(item);
 }
 const snapshot={version:1,items:items.sort((a,b)=>a.id.localeCompare(b.id))};
 try{publicData.validate(snapshot);if(/\/object\/sign\/|[?&](token|signature)=/i.test(JSON.stringify(snapshot)))fail('INVALID_SNAPSHOT');}catch{fail('INVALID_SNAPSHOT');}return {snapshot,media};
}
export async function legacyCatalogue(directory=root){
 const context={window:{}};for(const file of ['posts','moments','albums'])vm.runInNewContext(await readFile(path.join(directory,'js/'+file+'.js'),'utf8'),context,{timeout:1000});
 const plain=v=>String(v||'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim(),out=[];
 const put=(type,id,title,text,date)=>{if(!/^[a-zA-Z0-9_-]{1,160}$/.test(id)||isNaN(Date.parse(date)))fail('INVALID_SNAPSHOT');out.push({target_type:type,target_id:id,title:plain(title).slice(0,160),excerpt:plain(text).slice(0,500),published_at:new Date(date).toISOString(),target_path:type==='post'?(id==='about'?'about.html#commentsSection':'posts/'+id+'.html'):type==='moment'?'moments.html#moment-'+id:'gallery.html?album='+id});};
 for(const p of context.window.BLOG_POSTS||[])put('post',p.slug,p.title,p.excerpt||p.content,p.date);
 for(const m of context.window.BLOG_MOMENTS||[])put('moment',m.id,'动态',m.text,String(m.time).replace(' ','T')+'+08:00');
 for(const a of context.window.SITE_ALBUMS||[])if(a.visibility!=='private')put('album',a.id,a.title,a.description,a.created);
 put('post','about','关于','关于拾光手记','2026-09-30');return out.sort((a,b)=>(a.target_type+a.target_id).localeCompare(b.target_type+b.target_id));
}
export async function reconcile({adapter,directory=root,finalize=false,verify=false,commitSHA=null}){
 if(adapter.preflight)await adapter.preflight();
 let rows=[];try{
  rows=await adapter.export();
  const deleted=adapter.deletedExport?await adapter.deletedExport():null;
  const site=adapter.siteExport?await adapter.siteExport():null;
  let siteContent=null;
  if(site){
   const s=site.settings;if(!UUID.test(site.id)||!s||Object.keys(s).some(k=>!['siteName','introTitle','introText','aboutTitle','aboutText','contactEmail','aboutDocument'].includes(k)))fail('INVALID_SNAPSHOT');
   for(const k of ['siteName','introTitle','introText','aboutTitle','aboutText','contactEmail'])if(typeof s[k]!=='string'||s[k].length>2000||/[<>]/.test(s[k]))fail('INVALID_SNAPSHOT');
   try{schema.validateDocument(s.aboutDocument,[],100000);}catch{fail('INVALID_SNAPSHOT');}
   siteContent={...s,aboutPage:schema.renderDocument(s.aboutDocument,[],100000)};delete siteContent.aboutDocument;
  }
  if(finalize||verify){
   const saved=publicData.validate(JSON.parse(await readFile(path.join(directory,'data/community-public.json'),'utf8')));
   if(deleted&&JSON.stringify(saved.deleted||[])!==JSON.stringify(deleted))fail('FINALIZE_FAILED');
   const current=new Map(rows.map(r=>[r.id,r.revision_id]));
   if(saved.items.length!==rows.length||saved.items.some(i=>current.get(i.id)!==i.revision_id))fail('FINALIZE_FAILED');
   for(const i of saved.items){const row=rows.find(r=>r.id===i.id);if(JSON.stringify(i.body)!==JSON.stringify(row.body)||!!i.featured!==!!row.featured||JSON.stringify(i.legacy)!==JSON.stringify(row.legacy)||i.title!==row.title||i.slug!==row.slug||i.assets.length!==row.assets.length||i.assets.some(a=>!row.assets.some(r=>r.id===a.id&&r.mime_type===a.mime_type&&r.original_name===a.name)))fail('FINALIZE_FAILED');
    if(row.content_type==='album'&&'album_edited_at' in row&&i.updated_at!==row.album_edited_at)fail('FINALIZE_FAILED');}
   if(site){const stored=JSON.parse(await readFile(path.join(directory,'data/site-settings-public.json'),'utf8'));if(JSON.stringify(stored)!==JSON.stringify(site))fail('FINALIZE_FAILED');}
   if(verify)return {changed:false,snapshot:saved};
   // Cleanup AFTER Git push; never remove private originals or dm-media.
   const desired=new Set(saved.items.flatMap(i=>i.assets.map(a=>{const pathname=new URL(a.url).pathname;const at=pathname.indexOf('/community/');return at<0?null:pathname.slice(at+1);})).filter(Boolean));
   for(const name of await adapter.listPublic())if(name.startsWith('community/')&&!desired.has(name))await adapter.removePublic(name);
   for(const i of saved.items)if(await adapter.result(i.id,i.revision_id,'published',commitSHA,null)===false)fail('FINALIZE_FAILED');
   if(site&&adapter.siteResult)await adapter.siteResult(site.id,commitSHA);
   return {changed:false,snapshot:saved};
  }
  const dest=path.join(directory,'data/community-public.json');
  let previous='';try{previous=await readFile(dest,'utf8');}catch(e){if(e.code!=='ENOENT')throw e;}
  const prevItems=new Map();
  if(previous)for(const it of publicData.validate(JSON.parse(previous)).items)prevItems.set(it.id,it);
  const {snapshot,media}=await desiredSnapshot(rows,adapter,prevItems),legacy=await legacyCatalogue(directory);if(deleted){snapshot.deleted=deleted;publicData.validate(snapshot);}
  // Fail collision before any upload or tracked mutation.
  const context={window:{}};vm.runInNewContext(await readFile(path.join(directory,'js/posts.js'),'utf8'),context,{timeout:1000});
  const legacyPosts=context.window.BLOG_POSTS||[],slugs=new Set(legacyPosts.map(p=>p.slug));
  if(snapshot.items.some(i=>i.content_type==='article'&&slugs.has(i.slug)&&(!i.legacy||i.legacy.target_id!==i.slug)))fail('INVALID_SNAPSHOT');
  for(const file of ['moments','albums'])vm.runInNewContext(await readFile(path.join(directory,'js/'+file+'.js'),'utf8'),context,{timeout:1000});
  for(const i of snapshot.items.filter(i=>i.legacy)){const original=(i.content_type==='article'?legacyPosts:i.content_type==='moment'?context.window.BLOG_MOMENTS:context.window.SITE_ALBUMS).find(p=>(i.content_type==='article'?p.slug:p.id)===i.legacy.target_id);
   if(!original||original.visibility==='private'||createHash('sha256').update(JSON.stringify(original)).digest('hex')!==i.legacy.source_sha256)fail('INVALID_SNAPSHOT');}
  // Keep a precise album edit timestamp from the exporter. Older exports use
  // the first sync day in Shanghai for an approved replacement revision.
  const shanghaiToday=new Date(Date.now()+8*3600*1000).toISOString().slice(0,10)+'T00:00:00+08:00';
  for(const item of snapshot.items){
   if(item.updated_at)continue;
   const prev=prevItems.get(item.id);
   if(prev&&prev.revision_id===item.revision_id){if(prev.updated_at)item.updated_at=prev.updated_at;}
   else if(prev&&prev.revision_id!==item.revision_id){item.updated_at=shanghaiToday;}
  }
  if(snapshot.items.some(function(i){return 'updated_at' in i;}))publicData.validate(snapshot);
  await adapter.legacy(legacy);
  for(const i of snapshot.items)await adapter.result(i.id,i.revision_id,'pending',null,null);
  for(const m of media)await adapter.uploadPublic(m.name,m.bytes,m.mime);
  const text=stableJSON(snapshot);
  if(previous!==text){await writeFile(dest+'.tmp',text);await rename(dest+'.tmp',dest);}
  if(site){
   await writeFile(path.join(directory,'data/site-settings-public.json'),stableJSON(site));
   await writeFile(path.join(directory,'js/content.js'),'/* Public site copy, approved by a verified administrator. */\nwindow.SITE_CONTENT = '+JSON.stringify(siteContent,null,2).replace(/</g,'\\u003c').replace(/>/g,'\\u003e')+';\n');
  }
  return {changed:previous!==text,snapshot};
 }catch(error){const code=error instanceof PublicationError?error.code:'EXPORT_FAILED';for(const r of rows){try{await adapter.result(r.id,r.revision_id,'failed',null,code);}catch{ /* retry next schedule */ }}throw new PublicationError(code);}
}
export function serviceAdapter({url,key,fetchImpl=fetch}){
 const origin=new URL(url);if(origin.protocol!=='https:'||origin.username||origin.password)fail('EXPORT_FAILED');
 async function request(route,options={}){try{const response=await fetchImpl(new URL(route,origin),{...options,redirect:'error',signal:AbortSignal.timeout(route.startsWith('/storage/')?120000:30000),headers:{...Storage_Headers(key),...options.headers}});if(!response.ok)fail(route.startsWith('/storage/')?'STORAGE_FAILED':'EXPORT_FAILED');return response;}catch(e){if(e instanceof PublicationError)throw e;fail('EXPORT_FAILED');}}
 async function rpc(name,body={}){const response=await request('/rest/v1/rpc/'+name,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return response.status===204?null:response.json();}
 const segment=p=>p.split('/').map(encodeURIComponent).join('/');
 return {preflight:async()=>{const result=await rpc('community_release_preflight');if(result.version!==20261013)fail('BACKEND_UPGRADE_REQUIRED');},deletedExport:()=>rpc('community_deleted_export'),export:()=>rpc('community_publication_export'),siteExport:()=>rpc('community_site_settings_export'),siteResult:(id,sha)=>rpc('community_site_settings_result',{p_id:id,p_commit_sha:sha}),legacy:p=>rpc('community_sync_legacy_targets',{p_targets:p}),
 result:(id,rev,status,sha,error)=>rpc('community_publication_result',{p_item_id:id,p_revision_id:rev,p_status:status,p_commit_sha:sha,p_error:error}),
 download:async p=>new Uint8Array(await (await request('/storage/v1/object/community-assets/'+segment(p))).arrayBuffer()),
 publicURL:p=>new URL('/storage/v1/object/public/published-media/'+segment(p),origin).href,
 uploadPublic:async(p,b,mime)=>{await request('/storage/v1/object/published-media/'+segment(p),{method:'POST',headers:{'Content-Type':mime,'x-upsert':'true'},body:b});},
 listPublic:async()=>{const all=[];async function walk(prefix){for(let offset=0;;offset+=100){const page=await (await request('/storage/v1/object/list/published-media',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({prefix,limit:100,offset,sortBy:{column:'name',order:'asc'}})})).json();for(const o of page){const name=(prefix?prefix+'/':'')+o.name;if(!o.id)await walk(name);else all.push(name);}if(page.length<100)break;}}await walk('community');return all;},
 removePublic:async p=>{if(!/^community\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp|mp4|pdf|txt)$/.test(p))fail('STORAGE_FAILED');await request('/storage/v1/object/published-media',{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({prefixes:[p]})});},
 /* 保活：一次最小的 Storage 列表请求即计入 Supabase 活动，防止免费项目 7 天无活动被暂停。 */
 touch:async()=>{await request('/storage/v1/object/list/published-media',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({prefix:'community',limit:1,offset:0})});}};
}

export function Publication_UseProjects(adapter,projects,primary,fetchImpl=fetch){
 const privateRead=adapter.download;
 const backends=new Map(projects.map(project=>[project.id,serviceAdapter({url:project.url,key:project.key,fetchImpl})]));
 adapter.download=(path,asset)=>{
  const project=Storage_SelectProject(projects,primary,'community-assets',asset?.storage_project_id??null);
  const read=project===primary?privateRead:backends.get(project.id).download;
  return read(asset?.publication_archive_path||path);
 };
 const active=projects.find(project=>project.kind==='published-media'&&project.active);
 if(!active)return;
 const previous={publicURL:adapter.publicURL,listPublic:adapter.listPublic,removePublic:adapter.removePublic};
 const primaryMedia=serviceAdapter({url:primary.url,key:primary.key,fetchImpl});
 const destinations=[previous,primaryMedia,...projects.filter(project=>project.kind==='published-media').map(project=>backends.get(project.id))];
 const current=backends.get(active.id);
 // Adding a project affects new files. Existing verified copies keep their public URLs.
 adapter.publicURL=(name,saved)=>saved&&destinations.some(backend=>backend.publicURL(name)===saved)?saved:current.publicURL(name);
 adapter.uploadPublic=current.uploadPublic;
 const listed=new Map();
 adapter.listPublic=async()=>{
  listed.clear();
  for(const backend of destinations){
   for(const name of await backend.listPublic()){
    if(!listed.has(name))listed.set(name,[]);
    listed.get(name).push(backend);
   }
  }
  return [...listed.keys()];
 };
 adapter.removePublic=async name=>{
  for(const backend of listed.get(name)||[])await backend.removePublic(name);
 };
}
/* 按优先级选择并接线「公开副本」后端：媒体项目 > Cloudinary > R2 > 主 Supabase。
   私有原件始终留在主项目，此开关只影响批准后的公开副本；任一后端配置出错则落到下一个。
   返回用于日志的后端标签。导出以便离线测试（接线过程无网络调用）。 */
export function selectPublicBackend(adapter,env=process.env){
 try{
  /* 收集所有已配置的媒体项目（顺序 #1、#2、#3）；配置不全或 URL 非法的跳过。 */
  const projects=[],hosts=[];
  for(const suffix of ['','_2','_3']){
   const url=String(env['MEDIA_SUPABASE_URL'+suffix]||'').trim(),key=String(env['MEDIA_SUPABASE_SERVICE_ROLE_KEY'+suffix]||'').trim();
   if(!url||!key)continue;
   try{const parsed=new URL(url);if(parsed.protocol!=='https:'||parsed.username||parsed.password)continue;projects.push(serviceAdapter({url,key}));hosts.push(parsed.host);}catch(error){console.error('媒体项目配置无效，已跳过：'+error.message);}
  }
  if(projects.length){
   /* 按资源 UUID（FNV-1a）为每个资源固定分配一个项目：新内容自动分摊到媒体池。
      去重逻辑比较 publicURL，因此已就位的资源会被跳过，只传输新增/变更的部分。 */
   const projectFor=(name)=>{const m=/^community\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/([0-9a-f-]{36})\./.exec(name);const seed=m?m[1]:String(name);let h=2166136261;for(let i=0;i<seed.length;i++){h^=seed.charCodeAt(i);h=Math.imul(h,16777619);}return projects[Math.abs(h)%projects.length];};
   adapter.publicURL=(p)=>projectFor(p).publicURL(p);
   adapter.uploadPublic=(p,b,mime)=>projectFor(p).uploadPublic(p,b,mime);
   adapter.listPublic=async()=>{const all=[];for(const proj of projects){try{for(const name of await proj.listPublic())all.push(name);}catch(error){console.error('媒体项目列表读取失败：'+error.message);}}return all;};
   /* 清理时从每个媒体项目删除同一键（Supabase 对不存在的对象也返回成功，幂等安全）。 */
   adapter.removePublic=(p)=>{if(!/^community\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp|mp4|pdf|txt)$/.test(p))fail('STORAGE_FAILED');return Promise.all(projects.map(proj=>proj.removePublic(p).catch(()=>{})));};
   /* 保活：逐个 touch，防止免费项目 7 天无活动被暂停。失败不阻断同步，但记录具体主机便于定位。 */
   adapter.keepAlive=async()=>{for(let i=0;i<projects.length;i++){try{await projects[i].touch();}catch(error){console.error('媒体项目保活失败（'+hosts[i]+'）：'+error.message);}}};
   return projects.length===1?'Supabase media project '+hosts[0]:'Supabase media pool x'+projects.length+' ('+hosts.join(', ')+')';
  }
 }catch(error){console.error('媒体项目配置无效，回退默认后端：'+error.message);}
 try{
  const cloudinaryConfig=cloudinaryConfigFromEnv(env);
  if(cloudinaryConfig){
   const cloudinary=createCloudinary(cloudinaryConfig);
   const WELL_FORMED=/^community\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp|mp4|pdf|txt)$/;
   adapter.publicURL=(p)=>cloudinary.publicURL(p);adapter.uploadPublic=(p,b,mime)=>cloudinary.upload(p,b,mime);
   /* Cloudinary 管理 API 的 resources 列表签名约定待确认（探针会探测），暂不做自动清理：
      键不可变 + 上传前已压缩，孤儿副本在免费额度内可忽略。确认后再启用 listResources 清理。 */
   adapter.listPublic=async()=>[];adapter.removePublic=(p)=>{if(!WELL_FORMED.test(p))fail('STORAGE_FAILED');return cloudinary.destroy(p);};
   return 'Cloudinary '+cloudinary.cloudName;
  }
 }catch(error){console.error('Cloudinary 后端配置无效，回退 Supabase published-media：'+error.message);}
 try{
  const r2=r2FromEnv(env);
  if(r2){
   const base=String(env.R2_PUBLIC_BASE_URL||'').trim().replace(/\/+$/,'');
   const parsed=new URL(base);
   if(parsed.protocol!=='https:'||parsed.username||parsed.password||parsed.search||parsed.hash)throw Error('R2_PUBLIC_BASE_URL 无效');
   adapter.publicURL=(p)=>base+'/'+p;adapter.uploadPublic=(p,b,mime)=>r2.put(p,b,mime);adapter.listPublic=()=>r2.list('community/');
   adapter.removePublic=(p)=>{if(!/^community\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp|mp4|pdf|txt)$/.test(p))fail('STORAGE_FAILED');return r2.remove(p);};
   return 'R2 '+base;
  }
 }catch(error){console.error('R2 后端配置无效，回退 Supabase published-media：'+error.message);}
 return 'Supabase published-media';
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 // Never consume production credentials from feature/PR/local execution.
 if(process.env.GITHUB_ACTIONS!=='true'||process.env.GITHUB_REF!=='refs/heads/main'||!['schedule','workflow_dispatch'].includes(process.env.GITHUB_EVENT_NAME)){console.error('Publisher requires main schedule/workflow_dispatch. Fixtures use injected adapters.');process.exitCode=1;}
 else try{var missing=['SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY'].filter(name=>!process.env[name]?.trim());if(missing.length){console.error('Publisher configuration missing: '+missing.join(', ')+'. Check Actions repository secrets or the job environment. No public files were changed.');fail('EXPORT_FAILED');}const finalize=process.argv.includes('--finalize'),verify=process.argv.includes('--verify');const adapter=serviceAdapter({url:process.env.SUPABASE_URL,key:process.env.SUPABASE_SERVICE_ROLE_KEY});
const backendLabel=selectPublicBackend(adapter);
const primary={url:process.env.SUPABASE_URL,key:process.env.SUPABASE_SERVICE_ROLE_KEY};
const {projects}=await Storage_LoadProjects(primary.url,primary.key);
Publication_UseProjects(adapter,projects,primary);
console.log('Public media backend: '+backendLabel);
if(adapter.keepAlive)await adapter.keepAlive();
await reconcile({adapter,finalize,verify,commitSHA:finalize?execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim():null});console.log(finalize?'Publication finalized.':'Public snapshot reconciled.');}catch(e){console.error('Publication failed:',e instanceof PublicationError?e.code:'EXPORT_FAILED');process.exitCode=1;}
}
