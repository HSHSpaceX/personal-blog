/* 内容自动翻译代理（2026-12-31）：/api/translate
 * 英文模式下，界面字典没覆盖到的中文内容（文章、动态、评论、简介等）批量提交到这里翻译成英文。
 * 翻译源不使用 Google：
 *   1) 必应翻译（www.bing.com/translator 页面令牌 → /ttranslatev3），连续失败会冷却 10 分钟；
 *   2) 腾讯 TranSmart（transmart.qq.com/api/imt，支持一次多条），作为稳定的备用源；
 *   3) MyMemory（短文本最后兜底）。
 * 全部失败就原样返回输入，前端收到原文不会改动页面；纯英文/数字不会送去翻译。 */

const MAX_TEXTS = 80;
const MAX_CHARS = 3200;
const UPSTREAM_TIMEOUT = 12000;
const CJK_RE = /[\u3400-\u9fff\uf900-\ufaff]/;

const BING_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const TENCENT_KEY = 'browser-chrome-110.0.0-Mac OS-df4bd4c5-a65d-44b2-a40f-42f34f3535f2-1677486696487';

let bingAuth = null;
let bingAuthPromise = null;
let bingCooldownUntil = 0;

function Json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*'
    }
  });
}

function HasCjk(value) {
  return CJK_RE.test(String(value || ''));
}

function DecodeHtml(text) {
  return String(text || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(Number(num)))
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

async function FetchTimed(url, options = {}, ms = UPSTREAM_TIMEOUT) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/* ===== 必应翻译（免密钥网页接口） ===== */
async function FetchBingAuth() {
  const res = await FetchTimed('https://www.bing.com/translator', {
    headers: { 'User-Agent': BING_UA }
  }, 10000);
  if (!res.ok) throw new Error('bing page ' + res.status);
  const html = await res.text();
  const abuse = html.match(/params_AbusePreventionHelper\s*=\s*\[\s*(\d+)\s*,\s*"([^"]+)"\s*,\s*(\d+)\s*\]/);
  const ig = html.match(/IG\s*:\s*"([A-Fa-f0-9]+)"/);
  const iid = html.match(/data-iid\s*=\s*"([^"]+)"/);
  if (!abuse || !ig || !iid) throw new Error('bing auth parse');
  const setCookies = typeof res.headers.getSetCookie === 'function'
    ? res.headers.getSetCookie()
    : [res.headers.get('set-cookie')].filter(Boolean);
  const cookie = setCookies.map((item) => String(item).split(';')[0]).filter(Boolean).join('; ');
  const pageUrl = new URL(res.url || 'https://www.bing.com/translator');
  const host = pageUrl.hostname;
  const endpoint = /(^|\.)bing\.com$/i.test(host) && host !== 'www.bing.com'
    ? 'https://' + host + '/ttranslatev3'
    : 'https://www.bing.com/ttranslatev3';
  const ttl = Math.max(Number(abuse[3]) - 300000, 60000);
  return {
    ig: ig[1],
    iid: iid[1],
    key: abuse[1],
    token: abuse[2],
    endpoint,
    origin: pageUrl.origin,
    cookie,
    expiresAt: Date.now() + ttl
  };
}
async function BingGetAuth(force = false) {
  if (!force && bingAuth && bingAuth.expiresAt > Date.now()) return bingAuth;
  if (bingAuthPromise) return bingAuthPromise;
  bingAuthPromise = FetchBingAuth().then((auth) => {
    bingAuth = auth;
    return auth;
  }).finally(() => { bingAuthPromise = null; });
  return bingAuthPromise;
}

function SplitForBing(text, limit = 900) {
  if (text.length <= limit) return [text];
  const parts = [];
  let rest = text;
  while (rest.length > limit) {
    let cut = -1;
    for (let i = limit; i > Math.floor(limit / 2); i--) {
      if ('。！？；，.!?;,'.indexOf(rest[i - 1]) !== -1) { cut = i; break; }
    }
    if (cut <= 0) cut = limit;
    parts.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  if (rest) parts.push(rest);
  return parts;
}

async function BingOne(text, retry = true) {
  const auth = await BingGetAuth();
  const form = new URLSearchParams({
    fromLang: 'zh-Hans',
    to: 'en',
    text,
    token: auth.token,
    key: auth.key
  });
  const query = new URLSearchParams({ isVertical: '1', IG: auth.ig, IID: auth.iid });
  const url = auth.endpoint + '?' + query.toString();
  const res = await FetchTimed(url, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': BING_UA,
      'Referer': auth.origin + '/translator',
      ...(auth.cookie ? { 'Cookie': auth.cookie } : {})
    },
    body: form.toString()
  }, 10000);
  if (retry && (res.status === 401 || res.status === 302 || res.status === 200)) {
    /* 401 ShowCaptcha / 302 跳到地区站点：重取一次令牌再试 */
    const data = res.status === 200 ? await res.json().catch(() => null) : null;
    if (Array.isArray(data)) {
      const hit = data[0] && data[0].translations && data[0].translations[0] && data[0].translations[0].text;
      if (typeof hit === 'string' && hit.trim()) return DecodeHtml(hit);
    }
    bingAuth = null;
    return BingOne(text, false);
  }
  if (!res.ok) throw new Error('bing ' + res.status);
  const data = await res.json().catch(() => null);
  if (!Array.isArray(data)) throw new Error('bing shape');
  const hit = data[0] && data[0].translations && data[0].translations[0] && data[0].translations[0].text;
  if (typeof hit !== 'string' || !hit.trim()) throw new Error('bing empty');
  return DecodeHtml(hit);
}

async function BingText(text) {
  const chunks = SplitForBing(text);
  if (chunks.length === 1) return BingOne(text);
  const out = [];
  for (const chunk of chunks) out.push(await BingOne(chunk));
  return out.join('');
}

/* ===== 腾讯 TranSmart（稳定备用源，一次可翻译多条） ===== */
async function TencentBatch(texts) {
  const body = {
    header: { fn: 'auto_translation', client_key: TENCENT_KEY },
    type: 'plain',
    model_category: 'normal',
    source: { text_list: texts, lang: 'zh' },
    target: { lang: 'en' }
  };
  const res = await FetchTimed('https://transmart.qq.com/api/imt', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=UTF-8',
      'User-Agent': BING_UA,
      'Referer': 'https://transmart.qq.com/zh-CN/index'
    },
    body: JSON.stringify(body)
  }, 14000);
  if (!res.ok) throw new Error('tencent ' + res.status);
  const data = await res.json();
  const list = data && data.auto_translation;
  if (!Array.isArray(list) || list.length !== texts.length) throw new Error('tencent shape');
  return list.map((item) => (typeof item === 'string' ? item : ''));
}

/* ===== MyMemory（短文本兜底） ===== */
async function MyMemory(text) {
  if (text.length > 450) throw new Error('mymemory too long');
  const url = 'https://api.mymemory.translated.net/get?q=' + encodeURIComponent(text) + '&langpair=zh-CN%7Cen';
  const res = await FetchTimed(url, { headers: { 'Accept': 'application/json' } }, 7000);
  if (!res.ok) throw new Error('mymemory ' + res.status);
  const data = await res.json();
  const out = data && data.responseData && typeof data.responseData.translatedText === 'string'
    ? DecodeHtml(data.responseData.translatedText)
    : '';
  if (!out.trim() || /MYMEMORY WARNING/i.test(out) || data.responseStatus !== 200) throw new Error('mymemory unavailable');
  return out;
}

async function RunPool(items, limit, worker) {
  let cursor = 0;
  const runners = [];
  const size = Math.min(limit, items.length);
  for (let n = 0; n < size; n++) {
    runners.push((async () => {
      while (cursor < items.length) {
        const current = items[cursor++];
        try { await worker(current); } catch { /* 单项失败继续下一项 */ }
      }
    })());
  }
  await Promise.all(runners);
}

export async function onRequest({ request }) {
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type'
      }
    });
  }
  if (request.method !== 'POST') return Json({ error: 'method_not_allowed' }, 405);

  let payload;
  try { payload = await request.json(); } catch { return Json({ error: 'bad_request' }, 400); }

  if (payload && payload.debug === 'probe') {
    const probeFetch = async (name, url, opts = {}) => {
      const c = new AbortController();
      const timer = setTimeout(() => c.abort(), 7000);
      try {
        const r = await fetch(url, { ...opts, signal: c.signal, redirect: opts.redirect || 'follow' });
        const text = (await r.text()).replace(/\s+/g, ' ').slice(0, 90);
        return name + ' | ' + r.status + ' | ' + r.url + ' | ' + text;
      } catch (e) { return name + ' | ERR | ' + (e && e.message || e); }
      finally { clearTimeout(timer); }
    };
    const jsonHeaders = { 'content-type': 'application/json' };
    const libBody = JSON.stringify({ q: '记录思考，也记录生活', source: 'zh', target: 'en', format: 'text' });
    const probeOut = await Promise.all([
      probeFetch('bing-www', 'https://www.bing.com/translator'),
      probeFetch('bing-cn', 'https://cn.bing.com/translator'),
      probeFetch('baidu', 'https://fanyi.baidu.com/'),
      probeFetch('youdao', 'https://fanyi.youdao.com/'),
      probeFetch('yandex', 'https://translate.yandex.net/api/v1/tr.json/translate?srv=android&lang=zh-en&text=' + encodeURIComponent('记录思考，也记录生活'), { method: 'POST' }),
      probeFetch('caiyun', 'https://api.interpreter.caiyunai.com/v1/translator', { method: 'POST', headers: { ...jsonHeaders, 'x-authorization': 'token test' }, body: JSON.stringify({ source: '记录思考，也记录生活', trans_type: 'zh2en', request_id: 'demo', detect: true }) }),
      probeFetch('ms-edge', 'https://api-edge.cognitive.microsofttranslator.com/translate?api-version=3.0&from=zh-Hans&to=en'),
      probeFetch('ms-edge-auth', 'https://edge.microsoft.com/translate/auth'),
      probeFetch('libre-de', 'https://libretranslate.de/translate', { method: 'POST', headers: jsonHeaders, body: libBody }),
      probeFetch('libre-terra', 'https://translate.terraprint.co/translate', { method: 'POST', headers: jsonHeaders, body: libBody }),
      probeFetch('libre-argos', 'https://translate.argosopentech.com/translate', { method: 'POST', headers: jsonHeaders, body: libBody }),
      probeFetch('libre-fedilab', 'https://translate.fedilab.app/translate', { method: 'POST', headers: jsonHeaders, body: libBody }),
      probeFetch('libre-zilly', 'https://trans.zillyhuhn.com/translate', { method: 'POST', headers: jsonHeaders, body: libBody }),
      probeFetch('sogou', 'https://fanyi.sogou.com/'),
    ]);
    return Json({ diag: probeOut });
  }
  const rawTexts = payload && Array.isArray(payload.texts) ? payload.texts : [];
  const texts = rawTexts.slice(0, MAX_TEXTS).map((item) => (typeof item === 'string' ? item.trim() : ''));
  const results = texts.slice();
  const missing = [];

  for (let i = 0; i < texts.length; i++) {
    const text = texts[i];
    if (!text || !HasCjk(text) || text.length > 3800) continue;
    missing.push(i);
  }
  if (!missing.length) return Json({ translations: results, translated: 0 });

  let translated = 0;
  const used = new Set();
  const diag = [];
  const startedAt = Date.now();

  /* 1) 必应：按批内文本并发（最多 6 路），失败后进入冷却，后续请求直接走腾讯 */
  if (Date.now() >= bingCooldownUntil) {
    let bingOk = 0;
    await RunPool(missing, 6, async (idx) => {
      const text = texts[idx];
      if (used.has(idx)) return;
      try {
        const out = await BingText(text);
        if (out && out.trim() && out.trim() !== text) {
          results[idx] = out.trim();
          used.add(idx);
          translated++;
          bingOk++;
        }
      } catch (err) { diag.push('bing:' + (err && err.message || err)); /* fall through to Tencent */ }
    });
    if (bingOk === 0) bingCooldownUntil = Date.now() + 10 * 60 * 1000;
  }

  /* 2) 腾讯 TranSmart：批量补齐必应没翻出来的文本 */
  let remaining = missing.filter((idx) => !used.has(idx));
  if (remaining.length) {
    const chunks = [];
    let chunk = [];
    let chars = 0;
    for (const idx of remaining) {
      const len = texts[idx].length;
      if (chunk.length && (chunk.length >= 25 || chars + len > MAX_CHARS)) {
        chunks.push(chunk);
        chunk = [];
        chars = 0;
      }
      chunk.push(idx);
      chars += len;
    }
    if (chunk.length) chunks.push(chunk);
    for (const indices of chunks) {
      try {
        const outs = await TencentBatch(indices.map((idx) => texts[idx]));
        indices.forEach((idx, n) => {
          const out = outs[n];
          if (typeof out === 'string' && out.trim() && out.trim() !== texts[idx]) {
            results[idx] = out.trim();
            used.add(idx);
            translated++;
          }
        });
      } catch (err) { diag.push('tencent:' + (err && err.message || err)); }
    }
  }

  /* 3) MyMemory：只给短文本做最后兜底 */
  remaining = missing.filter((idx) => !used.has(idx) && texts[idx].length <= 450).slice(0, 8);
  if (remaining.length) {
    await RunPool(remaining, 3, async (idx) => {
      try {
        const out = await MyMemory(texts[idx]);
        if (out && out.trim() && out.trim() !== texts[idx]) {
          results[idx] = out.trim();
          used.add(idx);
          translated++;
        }
      } catch (err) { diag.push('mymemory:' + (err && err.message || err)); }
    });
  }

  if (payload && payload.debug) diag.push('ms:' + (Date.now() - startedAt));
  return Json(payload && payload.debug ? { translations: results, translated, diag } : { translations: results, translated });
}
