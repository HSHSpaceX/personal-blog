import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { onRequest } from '../functions/api/community-sync.js';
import { GITHUB_OWNER, GITHUB_REPO, SITE_BASE_URL, SUPABASE_URL } from '../site.config.mjs';

const origin = new URL(SITE_BASE_URL).origin;
const route = '/api/community-sync';
const token = 'header.payload.signature';
const env = { COMMUNITY_SYNC_GITHUB_TOKEN: 'server-fixture-only' };
const authUrl = `${SUPABASE_URL}/rest/v1/rpc/is_admin`;
const dispatchUrl = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/actions/workflows/sync-community-public.yml/dispatches`;

function Sync_Request({ method = 'POST', requestOrigin = origin, siteOrigin = origin, authorization, body } = {}) {
  const headers = { Origin: requestOrigin };
  if (authorization) headers.Authorization = authorization;
  return new Request(siteOrigin + route, { method, headers, body });
}

test('Pages routes only sync API traffic to the Worker and keeps the button in the admin-only settings panel', async () => {
  const [routeFile, account, workflow] = await Promise.all([
    readFile(new URL('../_routes.json', import.meta.url), 'utf8'),
    readFile(new URL('../account.html', import.meta.url), 'utf8'),
    readFile(new URL('../.github/workflows/sync-community-public.yml', import.meta.url), 'utf8')
  ]);
  assert.deepEqual(JSON.parse(routeFile), { version: 1, include: [route], exclude: [] });
  const panel = account.match(/<section\b[^>]*\bid="site-settings"[^>]*>[\s\S]*?<\/section>/)?.[0] || '';
  assert.match(panel, /data-admin-panel="true"/);
  assert.match(panel, /<button[^>]*\bid="siteSyncTrigger"[^>]*\bdisabled/);
  assert.match(account, /<script src="js\/site-sync\.js(?:\?[^"<>]+)?"><\/script>/);
  assert.match(workflow, /^  workflow_dispatch:\s*$/m);
});

test('site sync route accepts only a same-origin authenticated POST before calling Supabase', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { assert.fail('unexpected outbound request'); });
  const get = await onRequest({ request: Sync_Request({ method: 'GET' }), env });
  assert.equal(get.status, 405);
  assert.equal(get.headers.get('Allow'), 'POST');
  for (const options of [
    { requestOrigin: 'https://different.invalid' },
    { siteOrigin: 'https://preview.hsh-personal-blog.pages.dev' }
  ]) {
    const response = await onRequest({ request: Sync_Request({ ...options, authorization: 'Bearer ' + token }), env });
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { code: 'origin_forbidden' });
  }
  const guest = await onRequest({ request: Sync_Request(), env });
  assert.equal(guest.status, 401);
  assert.equal(guest.headers.get('Cache-Control'), 'no-store');
  assert.equal(guest.headers.has('Access-Control-Allow-Origin'), false);
  assert.equal(fetch.mock.callCount(), 0);
});

test('site sync requires a verified administrator and a server-side configuration before GitHub', async t => {
  const request = () => Sync_Request({ authorization: 'Bearer ' + token });
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(String(url), authUrl);
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'manual');
    assert.equal(options.headers.Authorization, 'Bearer ' + token);
    assert.equal(options.body, '{}');
    return Response.json(false);
  });
  const ordinary = await onRequest({ request: request(), env });
  assert.equal(ordinary.status, 403);
  assert.deepEqual(await ordinary.json(), { code: 'admin_required' });
  fetch.mock.mockImplementation(async () => new Response(null, { status: 401 }));
  const expired = await onRequest({ request: request(), env });
  assert.equal(expired.status, 401);
  fetch.mock.mockImplementation(async () => Response.json(true));
  const unconfigured = await onRequest({ request: request(), env: {} });
  assert.equal(unconfigured.status, 503);
  assert.deepEqual(await unconfigured.json(), { code: 'sync_not_configured' });
  fetch.mock.mockImplementation(async () => Response.redirect('https://different.invalid', 307));
  const redirected = await onRequest({ request: request(), env });
  assert.equal(redirected.status, 503);
  assert.deepEqual(await redirected.json(), { code: 'authorization_unavailable' });
  assert.equal(fetch.mock.callCount(), 4);
});

test('site sync dispatches only the existing main workflow and validates GitHub acceptance', async t => {
  const request = () => Sync_Request({
    authorization: 'Bearer ' + token,
    body: JSON.stringify({ ref: 'other-branch', workflow: 'https://different.invalid', auth: 'admin' })
  });
  const captured = [];
  const mockGitHub = t.mock.fn(async () => Response.json({ workflow_run_id: 123, html_url: 'https://different.invalid' }));
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    captured.push(String(url));
    if (String(url) === authUrl) return Response.json(true);
    assert.equal(String(url), dispatchUrl);
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'manual');
    assert.equal(options.headers.Authorization, 'Bearer ' + env.COMMUNITY_SYNC_GITHUB_TOKEN);
    assert.equal(options.headers['X-GitHub-Api-Version'], '2026-03-10');
    assert.deepEqual(JSON.parse(options.body), { ref: 'main' });
    return mockGitHub();
  });
  const queued = await onRequest({ request: request(), env });
  assert.equal(queued.status, 202);
  assert.deepEqual(await queued.json(), {
    runId: '123', workflowUrl: `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/actions/runs/123`
  });
  assert.deepEqual(captured, [authUrl, dispatchUrl]);

  mockGitHub.mock.mockImplementation(async () => new Response(null, { status: 204 }));
  const accepted = await onRequest({ request: request(), env });
  assert.equal(accepted.status, 202);
  assert.equal((await accepted.json()).runId, null);

  mockGitHub.mock.mockImplementation(async () => new Response(env.COMMUNITY_SYNC_GITHUB_TOKEN, { status: 403 }));
  const rejected = await onRequest({ request: request(), env });
  assert.equal(rejected.status, 502);
  assert.deepEqual(await rejected.json(), { code: 'dispatch_rejected' });

  mockGitHub.mock.mockImplementation(async () => Response.redirect('https://different.invalid', 307));
  const redirected = await onRequest({ request: request(), env });
  assert.equal(redirected.status, 502);
  assert.deepEqual(await redirected.json(), { code: 'dispatch_rejected' });

  mockGitHub.mock.mockImplementation(async () => { throw new Error(env.COMMUNITY_SYNC_GITHUB_TOKEN); });
  const timeout = await onRequest({ request: request(), env });
  assert.equal(timeout.status, 502);
  assert.deepEqual(await timeout.json(), { code: 'dispatch_unconfirmed' });
  assert.equal(mockGitHub.mock.callCount(), 5);
});

test('site settings button submits once and clears a late result on administrator demotion', {
  skip: !process.env.COMMUNITY_DOM_MODULE
}, async () => {
  const { JSDOM } = await import(process.env.COMMUNITY_DOM_MODULE);
  const html = await readFile(new URL('../account.html', import.meta.url), 'utf8');
  const js = await readFile(new URL('../js/site-sync.js', import.meta.url), 'utf8');
  const dom = new JSDOM(html, { url: `${origin}/account#site-settings`, runScripts: 'outside-only' });
  try {
    const { window } = dom;
    const document = window.document;
    const button = document.getElementById('siteSyncTrigger');
    const status = document.getElementById('siteSyncStatus');
    const link = document.getElementById('siteSyncRuns');
    const user = { id: 'test-admin' };
    let admin = false;
    const calls = [];
    let finish;
    window.BlogAuth = {
      user: () => user,
      isAdmin: () => admin,
      client: () => ({ auth: { getSession: async () => ({ data: { session: { user, access_token: token } } }) } })
    };
    window.fetch = (url, options) => {
      calls.push({ url, options });
      return new Promise(resolve => { finish = resolve; });
    };
    window.eval(js);
    assert.equal(button.disabled, true);
    button.click();
    assert.equal(calls.length, 0);

    admin = true;
    document.dispatchEvent(new window.Event('blog-auth-change'));
    button.click();
    button.click();
    await setImmediate();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, route);
    assert.equal(calls[0].options.headers.Authorization, 'Bearer ' + token);
    finish(new Response(JSON.stringify({ runId: '123' }), { status: 202 }));
    await setImmediate();
    assert.equal(link.hidden, false);
    assert.equal(link.href, `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/actions/runs/123`);
    assert.match(status.textContent, /GitHub 已接受/);

    button.click();
    await setImmediate();
    admin = false;
    document.dispatchEvent(new window.Event('blog-auth-change'));
    finish(new Response(JSON.stringify({ runId: '456' }), { status: 202 }));
    await setImmediate();
    assert.equal(button.disabled, true);
    assert.equal(link.hidden, true);
    assert.equal(status.textContent, '');
  } finally {
    dom.window.close();
  }
});
