import { GITHUB_OWNER, GITHUB_REPO, SITE_BASE_URL, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from '../../site.config.mjs';

const SITE_ORIGIN = new URL(SITE_BASE_URL).origin;
const AUTH_CHECK_URL = new URL('/rest/v1/rpc/is_admin', SUPABASE_URL);
const CLAIM_URL = new URL('/rest/v1/rpc/community_claim_sync_request', SUPABASE_URL);
const WORKFLOW_RUNS_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/actions`;
const DISPATCH_URL = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/actions/workflows/sync-community-public.yml/dispatches`;

function Sync_Reply(status, data, headers = {}) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
}

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') return Sync_Reply(405, { code: 'method_not_allowed' }, { Allow: 'POST' });
  if (new URL(request.url).origin !== SITE_ORIGIN || request.headers.get('Origin') !== SITE_ORIGIN) {
    return Sync_Reply(403, { code: 'origin_forbidden' });
  }
  const authorization = request.headers.get('Authorization') || '';
  if (!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/i.test(authorization)) {
    return Sync_Reply(401, { code: 'session_required' });
  }
  const automatic = request.headers.get('X-Community-Sync') === 'automatic';
  const token = env.COMMUNITY_SYNC_GITHUB_TOKEN?.trim();
  if (automatic && !token) return Sync_Reply(503, { code: 'sync_not_configured' });

  // Pages supports manual redirects on older compatibility dates. Never forward either credential to a redirect target.
  try {
    const verified = await fetch(automatic ? CLAIM_URL : AUTH_CHECK_URL, {
      method: 'POST',
      headers: { apikey: SUPABASE_PUBLISHABLE_KEY, Authorization: authorization, 'Content-Type': 'application/json' },
      body: '{}', redirect: 'manual', signal: AbortSignal.timeout(8_000)
    });
    if (verified.status === 401 || verified.status === 403) return Sync_Reply(401, { code: 'session_required' });
    if (!verified.ok) return Sync_Reply(503, { code: 'authorization_unavailable' });
    if (await verified.json() !== true) {
      return automatic ? new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } }) : Sync_Reply(403, { code: 'admin_required' });
    }
  } catch {
    return Sync_Reply(503, { code: 'authorization_unavailable' });
  }

  if (!token) return Sync_Reply(503, { code: 'sync_not_configured' });

  let dispatch;
  try {
    dispatch = await fetch(DISPATCH_URL, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(12_000),
      headers: {
        Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json', 'User-Agent': 'hsh-personal-blog-pages',
        'X-GitHub-Api-Version': '2026-03-10'
      },
      body: JSON.stringify({ ref: 'main' })
    });
  } catch {
    return Sync_Reply(502, { code: 'dispatch_unconfirmed' });
  }
  if (dispatch.status !== 200 && dispatch.status !== 204) {
    return Sync_Reply(502, { code: dispatch.status >= 500 ? 'dispatch_unconfirmed' : 'dispatch_rejected' });
  }

  let runId;
  if (dispatch.status === 200) {
    try {
      const result = await dispatch.json();
      const id = String(result.workflow_run_id);
      if (/^[1-9][0-9]{0,19}$/.test(id)) runId = id;
    } catch { /* The dispatch succeeded even if its response body is unavailable. */ }
  }
  return Sync_Reply(202, {
    runId: runId || null,
    workflowUrl: runId ? `${WORKFLOW_RUNS_URL}/runs/${runId}` : `${WORKFLOW_RUNS_URL}/workflows/sync-community-public.yml`
  });
}
