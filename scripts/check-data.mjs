#!/usr/bin/env node
/**
 * Validate the generated dataset and every derived artifact.
 * Exits non-zero and lists problems when anything is inconsistent.
 * Usage: node scripts/check-data.mjs [--root .]
 */
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { computeStats, computeStatus } from '../public/app/core.js';
import { validateDataset } from './collect.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

const { values } = parseArgs({ options: { root: { type: 'string', default: projectRoot }, json: { type: 'boolean', default: false } } });
const root = path.resolve(values.root);
const publicDir = path.join(root, 'public');
const problems = [];
const notes = [];
const fail = (message) => problems.push(message);

async function readText(file) {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    fail(`missing ${path.relative(root, file)} (${error.code || error.message})`);
    return null;
  }
}

async function readJson(file) {
  const text = await readText(file);
  if (text == null) return null;
  try {
    return JSON.parse(text);
  } catch (error) {
    fail(`${path.relative(root, file)} is not valid JSON: ${error.message}`);
    return null;
  }
}

async function fileExists(file) {
  try {
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
}

/* ------------------------------ dataset core ----------------------------- */

const data = await readJson(path.join(publicDir, 'data/offers.json'));
let offers = [];
let generatedMs = Date.now();

if (data) {
  for (const problem of validateDataset(data)) fail(`offers.json: ${problem}`);
  offers = Array.isArray(data.offers) ? data.offers : [];
  generatedMs = Date.parse(data.generatedAt);

  if (data.schemaVersion !== 1) fail(`schemaVersion must be 1 (got ${data.schemaVersion})`);
  if (!/^https?:\/\//.test(data.siteUrl || '')) fail('siteUrl must be an absolute http(s) URL');

  if (!data.season?.id) fail('season.id missing');
  if (!data.stats || typeof data.stats !== 'object') fail('stats block missing');
  if (!data.health || typeof data.health !== 'object') fail('health block missing');
  if (!Array.isArray(data.sources) || data.sources.length === 0) fail('sources list missing');

  if (data.stats && data.stats.total !== offers.length) {
    fail(`stats.total (${data.stats.total}) !== offers.length (${offers.length})`);
  }
  for (const field of ['live', 'upcoming', 'expired']) {
    const count = offers.filter((offer) => offer.status === field).length;
    if (data.stats?.[field] !== undefined && data.stats[field] !== count) {
      fail(`stats.${field} (${data.stats[field]}) !== offers status count (${count})`);
    }
  }

  const allowedStores = new Set([
    'epic', 'steam', 'gog', 'amazon', 'itch', 'indiegala', 'fab', 'humble',
    'microsoft', 'ubisoft', 'rockstar', 'stove', 'mobile', 'other',
  ]);
  const allowedTypes = new Set(['game', 'dlc', 'loot', 'asset', 'playtest', 'other']);
  const allowedConfidence = new Set(['official', 'curated', 'aggregator']);
  const ids = new Set();
  for (const offer of offers) {
    const tag = `offer ${offer.id || '?'}`;
    if (ids.has(offer.id)) fail(`${tag}: duplicate id`);
    ids.add(offer.id);
    if (!allowedStores.has(offer.store)) fail(`${tag}: unknown store ${offer.store}`);
    if (!allowedTypes.has(offer.type)) fail(`${tag}: unknown type ${offer.type}`);
    if (!allowedConfidence.has(offer.confidence)) fail(`${tag}: unknown confidence ${offer.confidence}`);
    if (!offer.normalizedTitle) fail(`${tag}: missing normalizedTitle`);
    if (!offer.storeLabel) fail(`${tag}: missing storeLabel`);
    if (!Array.isArray(offer.platforms) || offer.platforms.length === 0) fail(`${tag}: no platforms`);
    if (!Array.isArray(offer.sourceIds) || offer.sourceIds.length === 0) fail(`${tag}: no sourceIds`);
    if (!Array.isArray(offer.sources) || offer.sources.length === 0) fail(`${tag}: no evidence sources`);
    if (offer.startsAt && Number.isNaN(Date.parse(offer.startsAt))) fail(`${tag}: bad startsAt`);
    if (offer.endsAt && Number.isNaN(Date.parse(offer.endsAt))) fail(`${tag}: bad endsAt`);
    if (offer.startsAt && offer.endsAt && Date.parse(offer.startsAt) > Date.parse(offer.endsAt)) {
      fail(`${tag}: startsAt after endsAt`);
    }
    if (!/^https?:\/\//.test(offer.claimUrl || '')) fail(`${tag}: invalid claimUrl`);
    if (offer.detailsUrl && !/^https?:\/\//.test(offer.detailsUrl)) fail(`${tag}: invalid detailsUrl`);
    if (offer.imageUrl && !/^https?:\/\//.test(offer.imageUrl)) fail(`${tag}: invalid imageUrl`);
    if (offer.confidenceRank !== undefined) fail(`${tag}: leaked confidenceRank`);
    if (Number.isFinite(generatedMs) && offer.status === 'expired') {
      const ends = offer.endsAt ? Date.parse(offer.endsAt) : NaN;
      if (Number.isFinite(ends) && generatedMs - ends > 15 * 86_400_000) {
        fail(`${tag}: expired offer kept longer than 14 days`);
      }
    }
  }

  // Recompute stats and season at generation time for a drift check.
  if (Number.isFinite(generatedMs) && data.stats) {
    const recomputed = computeStats(offers, generatedMs);
    for (const key of ['live', 'upcoming', 'expired', 'endingSoon', 'mysteryLive', 'liveWorthUsd']) {
      if (recomputed[key] !== data.stats[key]) {
        fail(`stats.${key} (${data.stats[key]}) drifts from recomputed value (${recomputed[key]})`);
      }
    }
  }

  if (Array.isArray(data.sources) && data.health) {
    const failed = data.sources.filter((source) => !source.ok).map((source) => source.id);
    if (data.health.sourcesTotal !== data.sources.length) fail('health.sourcesTotal !== sources.length');
    if (data.health.sourcesOk !== data.sources.length - failed.length) fail('health.sourcesOk mismatch');
    const stale = [...(data.health.staleSources || [])].sort().join(',');
    if (stale !== [...failed].sort().join(',')) fail('health.staleSources mismatch with failed sources');
    const expectedStatus = failed.length === 0 ? 'fresh' : failed.length === data.sources.length ? 'stale' : 'partial';
    if (data.health.status !== expectedStatus) {
      fail(`health.status is ${data.health.status}, expected ${expectedStatus}`);
    }
    for (const source of data.sources) {
      if (!source.id || !source.name || !source.kind) fail('source entry missing id/name/kind');
      if (!/^https?:\/\//.test(source.url || '')) fail(`source ${source.id}: invalid url`);
      if (!Number.isFinite(source.durationMs)) fail(`source ${source.id}: missing durationMs`);
    }
  }

  notes.push(`${offers.length} offers (${data.stats?.live} live, ${data.stats?.upcoming} upcoming, ${data.stats?.expired} ended)`);
  notes.push(`season ${data.season?.label} · sources ${data.health?.sourcesOk}/${data.health?.sourcesTotal} ok`);
}

/* --------------------------------- feeds --------------------------------- */

const liveAtGeneration = offers.filter((offer) => ['live', 'upcoming'].includes(computeStatus(offer, generatedMs))).length;

const feed = await readText(path.join(publicDir, 'feed.xml'));
if (feed != null) {
  if (!feed.startsWith('<?xml version="1.0" encoding="utf-8"?>')) fail('feed.xml: missing XML declaration');
  if (!/<feed xmlns="http:\/\/www\.w3\.org\/2005\/Atom"/.test(feed)) fail('feed.xml: missing Atom namespace');
  if (!feed.includes('<title>Freebie Radar')) fail('feed.xml: missing feed title');
  const entries = (feed.match(/<entry>/g) || []).length;
  if (data && entries !== liveAtGeneration) fail(`feed.xml: ${entries} entries, expected ${liveAtGeneration} live+upcoming`);
  if (entries === 0) fail('feed.xml: no entries');
  const ids = [...feed.matchAll(/<entry>[\s\S]*?<id>([^<]+)<\/id>/g)].map((match) => match[1]);
  if (new Set(ids).size !== ids.length) fail('feed.xml: duplicate entry ids');
  if (!/<link rel="self" type="application\/atom\+xml"/.test(feed)) fail('feed.xml: missing self link');
  if (!feed.includes('<content type="html">')) fail('feed.xml: missing entry content');
}

const ics = await readText(path.join(publicDir, 'freebies.ics'));
if (ics != null) {
  if (!ics.startsWith('BEGIN:VCALENDAR\r\n')) fail('freebies.ics: must start with BEGIN:VCALENDAR CRLF');
  if (!ics.endsWith('END:VCALENDAR\r\n')) fail('freebies.ics: must end with END:VCALENDAR CRLF');
  if ((ics.match(/BEGIN:VEVENT/g) || []).length !== (ics.match(/END:VEVENT/g) || []).length) {
    fail('freebies.ics: unbalanced VEVENT blocks');
  }
  const events = (ics.match(/BEGIN:VEVENT/g) || []).length;
  const expectEvents = offers.some((offer) => ['live', 'upcoming'].includes(computeStatus(offer, generatedMs)) && offer.endsAt && Date.parse(offer.endsAt) > generatedMs);
  if (expectEvents && events === 0) fail('freebies.ics: expected at least one VEVENT');
  if (!ics.includes('PRODID:-//Freebie Radar')) fail('freebies.ics: missing PRODID');
  if (!ics.includes('BEGIN:VALARM')) fail('freebies.ics: missing VALARM reminders');
  for (const line of ics.split('\r\n')) {
    if (Buffer.byteLength(line, 'utf8') > 75) {
      fail(`freebies.ics: line exceeds 75 octets: ${line.slice(0, 50)}…`);
    }
  }
  if (/(^|[^\r])\n/.test(ics)) fail('freebies.ics: found bare LF (must be CRLF only)');
  notes.push(`${events} calendar events`);
}

/* ------------------------------ PWA artifacts ---------------------------- */

const required = [
  'public/index.html', 'public/styles.css', 'public/app/core.js', 'public/app/app.js',
  'public/manifest.webmanifest', 'public/sw.js', 'public/favicon.svg', 'public/og.png',
  'public/icons/icon-192.png', 'public/icons/icon-512.png', 'public/icons/icon-maskable-512.png',
  'public/icons/apple-touch-icon.png', 'public/.nojekyll', 'public/feed.xml', 'public/freebies.ics',
  'public/data/offers.json',
];
for (const file of required) {
  if (!(await fileExists(path.join(root, file)))) fail(`missing required file: ${file}`);
}

for (const [icon, expected] of [
  ['public/icons/icon-192.png', 192],
  ['public/icons/icon-512.png', 512],
  ['public/icons/icon-maskable-512.png', 512],
  ['public/icons/apple-touch-icon.png', 180],
  ['public/og.png', 1200],
]) {
  try {
    const bytes = await readFile(path.join(root, icon));
    const signature = bytes.subarray(0, 8).toString('hex');
    if (signature !== '89504e470d0a1a0a') {
      fail(`${icon}: not a PNG`);
      continue;
    }
    const width = bytes.readUInt32BE(16);
    const height = bytes.readUInt32BE(20);
    if (width !== expected) fail(`${icon}: width ${width}, expected ${expected}`);
    if (icon === 'public/og.png' && height !== 630) fail(`${icon}: height ${height}, expected 630`);
    if (icon !== 'public/og.png' && width !== height) fail(`${icon}: not square`);
  } catch {
    /* missing already reported */
  }
}

const manifest = await readJson(path.join(publicDir, 'manifest.webmanifest'));
if (manifest) {
  for (const key of ['name', 'short_name', 'start_url', 'display', 'icons']) {
    if (!manifest[key]) fail(`manifest.webmanifest: missing ${key}`);
  }
  for (const icon of manifest.icons || []) {
    if (!(await fileExists(path.join(publicDir, icon.src)))) fail(`manifest.webmanifest: icon ${icon.src} does not exist`);
  }
}

const indexHtml = await readText(path.join(publicDir, 'index.html'));
if (indexHtml != null) {
  const localRefs = new Set();
  for (const match of indexHtml.matchAll(/(?:href|src)="([^"#]+)"/g)) {
    const ref = match[1];
    if (/^(https?:)?\/\//i.test(ref) || ref.startsWith('data:') || ref.startsWith('mailto:')) continue;
    localRefs.add(ref.split('?')[0].replace(/^\.\//, ''));
  }
  for (const ref of localRefs) {
    if (ref === '') continue;
    if (!(await fileExists(path.join(publicDir, ref)))) fail(`index.html references missing file: ${ref}`);
  }
  for (const id of ['dropGrid', 'offerDialog', 'detailBody', 'searchInput', 'tickerTrack', 'toast']) {
    if (!indexHtml.includes(`id="${id}"`)) fail(`index.html: missing #${id}`);
  }
}

if (await fileExists(path.join(publicDir, 'app/app.js'))) {
  const appJs = await readFile(path.join(publicDir, 'app/app.js'), 'utf8');
  if (/innerHTML\s*=/.test(appJs)) fail('app.js: innerHTML assignment found (XSS risk)');
  if (!appJs.includes("from './core.js'")) fail('app.js: missing core.js import');
}
const sw = await readText(path.join(publicDir, 'sw.js'));
if (sw != null && !sw.includes('freebie-radar-')) fail('sw.js: missing cache namespace');

/* --------------------------------- report -------------------------------- */

if (values.json) {
  console.log(JSON.stringify({ ok: problems.length === 0, problems, notes }, null, 2));
} else if (problems.length > 0) {
  console.error(`✗ Freebie Radar data check failed with ${problems.length} problem${problems.length === 1 ? '' : 's'}:`);
  for (const problem of problems) console.error(`  - ${problem}`);
} else {
  console.log('✓ Freebie Radar data check passed');
  for (const note of notes) console.log(`  · ${note}`);
}
process.exitCode = problems.length === 0 ? 0 : 1;
