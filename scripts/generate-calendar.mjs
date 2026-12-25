// Generates the calendar subscription file feed.ics (RFC 5545) from the same
// post list that feeds feed.xml (js/posts.js + data/community-public.json).
// One all-day VEVENT per published article with a display alarm, so that
// subscribing to the site's feed in a calendar app shows a reminder on every
// new article day ("新文章提醒").
//
// Line endings are CRLF as RFC 5545 requires; .gitattributes marks feed.ics
// as -text so Git keeps those bytes on every platform.
import { readFile, writeFile } from 'node:fs/promises';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { SITE_BASE_URL } from '../site.config.mjs';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = async (name) => (await readFile(path.join(root, name), 'utf8')).replace(/\r\n?/g, '\n');
const EOL = '\r\n';
const SITE_NAME = '拾光手记';

const escapeText = (value) => String(value ?? '')
  .replace(/\\/g, '\\\\')
  .replace(/\r?\n/g, '\\n')
  .replace(/;/g, '\\;')
  .replace(/,/g, '\\,');
// RFC 5545 line folding: at most 75 octets per line and never splitting a
// UTF-8 character. Continuation lines start with one space.
const fold = (line) => {
  if (Buffer.byteLength(line, 'utf8') <= 75) return line;
  const out = [];
  let chunk = '', chunkBytes = 0;
  for (const char of line) {
    const size = Buffer.byteLength(char, 'utf8');
    const limit = out.length ? 74 : 75;
    if (chunkBytes + size > limit) {
      out.push(chunk);
      chunk = '';
      chunkBytes = 0;
    }
    chunk += char;
    chunkBytes += size;
  }
  if (chunk) out.push(chunk);
  return out.join(`${EOL} `);
};
const stampUtc = (date) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
const dayValue = (ymd) => ymd.replace(/-/g, '');
const nextDay = (ymd) => {
  const date = new Date(`${ymd}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
};
const absoluteUrl = (value) => new URL(value, SITE_BASE_URL).href;

export async function buildCalendar() {
  const source = await read('js/posts.js');
  const context = { window: {} };
  vm.runInNewContext(source, context, { filename: 'js/posts.js', timeout: 1000 });
  const community = require('../js/community-public.js');
  const snapshot = community.validate(JSON.parse(await read('data/community-public.json')));
  const posts = community.mergePosts(Array.from(context.window.BLOG_POSTS || []), snapshot);
  const site = new URL(SITE_BASE_URL);
  // Newest first, same order as feed.xml.
  const sorted = posts.slice().sort((a, b) => String(b.published_at || b.date).localeCompare(String(a.published_at || a.date)));
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//HSHSpaceX//personal-blog//ZH',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeText(`${SITE_NAME} · 新文章提醒`)}`,
    `X-WR-CALDESC:${escapeText(`${SITE_NAME}每发布一篇新文章，当天会在日历里出现一个全天提醒；日历应用会自动刷新。`)}`,
    'X-WR-TIMEZONE:Asia/Shanghai',
    `X-WR-CALGUID:${site.host}`,
    'REFRESH-INTERVAL;VALUE=DURATION:PT6H',
    'X-PUBLISHED-TTL:PT6H'
  ];
  let latest = { date: '1970-01-01', stamp: new Date('1970-01-01T00:00:00Z') };
  for (const post of sorted) {
    const route = `posts/${post.slug}`;
    const link = community.postUrl ? new URL(community.postUrl(post), SITE_BASE_URL).href : absoluteUrl(route);
    const published = post.published_at ? new Date(post.published_at) : new Date(`${post.date}T00:00:00Z`);
    const stamp = Number.isNaN(published.getTime()) ? new Date(`${post.date}T00:00:00Z`) : published;
    if (post.date > latest.date) latest.date = post.date;
    if (stamp > latest.stamp) latest.stamp = stamp;
    const summary = post.title || post.slug;
    const excerpt = post.excerpt ? String(post.excerpt).slice(0, 280) : '';
    const description = [excerpt, `${SITE_NAME}新文章`, link].filter(Boolean).join('\n');
    lines.push(
      'BEGIN:VEVENT',
      `UID:article-${escapeText(post.slug)}@${site.host}`,
      `DTSTAMP:${stampUtc(stamp)}`,
      `DTSTART;VALUE=DATE:${dayValue(post.date)}`,
      `DTEND;VALUE=DATE:${dayValue(nextDay(post.date))}`,
      `SUMMARY:${escapeText(`新文章｜${summary}`)}`,
      `DESCRIPTION:${escapeText(description)}`,
      `URL:${link}`,
      `CATEGORIES:${escapeText('文章')}`,
      'TRANSP:TRANSPARENT',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `DESCRIPTION:${escapeText(`${SITE_NAME}发布了新文章：${summary}`)}`,
      // All-day event reminder at 09:00 local (Asia/Shanghai) on the event day.
      'TRIGGER;RELATED=START:-PT0M',
      'END:VALARM',
      'END:VEVENT'
    );
  }
  lines.push('END:VCALENDAR');
  const calendar = `${lines.map((line) => fold(line)).join(EOL)}${EOL}`;
  return { calendar, count: sorted.length, latest };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { calendar, count, latest } = await buildCalendar();
  const outIndex = process.argv.indexOf('--out');
  const outFile = outIndex > 0 && process.argv[outIndex + 1] ? path.resolve(process.argv[outIndex + 1]) : path.join(root, 'feed.ics');
  await writeFile(outFile, calendar, 'utf8');
  console.log(`Generated feed.ics with ${count} event(s), latest ${latest.date} for ${SITE_BASE_URL}`);
}

export { escapeText, fold, stampUtc };
