import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { SITE_BASE_URL, SUPABASE_URL } from '../site.config.mjs';
import { Storage_Headers, Storage_IsServerKey, Storage_ProjectURL, Storage_ReadinessProof } from '../lib/community-storage.mjs';
import { Storage_EnsureBucket, Storage_Register } from '../functions/api/community-storage.js';

const destinationRef = 'tbxutzkjiaqairsixtkg';
const kind = 'community-assets';
const objectPath = /^([a-f0-9-]{36})\/[a-f0-9-]{36}\.(?:jpe?g|png|webp|mp4|pdf|txt)$/i;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function Storage_Error(code) { throw Error(code); }
function Storage_JSON(data) { return { method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify(data) }; }
function Storage_Call(project, route, options = {}) {
  return fetch(project.url + route, { ...options, headers:{ ...Storage_Headers(project.key), ...options.headers }, redirect:'error', signal:AbortSignal.timeout(120000) });
}
async function Storage_Query(project, query) {
  const response = await Storage_Call(project, '/rest/v1/' + query);
  if (!response.ok) Storage_Error('DATABASE_QUERY_FAILED');
  return response.json();
}
async function Storage_Command(project, rpc, data) {
  const res = await Storage_Call(project, '/rest/v1/rpc/' + rpc, Storage_JSON(data));
  if (!res.ok) Storage_Error('DATABASE_CHANGE_UNCONFIRMED');
}
async function Storage_Info(project, name) {
  const res = await Storage_Call(project, '/storage/v1/object/info/' + kind + '/' + name);
  if (res.ok) return res.json();
  const error = await res.json().catch(() => ({}));
  if (res.status === 404 || (res.status === 400 && (error.error === 'not_found' || /object not found|resource was not found/i.test(error.message)))) return null;
  Storage_Error('OBJECT_LOOKUP_FAILED');
}
async function Storage_Bytes(project, name) {
  const res = await Storage_Call(project, '/storage/v1/object/authenticated/' + kind + '/' + name);
  if (!res.ok) Storage_Error('OBJECT_READ_FAILED');
  return new Uint8Array(await res.arrayBuffer());
}
async function Storage_ConfirmGateway(primary) {
  const nonce = randomUUID();
  const endpoint = new URL('/api/community-storage', SITE_BASE_URL);
  endpoint.searchParams.set('readiness', nonce);
  const probe = await fetch(endpoint, { method:'POST', headers:{ Origin:endpoint.origin, 'X-Storage-Probe':await Storage_ReadinessProof(primary.key, nonce, 'probe') }, redirect:'error', signal:AbortSignal.timeout(15000) });
  if (!probe.ok || (await probe.json()).proof !== await Storage_ReadinessProof(primary.key, nonce, 'ready')) Storage_Error('PAGES_STORAGE_GATEWAY_NOT_READY');
}

async function Storage_CopyAndVerify(primary, destination, asset) {
  const name = asset.object_path;
  if (objectPath.exec(name)?.[1] !== asset.owner_id || !asset.storage_object_id) Storage_Error('INVALID_SOURCE');
  const source = await Storage_Info(primary, name);
  if (!source || source.id !== asset.storage_object_id || source.size !== asset.size_bytes || source.content_type !== asset.mime_type) Storage_Error('SOURCE_CHANGED');
  const sourceBytes = await Storage_Bytes(primary, name);
  if (sourceBytes.length !== source.size) Storage_Error('SOURCE_SIZE_MISMATCH');
  const digest = hash(sourceBytes);
  let copy = await Storage_Info(destination, name);
  if (!copy) {
    const written = await Storage_Call(destination, '/storage/v1/object/' + kind + '/' + name, { method:'POST', headers:{ 'Content-Type':asset.mime_type, 'x-upsert':'false' }, body:sourceBytes });
    if (!written.ok) Storage_Error('COPY_UNCONFIRMED');
    copy = await Storage_Info(destination, name);
  }
  if (!copy || copy.size !== source.size || copy.content_type !== asset.mime_type || hash(await Storage_Bytes(destination, name)) !== digest) Storage_Error('COPY_VERIFICATION_FAILED');
  return { digest, bytes:source.size };
}

export async function Storage_MoveOne(primary, destination, asset) {
  const { digest } = await Storage_CopyAndVerify(primary,destination,asset);
  await Storage_Command(primary, 'community_storage_commit_move', { p_asset:asset.id, p_source_object:asset.storage_object_id, p_project:destination.id, p_sha256:digest });
}

const sourceQuery = 'user_assets?select=id,owner_id,object_path,storage_object_id,size_bytes,mime_type&library_removed=is.false&storage_project_id=is.null&storage_object_id=not.is.null&order=id&limit=25';

async function Storage_CheckPrivateAccess(destination) {
  const response = await Storage_Call(destination, '/rest/v1/rpc/blog_media_private_access_ready', Storage_JSON({}));
  if (!response.ok || await response.json() !== true) Storage_Error('VERIFY_BLOG_MEDIA_PRIVATE_STORAGE_POLICY');
}

export async function Storage_Stage(primary, destination) {
  await Storage_CheckPrivateAccess(destination);
  await Storage_EnsureBucket(destination,kind);
  let cursor = '', count = 0, bytes = 0;
  for (;;) {
    const rows = await Storage_Query(primary,sourceQuery + (cursor ? '&id=gt.' + cursor : ''));
    if (!rows.length) return { count, bytes };
    for (const row of rows) {
      if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(row.id) || row.id <= cursor) Storage_Error('INVALID_SOURCE_CURSOR');
      const checked = await Storage_CopyAndVerify(primary,destination,row);
      count++;
      bytes += checked.bytes;
      cursor = row.id;
    }
  }
}

export async function Storage_CleanupOne(primary, destination, moved) {
  const name = moved.object_path;
  if (!objectPath.test(name) || moved.storage_project_id !== destination.id) Storage_Error('INVALID_MOVE_RECEIPT');
  const source = await Storage_Info(primary, name);
  if (source) {
    if (source.id !== moved.source_object_id) Storage_Error('SOURCE_CHANGED');
    const plan = await Storage_Call(primary, '/rest/v1/rpc/community_storage_cleanup_target',
      Storage_JSON({ p_asset:moved.asset_id, p_source_object:moved.source_object_id }));
    if (!plan.ok) Storage_Error('MOVED_POINTER_CHANGED');
    const target = await plan.json();
    const archivePath = 'publication-archive/' + moved.asset_id + '.' + name.split('.').pop();
    if (!target || !['archive','live','deleted'].includes(target.kind) || target.path !== (target.kind === 'archive' ? archivePath : name))
      Storage_Error('INVALID_MOVE_RECEIPT');
    // A retained publication archive is the durable checksum target after a
    // library removal. With no remaining original, verify the backup itself.
    const bytes = await Storage_Bytes(target.kind === 'deleted' ? primary : destination, target.path);
    if (hash(bytes) !== moved.sha256) Storage_Error('COPY_VERIFICATION_FAILED');
    const removed = await Storage_Call(primary, '/storage/v1/object/' + kind, { ...Storage_JSON({ prefixes:[name] }), method:'DELETE' });
    if (!removed.ok) Storage_Error('SOURCE_CLEANUP_UNCONFIRMED');
  }
  await Storage_Command(primary, 'community_storage_finish_move', { p_asset:moved.asset_id, p_source_object:moved.source_object_id });
}

async function Storage_Main(mode) {
  if (process.env.GITHUB_ACTIONS !== 'true' || process.env.GITHUB_REF !== 'refs/heads/main' ||
      process.env.GITHUB_EVENT_NAME !== 'workflow_dispatch' || !['stage','move','cleanup'].includes(mode)) Storage_Error('RUN_FROM_MAIN_MANUAL_WORKFLOW');
  const primary = { url:SUPABASE_URL, key:process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() };
  const destination = { url:Storage_ProjectURL(destinationRef), key:process.env.MEDIA_SUPABASE_SERVICE_ROLE_KEY?.trim() };
  if (process.env.SUPABASE_URL?.trim().replace(/\/$/,'') !== primary.url ||
      process.env.MEDIA_SUPABASE_URL?.trim().replace(/\/$/,'') !== destination.url ||
      !Storage_IsServerKey(primary.key,new URL(primary.url).hostname.split('.')[0]) ||
      !Storage_IsServerKey(destination.key,destinationRef)) Storage_Error('CHECK_PINNED_PROJECTS_AND_KEYS');
  if (mode === 'stage') {
    const { count, bytes } = await Storage_Stage(primary,destination);
    console.log('Staged and SHA-256 verified registered originals:', count, 'objects,', bytes, 'bytes.');
    return;
  }
  await Storage_ConfirmGateway(primary);
  if (mode === 'move') {
    await Storage_CheckPrivateAccess(destination);
    const registration = await Storage_Register(primary, { kind, projectRef:destinationRef, secret:destination.key });
    destination.id = registration.id;
  } else {
    const rows = await Storage_Query(primary, 'community_storage_projects?select=id&kind=eq.community-assets&project_ref=eq.' + destinationRef);
    if (rows.length !== 1) Storage_Error('DESTINATION_NOT_REGISTERED');
    destination.id = rows[0].id;
  }
  let count = 0;
  for (;;) {
    const query = mode === 'move'
      ? sourceQuery
      : 'community_storage_moves?select=*&cleaned_at=is.null&storage_project_id=eq.' + destination.id + '&order=asset_id&limit=25';
    const page = await Storage_Query(primary, query);
    if (!page.length) break;
    for (const row of page) {
      if (mode === 'move') await Storage_MoveOne(primary, destination, row);
      else await Storage_CleanupOne(primary, destination, row);
      count++;
    }
    console.log('Verified objects in this invocation:', count);
  }
  console.log(mode === 'move' ? 'Verified and routed original assets; primary copies retained:' : 'Verified destination and completed primary cleanup:', count);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await Storage_Main(process.argv[2]); }
  catch (error) {
    // Network errors can carry request details. Only fixed operator codes are printed.
    console.error('Community storage migration stopped:', /^[A-Z_]+$/.test(error.message) ? error.message : 'PROVIDER_OR_REGISTRATION_FAILED');
    process.exitCode = 1;
  }
}
