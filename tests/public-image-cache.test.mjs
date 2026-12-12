import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Image_CreateHandler } from '../functions/api/public-image/[[path]].js';
import { SITE_BASE_URL } from '../site.config.mjs';
import community from '../js/community-public.js';
import publicImages from '../data/public-image-routes.mjs';
import {readFileSync} from 'node:fs';

const id = randomUUID(), revision = randomUUID(), photo = randomUUID(), user = randomUUID();
const project = 'abcdefghijklmnopqrst';
const base = 'https://' + project + '.supabase.co/storage/v1/object/public/';
const path = 'published-media/community/' + id + '/' + revision + '/' + photo + '.png';
const source = base + path;
const avatar = base + 'avatars/' + user + '/avatar-123456.webp';
const url = SITE_BASE_URL + 'api/public-image/' + project + '/' + path;
const data = { items: [{ id, revision_id: revision, author: { avatar_url: avatar },
  assets: [source, source + '?token=private', source.replace('published-media','community-assets'),
    source.replace(revision, randomUUID()), source.replace('.supabase.co/', '.supabase.co.example.org/')]
    .map(url => ({id:photo, mime_type:'image/png', url})) }] };

function Image_TestCache(t) {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'caches');
  const cache = new Map();
  const edge = {
    match: async key => cache.get(key.url)?.clone(),
    put: async (key, response) => { cache.set(key.url, response); }
  };
  Object.defineProperty(globalThis,'caches',{configurable:true,value:{default:edge}});
  t.after(() => {
    if (old) Object.defineProperty(globalThis,'caches',old);
    else delete globalThis.caches;
  });
  return cache;
}

async function Image_Request(handler, target = url, method = 'GET') {
  const request = new Request(target,{method, headers:{Cookie:'session=example',Authorization:'Bearer example'}});
  const tasks = [];
  const response = await handler({request,waitUntil: task => tasks.push(task)});
  await Promise.all(tasks);
  return response;
}

test('the deployed image allowlist matches the current public snapshot exactly',()=>{
  const snapshot = JSON.parse(readFileSync(new URL('../data/community-public.json',import.meta.url),'utf8'));
  assert.deepEqual(publicImages,Array.from(community.imageRoutes(snapshot),([src,route])=>[route,src]));
});

test('shared image cache uses only currently published immutable paths and never forwards credentials',async t=>{
  const cache = Image_TestCache(t);
  const routes = community.imageRoutes(data);
  const handler = Image_CreateHandler(Array.from(routes,([src,route])=>[route,src]));
  assert.deepEqual([...routes.keys()].sort(), [avatar,source].sort());
  const fetch = t.mock.method(globalThis,'fetch',async (target,init)=>{
    assert.equal(target,source);
    assert.equal(init.headers,undefined);
    assert.equal(init.redirect,'manual');
    return new Response('image bytes',{headers:{'Content-Type':'image/png','Set-Cookie':'private=example'}});
  });
  const first = await Image_Request(handler);
  assert.equal(first.status,200);
  assert.equal(first.headers.get('X-Image-Cache'),'MISS');
  assert.equal(first.headers.has('Set-Cookie'),false);
  assert.equal(first.headers.get('Cache-Control'),'public, max-age=900');
  assert.equal(await first.text(),'image bytes');
  assert.equal(cache.get(url).headers.get('Cache-Control'),'public, max-age=86400');
  const next = await Image_Request(handler);
  assert.equal(next.headers.get('X-Image-Cache'),'HIT');
  assert.equal(await next.text(),'image bytes');
  assert.equal((await Image_Request(handler,url,'HEAD')).body,null);
  assert.equal((await Image_Request(handler,url,'POST')).status,405);
  for (const target of [url+'?token=secret',url.replace('published-media','dm-assets'),
    url.replace(revision,randomUUID()),url.replace(SITE_BASE_URL,'https://wrong.example/')]) {
    assert.equal((await Image_Request(handler,target)).status,404);
  }
  assert.equal((await Image_Request(Image_CreateHandler([]))).status,404);
  assert.equal(fetch.mock.callCount(),1);
});

test('redirects, unsafe content types and upstream errors are never cached',async t=>{
  const cache = Image_TestCache(t);
  const handler = Image_CreateHandler(Array.from(community.imageRoutes(data),([src,route])=>[route,src]));
  const responses = [Response.redirect(source), new Response('<svg/>',{headers:{'Content-Type':'image/svg+xml'}}),
    new Response(null,{status:404})];
  t.mock.method(globalThis,'fetch',async ()=>{
    if (responses.length) return responses.shift();
    throw Error('offline');
  });
  for (const status of [502,502,404,502]) {
    const response = await Image_Request(handler);
    assert.equal(response.status,status);
    assert.equal(response.headers.get('Cache-Control'),'no-store');
  }
  assert.equal(cache.size,0);
});
