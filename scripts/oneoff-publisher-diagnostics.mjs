/* 只读诊断：逐行核对 community_publication_export 与 Publisher 校验规则，报告具体失败点。
 * 经 oneoff-publisher-diagnostics 工作流触发（workflow_dispatch, main）。不写任何生产数据。 */
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const load=createRequire(fileURLToPath(import.meta.url)), schema=load('../js/community-schema.js');
const URL_BASE=process.env.SUPABASE_URL, KEY=process.env.SUPABASE_SERVICE_ROLE_KEY;
if(!URL_BASE?.trim()||!KEY?.trim()){console.error('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing');process.exit(2);}
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f-]{12}$/i, extensions=schema.mime;
async function rpc(name){
 const res=await fetch(URL_BASE+'/rest/v1/rpc/'+name,{method:'POST',headers:{apikey:KEY,Authorization:'Bearer '+KEY,'Content-Type':'application/json'},body:'{}'});
 if(!res.ok)throw new Error(name+' HTTP '+res.status);
 return res.status===204?null:res.json();
}
const segment=p=>p.split('/').map(encodeURIComponent).join('/');
async function main(){
 const rows=await rpc('community_publication_export');
 if(!Array.isArray(rows)){console.log('export not an array');return;}
 console.log('export rows: '+rows.length);
 let problems=0;
 for(const [i,row] of rows.entries()){
  const label='['+i+'] '+row.content_type+' "'+String(row.title).slice(0,40)+'" item='+row.id+' rev='+row.revision_id+' author='+(row.author&&row.author.username);
  let refs;
  try{refs=schema.validate(row.content_type,row.title,row.body);}
  catch(e){problems++;console.log(label+' -> BODY SCHEMA FAIL: '+e.message);continue;}
  if(!Array.isArray(row.assets)||row.assets.length!==refs.length||row.assets.some(a=>!refs.includes(a.id))){
   problems++;
   console.log(label+' -> ASSET/REF MISMATCH');
   console.log('   refs from body : '+JSON.stringify(refs));
   console.log('   row.assets     : '+JSON.stringify((row.assets||[]).map(a=>a.id)));
   const body=JSON.stringify(row.body);
   for(const m of body.matchAll(/!\[[^\]]*\]\(([^)]*)\)/g))console.log('   body img: '+m[1].slice(0,200));
   continue;
  }
  for(const a of row.assets){
   const suffix=extensions[a.mime_type],meta=a.storage_metadata||{},issues=[];
   if(!UUID.test(a.id))issues.push('bad asset id');
   if(!UUID.test(a.owner_id))issues.push('bad owner_id');
   if(a.bucket_id!=='community-assets')issues.push('bad bucket '+a.bucket_id);
   if(!suffix)issues.push('unsupported mime '+a.mime_type);
   if(!new RegExp('^'+a.owner_id+'/[0-9a-f-]{36}\\.'+(suffix==='jpg'?'jpe?g':suffix)+'$','i').test(a.object_path))issues.push('bad object_path '+a.object_path);
   if(!Number.isInteger(Number(a.size_bytes))||Number(a.size_bytes)<1||Number(a.size_bytes)>94371840)issues.push('bad size_bytes '+a.size_bytes);
   if(Number(meta.size)!==Number(a.size_bytes))issues.push('meta.size '+meta.size+' != size_bytes '+a.size_bytes);
   if(meta.mimetype!==a.mime_type)issues.push('meta.mimetype '+meta.mimetype+' != mime '+a.mime_type);
   if(typeof a.original_name!=='string'||a.original_name.length>255)issues.push('bad original_name');
   else if(!new RegExp('^[^.]+\\.'+(suffix==='jpg'?'jpe?g':suffix)+'$','i').test(a.original_name))issues.push('original_name ext mismatch: '+a.original_name);
   try{
     const res=await fetch(URL_BASE+'/storage/v1/object/community-assets/'+segment(a.object_path),{headers:{apikey:KEY,Authorization:'Bearer '+KEY}});
     if(!res.ok)issues.push('download HTTP '+res.status);
     else{
      const bytes=new Uint8Array(await res.arrayBuffer());
      if(bytes.length!==Number(a.size_bytes))issues.push('downloaded '+bytes.length+' != declared '+a.size_bytes);
      else{
       const b=Buffer.from(bytes),prefix=b.subarray(0,16),mime=a.mime_type;
       const good=mime==='image/jpeg'?b.length>=4&&b[0]===255&&b[1]===216&&b[2]===255:
        mime==='image/png'?b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):
        mime==='image/webp'?b.length>=12&&prefix.subarray(0,4).toString()==='RIFF'&&prefix.subarray(8,12).toString()==='WEBP':
        mime==='application/pdf'?prefix.subarray(0,5).toString()==='%PDF-':
        mime==='video/mp4'?b.length>=12&&prefix.subarray(4,8).toString()==='ftyp'&&['isom','iso2','mp41','mp42','avc1','M4V '].includes(prefix.subarray(8,12).toString()):
        mime==='text/plain'?!b.includes(0)&&!/[<>]/.test(new TextDecoder('utf-8',{fatal:true}).decode(b)):false;
       if(!good)issues.push('magic bytes do not match '+mime);
      }
     }
    }catch(e){issues.push('download failed: '+e.message);}
   }
   if(issues.length){problems++;console.log(label+' asset '+a.id+' owner='+a.owner_id+' -> '+issues.join('; '));}
   else console.log(label+' asset '+a.id+' owner='+a.owner_id+' ok ('+a.mime_type+', '+a.size_bytes+'B, '+a.original_name+')');
  }
 }
 console.log(problems?'PROBLEMS: '+problems:'ALL ROWS OK');
}
main().catch(e=>{console.error('DIAGNOSTIC FAILED: '+e.message);process.exit(1);});
