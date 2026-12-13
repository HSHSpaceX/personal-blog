import { GITHUB_OWNER, SITE_BASE_URL, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from '../../site.config.mjs';
import { StorageError, Storage_Fetch, Storage_Headers, Storage_IsServerKey, Storage_LoadProjects, Storage_ProjectURL, Storage_ReadinessProof, Storage_SealKey, Storage_SelectProject } from '../../lib/community-storage.mjs';

const canonical = new URL(SITE_BASE_URL).origin;
const allowedOrigins = new Set([canonical, 'https://' + GITHUB_OWNER.toLowerCase() + '.github.io']);
const kinds = ['community-assets', 'published-media'];
const extensions = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'video/mp4': 'mp4', 'application/pdf': 'pdf', 'text/plain': 'txt' };
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const limit = 30000000;

function Storage_Reject(status, code) { throw new StorageError(status, code); }
function Storage_JSON(value) { return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) }; }
function Storage_Call(project, path, options = {}) {
  return Storage_Fetch(project.url + path, { ...options, headers: { ...Storage_Headers(project.key), ...options.headers }, signal: AbortSignal.timeout(60000) });
}
async function Storage_RPC(project, name, args, authorization) {
  const options = Storage_JSON(args);
  if (authorization) options.headers.Authorization = authorization;
  const res = await Storage_Call(project, '/rest/v1/rpc/' + name, options);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    if (body.message === 'STORAGE_QUOTA_EXCEEDED') Storage_Reject(413, 'quota_exceeded');
    if (body.code === '23503') Storage_Reject(409, 'asset_referenced');
    if (body.code === '42501') Storage_Reject(403, 'asset_unavailable');
    Storage_Reject(503, 'storage_unavailable');
  }
  return res.status === 204 ? null : res.json();
}
async function Storage_ReadBody(request, max, exact = false) {
  if (!request.body) Storage_Reject(400, 'invalid_request');
  const reader = request.body.getReader();
  const bytes = new Uint8Array(max);
  // This bounds the client read well inside the database's two-hour recovery
  // lease; a stalled upload must never resume with a reclaimed reservation.
  const readLimit = 10 * 60 * 1000;
  const deadline = Date.now() + readLimit;
  const timer = AbortSignal.timeout(readLimit);
  const cancel = () => { reader.cancel().catch(() => {}); };
  timer.addEventListener('abort', cancel, { once:true });
  let offset = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (timer.aborted || Date.now() >= deadline) {
        cancel();
        Storage_Reject(408, 'upload_timed_out');
      }
      if (done) break;
      if (offset + value.byteLength > max) {
        cancel();
        Storage_Reject(400, 'invalid_request');
      }
      bytes.set(value, offset);
      offset += value.byteLength;
    }
  } finally {
    timer.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
  if (exact && offset !== max) Storage_Reject(400, 'invalid_request');
  return bytes.subarray(0, offset);
}

function Storage_ObjectPath(path) { return path.split('/').map(encodeURIComponent).join('/'); }
function Storage_CheckOriginal(path, owner) {
  const [prefix, name, extra] = typeof path === 'string' ? path.split('/') : [];
  if (!uuid.test(prefix) || prefix !== owner || extra !== undefined || !/^[a-f0-9-]{36}\.(?:jpe?g|png|webp|pdf|mp4|txt)$/i.test(name)) Storage_Reject(409, 'asset_unavailable');
}
function Storage_CheckArchive(path, id, mime) {
  const prefix = 'publication-archive/' + id + '.';
  if (!Object.hasOwn(extensions, mime) || (path !== prefix + extensions[mime] && !(mime === 'image/jpeg' && path === prefix + 'jpeg'))) Storage_Reject(409, 'asset_unavailable');
}
async function Storage_Remove(project, path) {
  const options = Storage_JSON({ prefixes: [path] });
  const res = await Storage_Call(project, '/storage/v1/object/community-assets', { ...options, method: 'DELETE' });
  if (!res.ok) Storage_Reject(503, 'storage_unavailable');
}

async function Storage_Upload(ctx) {
  const { request, actor, primary, projects } = ctx;
  const mime = (request.headers.get('Content-Type') || '').split(';')[0].trim();
  const name = new URL(request.url).searchParams.get('name') || '';
  const size = Number(request.headers.get('Content-Length') ?? request.headers.get('X-Upload-Size'));
  if (!Number.isSafeInteger(size) || size < 1 || !Object.hasOwn(extensions, mime) ||
    !name.trim() || name.length > 255 || /[.].*[.]|[\\/\x00-\x1f\x7f]/.test(name) ||
    !new RegExp('^[^.]+\\.' + (mime === 'image/jpeg' ? 'jpe?g' : extensions[mime]) + '$', 'i').test(name)) Storage_Reject(400, 'invalid_upload');
  if (size > limit) Storage_Reject(413, 'quota_exceeded');
  const target = Storage_SelectProject(projects, primary, kinds[0]);
  // A browser can disappear after the database has detached a library row. Such
  // rows are no longer displayed, but can still be finalized by the same owner.
  const pending = await Storage_Call(primary, '/rest/v1/community_remote_asset_deletes?select=asset_id&owner_id=eq.' + actor + '&limit=2');
  if (pending.ok) {
    for (const deletion of await pending.json()) {
      try { await Storage_Delete(ctx, deletion.asset_id); }
      catch { /* Keep the intent and quota charge during a provider outage. */ }
    }
  }
  const stale = await Storage_RPC(primary, 'community_storage_recover_uploads', { p_owner: actor });
  for (const row of stale) {
    try {
      Storage_CheckOriginal(row.object_path, actor);
      await Storage_Remove(Storage_SelectProject(projects, primary, kinds[0], row.storage_project_id), row.object_path);
      await Storage_RPC(primary, 'community_storage_cancel', { p_reservation: row.reservation_id });
    } catch { /* An unreachable project stays charged and is retried after the recovery lease. */ }
  }
  const path = actor + '/' + crypto.randomUUID() + '.' + extensions[mime];
  const reservation = await Storage_RPC(primary, 'community_storage_reserve', {
    p_owner: actor, p_project: target.id, p_path: path, p_name: name, p_mime: mime, p_size: size
  });
  let bytes;
  try { bytes = await Storage_ReadBody(request, size, true); }
  catch (error) { await Storage_RPC(primary, 'community_storage_cancel', { p_reservation: reservation }); throw error; }
  const uploaded = await Storage_Call(target, '/storage/v1/object/community-assets/' + path, {
    method: 'POST', headers: { 'Content-Type': mime, 'x-upsert': 'false' }, body: bytes
  });
  // After an ambiguous result only the leased recovery may release the reservation.
  if (!uploaded.ok) {
    if ([400,401,403,413,415].includes(uploaded.status)) {
      // An empty/failed DELETE never frees space by itself: the provider must accept it.
      await Storage_Remove(target,path);
      await Storage_RPC(primary, 'community_storage_cancel', { p_reservation: reservation });
    }
    Storage_Reject(503, 'upload_unconfirmed');
  }
  const args = { p_reservation: reservation };
  let id;
  try { id = await Storage_RPC(primary, 'community_storage_finalize', args); }
  catch (error) {
    if (error.status === 402) throw error;
    id = await Storage_RPC(primary, 'community_storage_finalize', args);
  }
  return { id };
}

async function Storage_Sign(ctx, id) {
  const { publicProject, authorization, primary, projects } = ctx;
  const fields = 'id,owner_id,original_name,mime_type,object_path,storage_project_id,library_removed,archive_project_id,publication_archive_path';
  const res = await Storage_Call(publicProject, '/rest/v1/user_assets?select=' + fields + '&id=eq.' + id, { headers: { Authorization: authorization } });
  if (!res.ok) Storage_Reject(503, 'storage_unavailable');
  const [asset] = await res.json();
  if (!asset) Storage_Reject(404, 'asset_unavailable');
  const path = asset.library_removed ? asset.publication_archive_path : asset.object_path;
  if (asset.library_removed) Storage_CheckArchive(path, id, asset.mime_type);
  else Storage_CheckOriginal(path, asset.owner_id);
  const target = Storage_SelectProject(projects, primary, kinds[0], asset.library_removed ? asset.archive_project_id : asset.storage_project_id);
  const expected = '/object/sign/community-assets/' + Storage_ObjectPath(path);
  const expiresAt = Date.now() + 60000;
  const signed = await Storage_Call(target, '/storage/v1' + expected, Storage_JSON({ expiresIn: 60 }));
  if (!signed.ok) Storage_Reject(503, 'storage_unavailable');
  const { signedURL } = await signed.json();
  if (typeof signedURL !== 'string' || !signedURL.startsWith(expected + '?token=')) Storage_Reject(503, 'storage_unavailable');
  return { asset: { id, original_name: asset.original_name, mime_type: asset.mime_type }, url: target.url + '/storage/v1' + signedURL, expiresAt };
}

async function Storage_Delete(ctx, id) {
  const { primary, projects, publicProject, authorization, actor } = ctx;
  const plan = await Storage_RPC(publicProject, 'community_asset_delete_plan', { p_asset_id: id }, authorization);
  Storage_CheckOriginal(plan.object_path, actor);
  const project = Storage_SelectProject(projects, primary, kinds[0], plan.storage_project_id);
  if (plan.archive_path) {
    Storage_CheckArchive(plan.archive_path, id, plan.mime_type);
    // Same-bucket copy stays inside the storage provider and survives a retry after original removal.
    const infoPath = '/storage/v1/object/info/community-assets/' + Storage_ObjectPath(plan.archive_path);
    let info = await Storage_Call(project, infoPath);
    if (!info.ok) {
      await Storage_Call(project, '/storage/v1/object/copy', Storage_JSON({ bucketId: kinds[0], sourceKey: plan.object_path, destinationKey: plan.archive_path }));
      info = await Storage_Call(project, infoPath);
    }
    if (!info.ok) Storage_Reject(503, 'archive_unconfirmed');
    const object = await info.json();
    if (Number(object.size) !== Number(plan.size_bytes) || object.content_type !== plan.mime_type) Storage_Reject(409, 'archive_unconfirmed');
  }
  const args = { p_owner_id: actor, p_asset_id: id };
  await Storage_RPC(primary, 'community_prepare_library_removal', { ...args, p_archive_path: plan.archive_path, p_expected_project: plan.storage_project_id });
  await Storage_Remove(project, plan.object_path);
  await Storage_RPC(primary, 'community_finish_remote_asset_delete', args);
  return { deleted: true };
}

export async function Storage_EnsureBucket(project, kind) {
  let res = await Storage_Call(project, '/storage/v1/bucket/' + kind);
  if (!res.ok) {
    if (res.status === 429 || res.status >= 500) Storage_Reject(503, 'storage_unavailable');
    const detail = await res.json().catch(() => ({}));
    if (!(res.status === 404 || (res.status === 400 && /bucket not found/i.test(detail.message)))) Storage_Reject(400, 'project_key_rejected');
    const created = await Storage_Call(project, '/storage/v1/bucket', Storage_JSON({
      id: kind, name: kind, public: kind === 'published-media', allowed_mime_types: Object.keys(extensions)
    }));
    if (!created.ok && created.status !== 409) Storage_Reject(400, 'bucket_unavailable');
    res = await Storage_Call(project, '/storage/v1/bucket/' + kind);
  }
  if (!res.ok) Storage_Reject(400, 'bucket_unavailable');
  const bucket = await res.json();
  if (bucket.id !== kind || bucket.public !== (kind === 'published-media') ||
      (kind === 'community-assets' && bucket.versioning_status && bucket.versioning_status !== 'DISABLED')) Storage_Reject(409, 'bucket_visibility');
}

export async function Storage_Register(primary, data) {
  const { kind, projectRef, secret } = data;
  if (!kinds.includes(kind) || !/^[a-z0-9]{20}$/.test(projectRef) || !Storage_IsServerKey(secret, projectRef)) Storage_Reject(400, 'invalid_project');
  const url = Storage_ProjectURL(projectRef);
  if (url === primary.url) Storage_Reject(400, 'primary_already_registered');
  await Storage_EnsureBucket({ url, key: secret }, kind);
  const sealed = await Storage_SealKey(primary.key, projectRef, kind, secret);
  const id = await Storage_RPC(primary, 'community_storage_set_project', { p_kind: kind, p_ref: projectRef, p_sealed_key: sealed });
  if (kind === 'community-assets') await Storage_RPC(primary, 'community_storage_enable_gateway', {});
  return { id, kind, projectRef, active: true };
}

async function Storage_Measure(project, kind) {
  // Read object metadata only. A truncated scan must not be reported as actual usage.
  let usedBytes = 0, objectCount = 0, cursor;
  for (;;) {
    const res = await Storage_Call(project, '/storage/v1/object/list-v2/' + kind, Storage_JSON({ prefix: '', limit: 1000, cursor, with_delimiter: false }));
    if (!res.ok) throw Error('usage_unavailable');
    const rows = await res.json();
    if (!Array.isArray(rows.objects) || rows.folders?.length || typeof rows.hasNext !== 'boolean') throw Error('usage_unavailable');
    for (const row of rows.objects) {
      const size = Number(row.metadata?.size);
      if (row.metadata?.size == null || !Number.isSafeInteger(size) || size < 0) throw Error('size_unavailable');
      usedBytes += size;
      objectCount++;
    }
    if (!rows.hasNext) break;
    if (!rows.nextCursor || rows.nextCursor === cursor) throw Error('usage_unavailable');
    cursor = rows.nextCursor;
  }
  return { usedBytes, objectCount, checkedAt: new Date().toISOString() };
}
async function Storage_Projects(primary, projects) {
  const rows = kinds.map(kind => {
    const fallback = !projects.some(row => row.kind === kind && row.active);
    return { ...primary, kind, active: kind === 'community-assets' && fallback, legacyRoute: kind === 'published-media' && fallback };
  }).concat(projects);
  return { projects: await Promise.all(rows.map(async row => {
    const result = { id: row.id, kind: row.kind, projectRef: row.projectRef, active: row.active, legacyRoute: !!row.legacyRoute };
    try { return { ...result, ...await Storage_Measure(row, row.kind) }; }
    catch (error) {
      return { ...result, usedBytes: null, objectCount: null, checkedAt: null,
        error: error.status === 402 ? 'provider_restricted' : 'usage_unavailable' };
    }
  })) };
}

export async function onRequest({ request, env }) {
  const origin = request.headers.get('Origin');
  const cors = { 'Cache-Control': 'no-store', Vary: 'Origin' };
  const reply = (status, body, more = {}) => Response.json(body, { status, headers: { ...cors, ...more } });
  if (new URL(request.url).origin !== canonical || !allowedOrigins.has(origin)) return reply(403, { code: 'origin_forbidden' });
  cors['Access-Control-Allow-Origin'] = origin;
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: {
    ...cors, 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Upload-Size'
  } });
  if (request.method !== 'POST') return reply(405, { code: 'method_not_allowed' }, { Allow: 'POST, OPTIONS' });
  const key = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (new URL(request.url).searchParams.has('readiness')) {
    const nonce = new URL(request.url).searchParams.get('readiness');
    const proof = request.headers.get('X-Storage-Probe');
    if (!key || !/^[0-9a-f-]{36}$/.test(nonce) || !proof || await Storage_ReadinessProof(key, nonce, 'probe') !== proof)
      return reply(403, { code: 'probe_unavailable' });
    return reply(200, { proof: await Storage_ReadinessProof(key, nonce, 'ready') });
  }
  const authorization = request.headers.get('Authorization') || '';
  if (!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(authorization)) return reply(401, { code: 'session_required' });
  if (!key) return reply(503, { code: 'storage_not_configured' });
  const publicProject = { url: SUPABASE_URL, key: SUPABASE_PUBLISHABLE_KEY };
  const primary = { url: SUPABASE_URL, key, id: null, projectRef: new URL(SUPABASE_URL).hostname.split('.')[0] };
  let failureCode = 'storage_unavailable';
  try {
    const user = await Storage_Call(publicProject, '/auth/v1/user', { headers: { Authorization: authorization } });
    if (!user.ok) {
      const invalid = user.status === 401 || user.status === 403;
      return invalid ? reply(401, { code: 'session_required' }) : reply(503, { code: 'storage_unavailable' });
    }
    const actor = (await user.json()).id;
    if (!uuid.test(actor)) return reply(401, { code: 'session_required' });
    const upload = new URL(request.url).searchParams.get('action') === 'upload';
    let data = {};
    if (!upload) {
      try { data = JSON.parse(new TextDecoder().decode(await Storage_ReadBody(request, 6000))) || {}; }
      catch { Storage_Reject(400, 'invalid_request'); }
    }
    if (data.action === 'register' || data.action === 'projects') {
      failureCode = 'admin_check_unavailable';
      if (origin !== canonical || await Storage_RPC(publicProject, 'is_admin', {}, authorization) !== true) Storage_Reject(403, 'admin_required');
      failureCode = 'storage_registry_unavailable';
      // Check access to existing routes before attempting any bucket or key changes.
      const { projects } = await Storage_LoadProjects(SUPABASE_URL, key);
      if (data.action === 'projects') return reply(200, await Storage_Projects(primary, projects));
      failureCode = 'storage_unavailable';
      return reply(200, await Storage_Register(primary, data));
    }
    if (data.action === 'target') return reply(200, { remote: true });
    if (!upload && !['sign','delete'].includes(data.action)) Storage_Reject(400, 'invalid_request');
    if (['sign','delete'].includes(data.action) && !uuid.test(data.id)) Storage_Reject(400, 'invalid_request');
    const { projects } = await Storage_LoadProjects(SUPABASE_URL, key);
    const ctx = { request, publicProject, authorization, primary, projects, actor };
    if (upload) return reply(200, await Storage_Upload(ctx));
    if (data.action === 'sign') return reply(200, await Storage_Sign(ctx, data.id));
    return reply(200, await Storage_Delete(ctx, data.id));
  } catch (error) {
    if (error instanceof StorageError && error.message !== 'storage_unavailable') {
      if (error.message.startsWith('registry_') && failureCode !== 'storage_registry_unavailable') {
        return reply(503, { code: 'storage_unavailable' });
      }
      return reply(error.status, { code: error.message });
    }
    return reply(503, { code: failureCode });
  }
}
