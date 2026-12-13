// Shared only by Pages Functions and the publication / migration operators.
const projectRef = /^[a-z0-9]{20}$/;
const kinds = new Set(['community-assets', 'published-media']);
const encoder = new TextEncoder();

export class StorageError extends Error {
  constructor(status, code) { super(code); this.status = status; }
}

// Older Pages runtimes reject redirect: 'error' before sending a request.
// Never forward the user's token or a project key to a redirect destination.
export async function Storage_Fetch(url, options, fetchImpl = fetch) {
  const response = await fetchImpl(url, { ...options, redirect: 'manual' });
  if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
    throw new StorageError(503, 'storage_unavailable');
  }
  if (response.status === 402) throw new StorageError(402, 'provider_restricted');
  return response;
}

export function Storage_ProjectURL(ref) {
  if (typeof ref !== 'string' || !projectRef.test(ref)) throw Error('invalid_project');
  return 'https://' + ref + '.supabase.co';
}

export function Storage_Headers(key) {
  // Supabase secret keys are server-only. Identify this service explicitly
  // when a Pages subrequest originates from an administrator's browser.
  if (key.startsWith('sb_secret_')) return { apikey: key, 'User-Agent': 'hsh-personal-blog-storage/1.0' };
  return key.startsWith('sb_') ? { apikey: key } : { apikey: key, Authorization: 'Bearer ' + key };
}

export function Storage_IsServerKey(secret, ref) {
  if (typeof secret !== 'string' || secret.length > 2048) return false;
  if (/^sb_secret_[A-Za-z0-9_-]{20,200}$/.test(secret)) return true;
  try {
    const parts = secret.split('.');
    if (parts.length !== 3 || !parts.every(part => /^[A-Za-z0-9_-]+$/.test(part))) return false;
    const claim = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
    return claim.role === 'service_role' && claim.ref === ref;
  } catch { return false; }
}

// Bind each credential to its project and bucket role, including during a key rotation.
async function Storage_Cipher(serviceKey, ref, kind) {
  Storage_ProjectURL(ref);
  if (!kinds.has(kind) || !serviceKey) throw Error('invalid_project');
  const material = await crypto.subtle.importKey('raw', encoder.encode(serviceKey), 'HKDF', false, ['deriveKey']);
  const context = encoder.encode(kind + '/' + ref);
  const key = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: encoder.encode('community-storage-registry-v1'), info: context }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  return { key, context };
}

export async function Storage_SealKey(serviceKey, ref, kind, secret) {
  const { key, context } = await Storage_Cipher(serviceKey, ref, kind);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: context }, key, encoder.encode(secret));
  return btoa(String.fromCharCode(...iv, ...new Uint8Array(cipher)));
}

async function Storage_OpenKey(serviceKey, row) {
  const { key, context } = await Storage_Cipher(serviceKey, row.project_ref, row.kind);
  const sealed = Uint8Array.from(atob(row.sealed_key), char => char.charCodeAt(0));
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: sealed.slice(0, 12), additionalData: context }, key, sealed.slice(12));
  return new TextDecoder().decode(plain);
}

export async function Storage_LoadProjects(url, key, fetchImpl = fetch) {
  const response = await Storage_Fetch(new URL('/rest/v1/community_storage_projects?select=id,kind,project_ref,active,sealed_key&order=kind,project_ref', url), {
    headers: Storage_Headers(key), signal: AbortSignal.timeout(15000)
  }, fetchImpl);
  if (response.status === 401 || response.status === 403) throw new StorageError(503, 'registry_access_denied');
  if (response.status === 404) throw new StorageError(503, 'registry_not_found');
  if (!response.ok) throw new StorageError(503, 'storage_registry_unavailable');
  const rows = await response.json();
  if (!Array.isArray(rows)) throw new StorageError(503, 'storage_registry_unavailable');
  const projects = await Promise.all(rows.map(async row => {
    try {
      return {
        id: row.id, kind: row.kind, projectRef: row.project_ref, active: row.active,
        url: Storage_ProjectURL(row.project_ref), key: await Storage_OpenKey(key, row)
      };
    } catch { throw new StorageError(503, 'registry_key_unavailable'); }
  }));
  return { projects };
}

export function Storage_SelectProject(projects, primary, kind, id) {
  if (!kinds.has(kind)) throw Error('invalid_project');
  if (id === null) return primary;
  const project = id === undefined
    ? projects.find(row => row.kind === kind && row.active)
    : projects.find(row => row.kind === kind && row.id === id);
  if (!project && id !== undefined) throw Error('storage_registry_unavailable');
  return project || primary;
}

export async function Storage_ReadinessProof(key, nonce, purpose) {
  if (!/^[0-9a-f-]{36}$/.test(nonce) || !['probe','ready'].includes(purpose)) throw Error('invalid_request');
  const signer = await crypto.subtle.importKey('raw', encoder.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const digest = await crypto.subtle.sign('HMAC', signer, encoder.encode('community-storage-readiness-v1/' + purpose + '/' + nonce));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
