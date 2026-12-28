#!/usr/bin/env node
/**
 * Freebie Radar collector.
 *
 * Zero-dependency Node 22+ script. Pulls three independent source families:
 *   A. Epic Games Store official freeGamesPromotions endpoint (precise, upcoming drops)
 *   B. LootScraper public Atom feeds (curated, multi-store, direct claim links)
 *   C. GamerPower public API (broad aggregator, concurrent promos, DLC, playtests)
 *
 * Merges them with confidence-ranked dedupe, writes the static data files that
 * power the PWA, RSS feed and calendar, and never lets one failing source blank
 * the radar: offers from the last good run are reused and marked stale.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SCHEMA_VERSION, computeStats, detectSeason } from '../public/app/core.js';
import {
  mergeOffers,
  parseAtomFeed,
  parseEpicPayload,
  parseGamerPower,
  parseLootEntry,
} from './lib/parse.mjs';
import { buildAtomFeed, buildIcs } from './lib/render.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..');
export const DEFAULT_SITE_URL = 'https://bipolar703.github.io/freebie-radar/';
const EPIC_API =
  'https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions?locale=en-US&country=US&allowCountries=US';
const GAMERPOWER_API = 'https://www.gamerpower.com/api/giveaways';
const LOOTSCRAPER_BASE = 'https://feed.eikowagenknecht.com/lootscraper_';
const USER_AGENT = 'FreebieRadar/1.0 (+https://github.com/bipolar703/freebie-radar; FOSS free-game radar)';

/**
 * Curated LootScraper feeds that are actually maintained.
 * apple_game / google_game / steam_points / *_loot are stale or empty upstream and excluded.
 */
export const LOOT_FEEDS = [
  { name: 'epic_game', label: 'Epic Games · PC' },
  { name: 'epic_game_android', label: 'Epic Games · Android' },
  { name: 'epic_game_ios', label: 'Epic Games · iOS' },
  { name: 'steam_game', label: 'Steam · Games' },
  { name: 'steam_loot', label: 'Steam · Loot & DLC' },
  { name: 'gog_game', label: 'GOG · Games' },
  { name: 'amazon_game', label: 'Amazon Games' },
  { name: 'humble_game', label: 'Humble Games' },
  { name: 'fab_asset', label: 'Fab · Assets' },
];

export const ATTRIBUTION = {
  epic: 'Official Epic Games Store promotions endpoint (freeGamesPromotions).',
  lootscraper:
    'Curated offer feeds by LootScraper (MIT) — https://github.com/eikowagenknecht/lootscraper — public Atom feeds at feed.eikowagenknecht.com.',
  gamerpower: 'Aggregator data from GamerPower — https://www.gamerpower.com — free public API.',
  note: 'Freebie Radar is an independent project, not affiliated with Epic Games, any storefront, LootScraper or GamerPower. Always confirm the offer on the store page before claiming.',
};

class SourceError extends Error {}

async function fetchText(fetchImpl, url, { timeoutMs = 20_000, retries = 2, headers = {} } = {}) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const signal = AbortSignal.timeout(timeoutMs);
      const response = await fetchImpl(url, {
        signal,
        redirect: 'follow',
        headers: {
          'user-agent': USER_AGENT,
          accept: 'application/json, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5',
          ...headers,
        },
      });
      if (!response.ok) throw new SourceError(`HTTP ${response.status} ${response.statusText}`.trim());
      return await response.text();
    } catch (error) {
      lastError = error;
      if (attempt < retries) await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
    }
  }
  const reason = lastError?.name === 'TimeoutError' ? 'request timed out' : lastError?.message || 'fetch failed';
  throw new SourceError(reason);
}

/* ---------------------------- source fetchers ---------------------------- */

async function fetchEpic({ fetchImpl, now, fetchedAt }) {
  const text = await fetchText(fetchImpl, EPIC_API);
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new SourceError('Epic endpoint returned non-JSON');
  }
  if (!payload?.data?.Catalog?.searchStore?.elements) {
    throw new SourceError('Epic payload missing catalog elements');
  }
  return parseEpicPayload(payload, { now, fetchedAt });
}

async function fetchLootFeed(feed, { fetchImpl, now, fetchedAt }) {
  const url = `${LOOTSCRAPER_BASE}${feed.name}.xml`;
  const xml = await fetchText(fetchImpl, url, {
    headers: { accept: 'application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5' },
  });
  if (!/<feed[\s>]/i.test(xml)) throw new SourceError('LootScraper response is not an Atom feed');
  const parsed = parseAtomFeed(xml);
  const offers = [];
  for (const entry of parsed.entries) {
    const offer = parseLootEntry(entry, { feedName: feed.name, feedUrl: url, fetchedAt, now });
    if (offer) offers.push(offer);
  }
  return { offers, feedUpdatedAt: parsed.updatedAt };
}

async function fetchGamerPower({ fetchImpl, now, fetchedAt }) {
  const text = await fetchText(fetchImpl, GAMERPOWER_API);
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new SourceError('GamerPower returned non-JSON');
  }
  if (!Array.isArray(payload)) throw new SourceError('GamerPower payload is not an array');
  return parseGamerPower(payload, { now, fetchedAt });
}

/* ------------------------------- utilities ------------------------------- */

async function readJson(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

async function writeAtomic(file, contents) {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  await writeFile(tmp, contents, 'utf8');
  await rename(tmp, file);
}

function priorFor(previous, predicate) {
  const offers = Array.isArray(previous?.offers) ? previous.offers : [];
  return offers.filter(predicate).map((offer) => ({ ...offer, _fallback: true }));
}

const errorMessage = (error) => (error?.name === 'SourceError' ? error.message : error?.message || String(error));

/* -------------------------------- main run ------------------------------- */

export function validateDataset(data) {
  const problems = [];
  if (!data || typeof data !== 'object') return ['dataset is not an object'];
  if (data.schemaVersion !== SCHEMA_VERSION) problems.push(`schemaVersion is ${data.schemaVersion}, expected ${SCHEMA_VERSION}`);
  if (!data.generatedAt || Number.isNaN(Date.parse(data.generatedAt))) problems.push('generatedAt is missing or invalid');
  if (!Array.isArray(data.offers)) {
    problems.push('offers is not an array');
    return problems;
  }
  const ids = new Set();
  for (const offer of data.offers) {
    if (!offer?.id) problems.push('offer without id');
    else if (ids.has(offer.id)) problems.push(`duplicate offer id ${offer.id}`);
    else ids.add(offer.id);
    if (!offer?.title) problems.push(`${offer?.id || '?'}: missing title`);
    if (!/^https?:\/\//.test(offer?.claimUrl || '')) problems.push(`${offer?.id || '?'}: unsafe or missing claimUrl`);
    if (!['live', 'upcoming', 'expired'].includes(offer?.status)) problems.push(`${offer?.id || '?'}: bad status`);
    if (offer?.startsAt && Number.isNaN(Date.parse(offer.startsAt))) problems.push(`${offer?.id}: bad startsAt`);
    if (offer?.endsAt && Number.isNaN(Date.parse(offer.endsAt))) problems.push(`${offer?.id}: bad endsAt`);
    if (offer?.startsAt && offer?.endsAt && Date.parse(offer.startsAt) > Date.parse(offer.endsAt)) {
      problems.push(`${offer?.id}: startsAt is after endsAt`);
    }
    if (!Array.isArray(offer?.sources) || offer.sources.length === 0) problems.push(`${offer?.id}: no evidence sources`);
    if (offer && !['official', 'curated', 'aggregator'].includes(offer.confidence)) {
      problems.push(`${offer?.id}: bad confidence ${offer?.confidence}`);
    }
  }
  if (!data.season?.id) problems.push('season block missing');
  return problems;
}

export async function collect({
  root = ROOT,
  fetchImpl = globalThis.fetch,
  now = Date.now(),
  siteUrl = DEFAULT_SITE_URL,
  log = console.log,
} = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('global fetch is unavailable (Node 22+ required)');
  const fetchedAt = new Date(now).toISOString();
  const dataFile = path.join(root, 'public/data/offers.json');
  const previous = await readJson(dataFile);
  log(`[collect] ${fetchedAt} — reading ${previous?.offers?.length || 0} previous offers`);

  const buckets = { official: [], curated: [], aggregator: [], fallback: [] };
  const sources = [];
  const errors = [];

  async function runSource(meta, task, { prior, count } = {}) {
    const started = Date.now();
    try {
      const result = await task();
      const offers = Array.isArray(result) ? result : result.offers;
      buckets[meta.bucket].push(...offers);
      const status = {
        ...meta,
        ok: true,
        stale: false,
        count: count ? count(result) : offers.length,
        durationMs: Date.now() - started,
      };
      sources.push(status);
      log(`[collect]   ✓ ${meta.id}: ${status.count} offer${status.count === 1 ? '' : 's'} (${status.durationMs} ms)`);
      return { result, status };
    } catch (error) {
      const reused = previous ? prior(previous) : [];
      buckets.fallback.push(...reused);
      const status = {
        ...meta,
        ok: false,
        stale: reused.length > 0,
        reused: reused.length,
        count: 0,
        durationMs: Date.now() - started,
        error: errorMessage(error),
      };
      sources.push(status);
      errors.push({ source: meta.id, error: status.error });
      log(`[collect]   ! ${meta.id}: ${status.error} — reusing ${reused.length} previous offer${reused.length === 1 ? '' : 's'}`);
      return { error: status };
    }
  }

  // A. Official Epic Games Store promotions.
  const epicMeta = {
    id: 'epic-official',
    name: 'Epic Games Store (official promotions API)',
    kind: 'official',
    bucket: 'official',
    url: EPIC_API,
  };
  const epicRun = await runSource(epicMeta, () => fetchEpic({ fetchImpl, now, fetchedAt }), {
    prior: (p) => priorFor(p, (offer) => offer.sourceIds?.includes('epic-official')),
  });

  // B. Curated LootScraper feeds.
  const feedRuns = await Promise.all(
    LOOT_FEEDS.map((feed) => {
      const id = `lootscraper:${feed.name}`;
      const meta = {
        id,
        name: `LootScraper · ${feed.label}`,
        kind: 'curated',
        bucket: 'curated',
        feed: feed.name,
        url: `${LOOTSCRAPER_BASE}${feed.name}.xml`,
      };
      return runSource(
        meta,
        async () => {
          const result = await fetchLootFeed(feed, { fetchImpl, now, fetchedAt });
          if (result.feedUpdatedAt) meta.feedUpdatedAt = result.feedUpdatedAt;
          return result;
        },
        {
          prior: (p) =>
            priorFor(p, (offer) =>
              (offer.sources || []).some((source) => source.sourceId === 'lootscraper' && source.feed === feed.name),
            ),
        },
      );
    }),
  );

  // C. Broad aggregator.
  const gpMeta = {
    id: 'gamerpower',
    name: 'GamerPower (aggregator API)',
    kind: 'aggregator',
    bucket: 'aggregator',
    url: GAMERPOWER_API,
  };
  const gpRun = await runSource(gpMeta, () => fetchGamerPower({ fetchImpl, now, fetchedAt }), {
    prior: (p) => priorFor(p, (offer) => offer.sourceIds?.includes('gamerpower')),
  });

  const merged = mergeOffers([buckets.official, buckets.curated, buckets.aggregator, buckets.fallback], { now });
  const offers = merged.map((offer) => {
    if (!offer._fallback) return offer;
    const { _fallback, ...clean } = offer;
    return clean;
  });

  const failed = sources.filter((source) => !source.ok);
  const season = detectSeason(offers, now);
  const stats = computeStats(offers, now);
  const allSourcesDown = sources.every((source) => !source.ok);
  if (allSourcesDown && previous?.offers?.length) {
    log('[collect] all sources failed; keeping previous dataset untouched');
    return { ok: false, wrote: false, data: previous, sources, errors };
  }

  const dataset = {
    schemaVersion: SCHEMA_VERSION,
    generatedAt: fetchedAt,
    siteUrl,
    project: {
      name: 'Freebie Radar',
      tagline: 'Free games, spotted before they vanish.',
      repo: 'https://github.com/bipolar703/freebie-radar',
      license: 'MIT',
      unaffiliated: true,
    },
    season,
    stats,
    health: {
      status: failed.length === 0 ? 'fresh' : failed.length === sources.length ? 'stale' : 'partial',
      sourcesOk: sources.length - failed.length,
      sourcesTotal: sources.length,
      staleSources: failed.map((source) => source.id),
      previousGeneratedAt: previous?.generatedAt ?? null,
    },
    sources: sources.map((source) => ({
      id: source.id,
      name: source.name,
      kind: source.kind,
      url: source.url,
      ok: source.ok,
      stale: source.stale,
      count: source.count,
      reused: source.reused || 0,
      durationMs: source.durationMs,
      error: source.error || null,
      ...(source.feedUpdatedAt ? { feedUpdatedAt: source.feedUpdatedAt } : {}),
    })),
    attribution: ATTRIBUTION,
    offers,
  };

  const problems = validateDataset(dataset);
  if (problems.length > 0) throw new Error(`Refusing to write invalid dataset:\n- ${problems.join('\n- ')}`);

  await writeAtomic(dataFile, `${JSON.stringify(dataset, null, 2)}\n`);
  await writeAtomic(path.join(root, 'public/feed.xml'), `${buildAtomFeed(offers, { siteUrl, generatedAt: fetchedAt }).trim()}\n`);
  await writeAtomic(path.join(root, 'public/freebies.ics'), buildIcs(offers, { siteUrl, generatedAt: fetchedAt }));
  await writeAtomic(path.join(root, 'public/.nojekyll'), '');

  log(
    `[collect] wrote ${offers.length} offers (${stats.live} live, ${stats.upcoming} upcoming, ${stats.expired} recently ended) — season: ${season.label}; sources ${dataset.health.sourcesOk}/${dataset.health.sourcesTotal} ok`,
  );
  return { ok: true, wrote: true, data: dataset, sources, errors };
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  collect().catch((error) => {
    console.error(`[collect] fatal: ${error.message}`);
    process.exitCode = 1;
  });
}
