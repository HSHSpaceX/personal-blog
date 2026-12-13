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
  const data = await probe.json().catch(() => null);
  if (probe.status === 403 && data?.code === 'probe_unavailable') Storage_Error('PAGES_PRIMARY_KEY_NOT_MATCHED');
  if (!probe.ok || data?.proof !== await Storage_ReadinessProof(primary.key, nonce, 'ready')) Storage_Error('PAGES_STORAGE_GATEWAY_NOT_READY');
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

async function Storage_ReadRows(primary, route, column) {
  const rows = [];
  let cursor = '';
  for (;;) {
    const page = await Storage_Query(primary, route + '&order=' + column + '&limit=500' + (cursor ? '&' + column + '=gt.' + cursor : ''));
    if (!Array.isArray(page)) Storage_Error('INVALID_DATABASE_INVENTORY');
    if (!page.length) return rows;
    for (const row of page) {
      const key = row[column];
      if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(key) || key <= cursor) Storage_Error('DATABASE_INVENTORY_CHANGED');
      rows.push(row);
      cursor = key;
    }
  }
}

async function Storage_ReadReferences(primary) {
  const targets = await Storage_Query(primary, 'community_storage_projects?select=id&kind=eq.community-assets&project_ref=eq.' + destinationRef);
  if (!Array.isArray(targets) || targets.length > 1) Storage_Error('INVALID_DATABASE_INVENTORY');
  const targetId = targets[0]?.id;
  const assets = await Storage_ReadRows(primary,'user_assets?select=id,object_path,storage_object_id,storage_project_id,library_removed,archive_project_id,publication_archive_path,size_bytes,mime_type','id');
  const pending = await Storage_ReadRows(primary,'community_remote_asset_deletes?select=asset_id,object_path,storage_project_id,size_bytes,mime_type','asset_id');
  const entries = new Map();
  function remember(path, category, row) {
    if (!path || !Number.isSafeInteger(row.size_bytes) || row.size_bytes < 1 || !row.mime_type || entries.has(path)) Storage_Error('DATABASE_INVENTORY_CHANGED');
    entries.set(path,{category,bytes:row.size_bytes,mime:row.mime_type,identity:row.storage_object_id || row.id || row.asset_id});
  }
  for (const row of assets) {
    if (row.library_removed) {
      if (targetId && row.archive_project_id === targetId) remember(row.publication_archive_path,'archived',row);
    } else if (row.storage_project_id === null && row.storage_object_id) remember(row.object_path,'staged',row);
    else if (targetId && row.storage_project_id === targetId) remember(row.object_path,'routed',row);
  }
  for (const row of pending) {
    // Primary deletions can temporarily explain a staged duplicate while the
    // original is being removed. A provider deletion may already have succeeded.
    if (row.storage_project_id === null || (targetId && row.storage_project_id === targetId)) remember(row.object_path,'pendingDeletion',row);
  }
  return entries;
}

async function Storage_ReadDestination(destination) {
  const res = await Storage_Call(destination,'/storage/v1/bucket/' + kind);
  if (!res.ok) Storage_Error('DESTINATION_BUCKET_UNAVAILABLE');
  const bucket = await res.json();
  if (bucket.id !== kind || bucket.public !== false || (bucket.versioning_status && bucket.versioning_status !== 'DISABLED')) Storage_Error('INVALID_PRIVATE_BUCKET');
  const objects = new Map(), cursors = new Set();
  let cursor;
  for (;;) {
    const listing = await Storage_Call(destination,'/storage/v1/object/list-v2/' + kind, Storage_JSON({prefix:'',with_delimiter:false,limit:1000,cursor}));
    if (!listing.ok) Storage_Error('DESTINATION_INVENTORY_UNAVAILABLE');
    const page = await listing.json();
    if (!Array.isArray(page.objects) || page.folders?.length || typeof page.hasNext !== 'boolean') Storage_Error('INVALID_DESTINATION_INVENTORY');
    for (const object of page.objects) {
      const bytes = Number(object.metadata?.size);
      if (!object.id || !object.name || object.metadata?.size == null || !Number.isSafeInteger(bytes) || bytes < 0) Storage_Error('INVALID_DESTINATION_INVENTORY');
      if (objects.has(object.name)) Storage_Error('DESTINATION_INVENTORY_CHANGED');
      objects.set(object.name,{bytes,mime:object.metadata?.mimetype});
    }
    if (!page.hasNext) return objects;
    if (!page.nextCursor || cursors.has(page.nextCursor)) Storage_Error('DESTINATION_INVENTORY_CHANGED');
    cursor = page.nextCursor;
    cursors.add(cursor);
  }
}

export async function Storage_Verify(primary,destination) {
  await Storage_CheckPrivateAccess(destination);
  const before = await Storage_ReadReferences(primary);
  const objects = await Storage_ReadDestination(destination);
  const references = await Storage_ReadReferences(primary);
  const counts = {};
  for (const key of ['destination','staged','routed','archived','pendingDeletion','pendingLedger','unattributed','mismatched','missingStaged','missingRouted','missingArchived']) {
    counts[key] = {objects:0,bytes:0};
  }
  function count(category, bytes) { counts[category].objects++; counts[category].bytes += bytes; }
  for (const [path, object] of objects) {
    count('destination',object.bytes);
    const ref = references.get(path);
    if (!ref) count('unattributed',object.bytes);
    else if (ref.bytes !== object.bytes || ref.mime !== object.mime) count('mismatched',object.bytes);
    else count(ref.category,object.bytes);
  }
  const missing = {staged:'missingStaged',routed:'missingRouted',archived:'missingArchived'};
  for (const [path, ref] of references) {
    if (ref.category === 'pendingDeletion') count('pendingLedger',ref.bytes);
    else if (!objects.has(path)) count(missing[ref.category],ref.bytes);
  }
  // Two independent databases cannot supply a joint snapshot. Changing
  // membership is a retry, and an unproven object is never labelled an orphan.
  const changed = JSON.stringify([...before]) !== JSON.stringify([...references]);
  const unresolved = ['unattributed','mismatched',...Object.values(missing)].some(key=>counts[key].objects > 0);
  const status = changed ? 'RETRY_CONCURRENT_CHANGE' : unresolved ? 'INCOMPLETE' :
    counts.pendingLedger.objects ? 'PENDING_DELETION' : 'MATCHED';
  return {status,counts};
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

export async function Storage_Main(mode, env = process.env) {
  if (env.GITHUB_ACTIONS !== 'true' || env.GITHUB_REF !== 'refs/heads/main' ||
      env.GITHUB_EVENT_NAME !== 'workflow_dispatch' || !['check-gateway','stage','verify','move','cleanup'].includes(mode)) Storage_Error('RUN_FROM_MAIN_MANUAL_WORKFLOW');
  const primary = { url:SUPABASE_URL, key:env.SUPABASE_SERVICE_ROLE_KEY?.trim() };
  if (env.SUPABASE_URL?.trim().replace(/\/$/,'') !== primary.url ||
      !Storage_IsServerKey(primary.key,new URL(primary.url).hostname.split('.')[0])) Storage_Error('CHECK_PINNED_PROJECTS_AND_KEYS');
  if (mode === 'check-gateway') {
    // Check one small registry read and the existing signed Pages challenge only.
    await Storage_Query(primary, 'community_storage_projects?select=id&limit=1');
    await Storage_ConfirmGateway(primary);
    console.log('PAGES_PRIMARY_KEY_MATCHED');
    return;
  }
  const destination = { url:Storage_ProjectURL(destinationRef), key:env.MEDIA_SUPABASE_SERVICE_ROLE_KEY?.trim() };
  if (env.MEDIA_SUPABASE_URL?.trim().replace(/\/$/,'') !== destination.url ||
      !Storage_IsServerKey(destination.key,destinationRef)) Storage_Error('CHECK_PINNED_PROJECTS_AND_KEYS');
  if (mode === 'stage') {
    const { count, bytes } = await Storage_Stage(primary,destination);
    console.log('Staged and SHA-256 verified registered originals:', count, 'objects,', bytes, 'bytes.');
    return;
  }
  if (mode === 'verify') {
    const result = await Storage_Verify(primary,destination);
    console.log('Current destination metadata reconciliation:', JSON.stringify(result));
    if (result.status !== 'MATCHED') process.exitCode = 2;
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
