import community from '../../../js/community-public.js';
import snapshot from '../../../data/community-public.json' with { type: 'json' };
import { SITE_BASE_URL } from '../../../site.config.mjs';

export function Image_CreateHandler(data) {
  const sources = new Map();
  for (const [source, path] of community.imageRoutes(data)) sources.set(path, source);
  return context => Image_Serve(context, sources);
}

export const onRequest = Image_CreateHandler(snapshot);

function Image_Error(status) {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
}

function Image_Reply(response, method, cached) {
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', 'public, max-age=900');
  headers.set('X-Image-Cache', cached ? 'HIT' : 'MISS');
  return new Response(method === 'HEAD' ? null : response.body, { headers });
}

async function Image_Serve({ request, waitUntil }, sources) {
  if (!['GET', 'HEAD'].includes(request.method)) return Image_Error(405);
  const url = new URL(request.url);
  // Check the current deployment before even looking in the cache. A removed
  // publication or a private path must never be served by an old cache entry.
  const source = sources.get(url.pathname);
  if (!source || url.search || url.origin !== new URL(SITE_BASE_URL).origin) return Image_Error(404);
  const cache = globalThis.caches?.default;
  const key = new Request(url.href);
  const hit = await cache?.match(key).catch(() => null);
  if (hit) return Image_Reply(hit, request.method, true);

  // No cookies, auth headers, signed URLs, or client-provided origins.
  let response;
  try {
    response = await fetch(source, {
      method: request.method, redirect: 'manual', signal: AbortSignal.timeout(15000)
    });
  } catch {
    return Image_Error(502);
  }
  const type = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
  if (response.status !== 200 || !['image/jpeg', 'image/png', 'image/webp'].includes(type)) {
    return Image_Error(response.status === 404 ? 404 : 502);
  }
  const image = new Response(response.body, {
    headers: {
      'Content-Type': type,
      'Cache-Control': 'public, max-age=86400',
      'X-Content-Type-Options': 'nosniff'
    }
  });
  if (request.method === 'GET' && cache) waitUntil(cache.put(key, image.clone()).catch(() => {}));
  return Image_Reply(image, request.method, false);
}
