import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { onRequest } from '../functions/api/storage-usage.js';
import { SITE_BASE_URL, SUPABASE_URL } from '../site.config.mjs';

const origin = new URL(SITE_BASE_URL).origin;
const route = '/api/storage-usage';
const token = 'header.payload.signature';
const authUrl = SUPABASE_URL + '/rest/v1/rpc/is_admin';

function Req({ method = 'POST', requestOrigin = origin, siteOrigin = origin, authorization } = {}) {
  const headers = { Origin: requestOrigin };
  if (authorization) headers.Authorization = authorization;
  const init = { method, headers };
  if (method !== 'GET' && method !== 'HEAD') init.body = '{}';
  return new Request(siteOrigin + route, init);
}
const file = (name, size, mime) => ({ name, id: 'id-' + name, metadata: { size, mimetype: mime } });

test('storage-usage route is registered in _routes.json', async () => {
  const routes = JSON.parse(await readFile(new URL('../_routes.json', import.meta.url), 'utf8'));
  assert.ok(routes.include.includes('/api/storage-usage'));
});

test('storage-usage enforces method, origin and session guards', async () => {
  assert.equal((await onRequest({ request: Req({ method: 'GET' }), env: {} })).status, 405);
  assert.equal((await onRequest({ request: Req({ requestOrigin: 'https://evil.example' }), env: {} })).status, 403);
  assert.equal((await onRequest({ request: Req(), env: {} })).status, 401);
});

test('storage-usage returns storage_not_configured when no keys are set', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (String(url) === authUrl) return Response.json(true);
    throw new Error('must not query storage when unconfigured: ' + url);
  });
  const res = await onRequest({ request: Req({ authorization: 'Bearer ' + token }), env: {} });
  assert.equal(res.status, 503);
  assert.equal((await res.json()).code, 'storage_not_configured');
});

test('storage-usage rejects non-admins before querying storage', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (String(url) === authUrl) return Response.json(false);
    throw new Error('must not query storage for non-admin');
  });
  const res = await onRequest({ request: Req({ authorization: 'Bearer ' + token }), env: { SUPABASE_SERVICE_ROLE_KEY: 'k' } });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).code, 'admin_required');
});

test('storage-usage returns live aggregated usage for a configured admin', async (t) => {
  const queried = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    const u = String(url);
    if (u === authUrl) return Response.json(true);
    const m = u.match(/\/storage\/v1\/object\/list\/([^/]+)/);
    assert.ok(m, 'storage list url: ' + u);
    queried.push(m[1]);
    return Response.json(m[1] === 'community-assets' ? [file('u/a.png', 2000, 'image/png'), file('u/b.jpg', 3000, 'image/jpeg')] : []);
  });
  const res = await onRequest({ request: Req({ authorization: 'Bearer ' + token }), env: { SUPABASE_SERVICE_ROLE_KEY: 'mainkey' } });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.live, true);
  assert.equal(data.projects.length, 1);
  assert.equal(data.projects[0].role, 'main');
  assert.equal(data.projects[0].total_bytes, 5000);
  assert.equal(data.projects[0].object_count, 2);
  assert.equal(data.projects[0].buckets.find(b => b.name === 'community-assets').bytes, 5000);
  assert.deepEqual(queried.slice(0, 4).sort(), ['avatars', 'community-assets', 'dm-media', 'published-media']);
});

test('storage-usage pairs media URL+key and skips unpaired or invalid media entries', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url) => {
    const u = String(url);
    if (u === authUrl) return Response.json(true);
    if (u.includes('med2.supabase.co')) return Response.json([file('community/x/y/z.png', 700, 'image/png')]);
    return Response.json([]);
  });
  const res = await onRequest({
    request: Req({ authorization: 'Bearer ' + token }),
    env: {
      SUPABASE_SERVICE_ROLE_KEY: 'mainkey',
      MEDIA_SUPABASE_URL: 'https://med1.supabase.co', /* key missing -> skipped */
      MEDIA_SUPABASE_URL_2: 'https://med2.supabase.co', MEDIA_SUPABASE_SERVICE_ROLE_KEY_2: 'k2',
      MEDIA_SUPABASE_URL_3: 'http://insecure.example', MEDIA_SUPABASE_SERVICE_ROLE_KEY_3: 'k3' /* http -> skipped */
    }
  });
  const data = await res.json();
  const refs = data.projects.map(p => p.ref);
  assert.ok(refs.includes('med2.supabase.co'.split('.')[0]) || data.projects.some(p => p.role === 'media'), 'paired media project included');
  assert.equal(data.projects.filter(p => p.role === 'media').length, 1, 'only the paired+valid media project is queried');
  assert.equal(data.projects.find(p => p.role === 'media').total_bytes, 700);
});
