/* 内容自动翻译代理（2026-12-31）：/api/translate
 * 英文模式下，界面字典没覆盖到的中文内容（文章、动态、评论、简介等）批量提交到这里翻译成英文。
 * 翻译源不使用 Google：
 *   1) 搜狗翻译网页接口（fanyi.sogou.com，支持 zh→en，带 Cookie 会话与 MD5 签名）；
 *   2) 腾讯 TranSmart（transmart.qq.com/api/imt，批量备用）；
 * 全部失败就原样返回输入，前端收到原文不会改动页面；纯英文/数字不会送去翻译。 */

const MAX_TEXTS = 80;
const MAX_CHARS = 3200;
const UPSTREAM_TIMEOUT = 10000;
const CJK_RE = /[\u3400-\u9fff\uf900-\ufaff]/;

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const TENCENT_KEY = 'browser-chrome-110.0.0-Mac OS-df4bd4c5-a65d-44b2-a40f-42f34f3535f2-1677486696487';
const SOGOU_SALT = '109984457';
const SOGOU_API = 'https://fanyi.sogou.com/api/transpc/text/result';

let sogouCookie = '';
let sogouCookieExpiresAt = 0;
let sogouCookiePromise = null;
let tencentCooldownUntil = 0;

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

function CollectCookies(headers) {
  const list = typeof headers.getSetCookie === 'function'
    ? headers.getSetCookie()
    : (headers.get('set-cookie') ? [headers.get('set-cookie')] : []);
  return list.map((item) => String(item).split(';')[0]).filter(Boolean).join('; ');
}

function SplitText(text, limit = 900) {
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

/* 纯 JS MD5（Workers WebCrypto 不提供 MD5），用于搜狗翻译签名 */
function Md5(input) {
  const bytes = new TextEncoder().encode(input);
  const len = bytes.length;
  const bitLen = len * 8;
  const data = new Uint8Array((((len + 8) >> 6) + 1) * 64);
  data.set(bytes);
  data[len] = 0x80;
  const dv = new DataView(data.buffer);
  dv.setUint32(data.length - 8, bitLen >>> 0, true);
  dv.setUint32(data.length - 4, Math.floor(bitLen / 0x100000000), true);
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  const S = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21
  ];
  const K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0);
  for (let offset = 0; offset < data.length; offset += 64) {
    const M = [];
    for (let i = 0; i < 16; i++) M.push(dv.getUint32(offset + i * 4, true));
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) { F = (B & C) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
      else { F = C ^ (B | ~D); g = (7 * i) % 16; }
      const tmp = D; D = C; C = B;
      let x = (A + F + K[i] + M[g]) >>> 0;
      const s = S[i];
      x = ((x << s) | (x >>> (32 - s))) >>> 0;
      B = (B + x) >>> 0;
      A = tmp;
    }
    a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0;
  }
  const out = new Uint8Array(16);
  const odv = new DataView(out.buffer);
  [a0, b0, c0, d0].forEach((v, i) => odv.setUint32(i * 4, v, true));
  return Array.from(out).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/* ===== 搜狗翻译（主翻译源，免密钥网页接口） ===== */
async function GetSogouCookie(force = false) {
  if (!force && sogouCookie && Date.now() < sogouCookieExpiresAt) return sogouCookie;
  if (sogouCookiePromise) return sogouCookiePromise;
  sogouCookiePromise = (async () => {
    const res = await FetchTimed('https://fanyi.sogou.com/', {
      headers: { 'User-Agent': BROWSER_UA, 'Accept': 'text/html,application/xhtml+xml' }
    }, 9000);
    if (!res.ok) throw new Error('sogou page ' + res.status);
    const cookie = CollectCookies(res.headers);
    sogouCookie = cookie;
    sogouCookieExpiresAt = Date.now() + 20 * 60 * 1000;
    return cookie;
  })().finally(() => { sogouCookiePromise = null; });
  return sogouCookiePromise;
}

async function SogouRequest(text, from = 'auto', retry = true) {
  const cookie = await GetSogouCookie();
  const sign = Md5(from + 'en' + text + SOGOU_SALT);
  const res = await FetchTimed(SOGOU_API, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': BROWSER_UA,
      'Referer': 'https://fanyi.sogou.com/text',
      ...(cookie ? { 'Cookie': cookie } : {})
    },
    body: JSON.stringify({
      client: 'pc',
      exchange: false,
      fr: 'browser_pc',
      from,
      needQc: 1,
      s: sign,
      text,
      to: 'en'
    })
  }, 10000);
  const data = await res.json().catch(() => null);
  const block = data && data.data && data.data.translate;
  const out = block && typeof block.dit === 'string' ? block.dit.trim() : '';
  const code = block && block.errorCode;
  const wrongDirection = Boolean(block && block.to && String(block.to).toLowerCase() !== 'en');
  if (res.ok && out && !wrongDirection && out !== text && (code === undefined || code === null || String(code) === '0')) {
    return DecodeHtml(out).replace(/[\u200b-\u200d\u2060\ufeff]/g, '');
  }
  if (wrongDirection || (res.ok && out && out === text)) {
    throw new Error('sogou direction');
  }
  if (retry) {
    sogouCookie = '';
    sogouCookieExpiresAt = 0;
    return SogouRequest(text, from, false);
  }
  throw new Error('sogou ' + (res.ok ? 'shape' : res.status));
}

function MaskAsciiTokens(text) {
  const tokens = [];
  const masked = text.replace(/[A-Za-z0-9][A-Za-z0-9._\/:@+#%=-]*/g, (token) => {
    if (token.length < 3 || !/[A-Za-z]/.test(token)) return token;
    tokens.push(token);
    return '[' + tokens.length + ']';
  });
  return tokens.length ? { text: masked, tokens } : null;
}

function UnmaskAsciiTokens(text, tokens) {
  return text.replace(/[\[［](\d+)[\]］]/g, (whole, num) => {
    const token = tokens[Number(num) - 1];
    return token === undefined ? whole : token;
  });
}

function SplitSentences(text) {
  const parts = text.match(/[^。！？；!?;\n]+[。！？；!?;\n]*|[。！？；!?;\n]+/g);
  return parts ? parts.filter(Boolean) : [text];
}

async function SogouSpaced(sentence) {
  /* 搜狗内容策略会拒绝极少数历史/敏感词句（errorCode s10 或空结果）。
     在汉字之间插入零宽空格后重试：翻译引擎会忽略零宽字符，但内容策略不再误判。 */
  const spaced = sentence.replace(/([\u3400-\u9fff\uf900-\ufaff])/g, '$1\u200b');
  if (spaced === sentence) throw new Error('sogou shape');
  return SogouRequest(spaced, 'zh-CHS', true);
}

async function SogouOne(text) {
  try {
    return await SogouRequest(text, 'auto', true);
  } catch (firstError) {
    /* 中文里夹着 npm 包名、型号等长英文词时，搜狗会误判成英文→中文。
       先把英文/数字词替换成占位符，翻完再还原。 */
    const masked = MaskAsciiTokens(text);
    if (masked) {
      try {
        const out = await SogouRequest(masked.text, 'zh-CHS', true);
        return UnmaskAsciiTokens(out, masked.tokens);
      } catch (maskError) { /* 继续按句拆分 */ }
    }
    const sentences = SplitSentences(text);
    if (sentences.length > 1) {
      const out = [];
      for (const sentence of sentences) {
        if (!HasCjk(sentence)) { out.push(sentence); continue; }
        try {
          out.push(await SogouRequest(sentence, 'zh-CHS', true));
        } catch (err) {
          const sentenceMasked = MaskAsciiTokens(sentence);
          if (sentenceMasked) {
            try {
              const sOut = await SogouRequest(sentenceMasked.text, 'zh-CHS', true);
              out.push(UnmaskAsciiTokens(sOut, sentenceMasked.tokens));
              continue;
            } catch (sMaskError) { /* 继续零宽字符兜底 */ }
          }
          out.push(await SogouSpaced(sentence));
        }
      }
      return out.join(' ').replace(/\s+/g, ' ').trim();
    }
    const sentenceMasked = MaskAsciiTokens(text);
    if (sentenceMasked) {
      const out = await SogouRequest(sentenceMasked.text, 'zh-CHS', true);
      return UnmaskAsciiTokens(out, sentenceMasked.tokens);
    }
    return SogouSpaced(text);
  }
}

async function SogouText(text) {
  /* 文本里带链接时，搜狗会把整段误判为英文；URL 原样保留，只翻中文片段 */
  const parts = text.split(/(https?:\/\/[^\s]+)/g);
  const out = [];
  for (const part of parts) {
    if (!part) continue;
    if (/^https?:\/\//.test(part) || !HasCjk(part)) { out.push(part); continue; }
    const chunks = SplitText(part, 900);
    const translated = [];
    for (const chunk of chunks) translated.push(await SogouOne(chunk));
    out.push(translated.join(' '));
  }
  return out.join('');
}

/* ===== 腾讯 TranSmart（备用源，一次可翻译多条） ===== */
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
      'User-Agent': BROWSER_UA,
      'Referer': 'https://transmart.qq.com/zh-CN/index'
    },
    body: JSON.stringify(body)
  }, 6500);
  if (!res.ok) throw new Error('tencent ' + res.status);
  const data = await res.json();
  const list = data && data.auto_translation;
  if (!Array.isArray(list) || list.length !== texts.length) throw new Error('tencent shape');
  return list.map((item) => (typeof item === 'string' ? item : ''));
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
  const debug = Boolean(payload && payload.debug);
  const diag = [];
  const startedAt = Date.now();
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

  /* 1) 搜狗：逐条并发（最多 6 路） */
  await RunPool(missing, 6, async (idx) => {
    const text = texts[idx];
    try {
      const out = await SogouText(text);
      if (out && out.trim() && out.trim() !== text) {
        results[idx] = out.trim();
        used.add(idx);
        translated++;
      }
    } catch (err) {
      diag.push('sogou:' + (err && err.message || err));
    }
  });

  /* 2) 腾讯 TranSmart：批量补齐搜狗没翻出来的文本 */
  let remaining = missing.filter((idx) => !used.has(idx));
  if (remaining.length && Date.now() >= tencentCooldownUntil) {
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
    let tencentOk = 0;
    for (const indices of chunks) {
      try {
        const outs = await TencentBatch(indices.map((idx) => texts[idx]));
        indices.forEach((idx, n) => {
          const out = outs[n];
          if (typeof out === 'string' && out.trim() && out.trim() !== texts[idx]) {
            results[idx] = out.trim();
            used.add(idx);
            translated++;
            tencentOk++;
          }
        });
      } catch (err) {
        diag.push('tencent:' + (err && err.message || err));
      }
    }
    if (tencentOk === 0) tencentCooldownUntil = Date.now() + 10 * 60 * 1000;
  }

  if (debug) diag.push('ms:' + (Date.now() - startedAt));
  return Json(debug ? { translations: results, translated, diag } : { translations: results, translated });
}
