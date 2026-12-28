/**
 * Source parsers and the merge engine. All functions here are pure so they can
 * be exercised with captured fixtures in tests.
 */
import {
  DAY_MS,
  FLASH_WINDOW_MS,
  HOUR_MS,
  computeStatus,
  isMobileOffer,
  isSeasonalText,
  isSafeUrl,
  platformGroupsOf,
  toIso,
  windowHours,
} from '../../public/app/core.js';

export { DAY_MS, HOUR_MS };

import {
  STORES,
  TYPE_LABELS,
  cleanGamerPowerTitle,
  cleanInline,
  decodeEntities,
  detectStore,
  formatMoney,
  normalizePlatforms,
  normalizeTitle,
  parseWorth,
  reconcileType,
  slugify,
  stripHtml,
  truncateText,
} from './stores.mjs';

/* ------------------------------------------------------------------ */
/* Lightweight XML / HTML helpers                                      */
/* ------------------------------------------------------------------ */

function unwrapCdata(value) {
  return String(value ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
}

function textContent(block, tag) {
  const match = String(block ?? '').match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
  return match ? decodeEntities(unwrapCdata(match[1])).trim() : null;
}

function parseAttrs(attrText) {
  const attrs = {};
  const re = /([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match;
  while ((match = re.exec(String(attrText ?? '')))) {
    attrs[match[1]] = decodeEntities(match[2] ?? match[3] ?? '');
  }
  return attrs;
}

/** Parse an Atom feed into a minimal, resilient structure. */
export function parseAtomFeed(xml) {
  const text = String(xml ?? '');
  if (!/<feed\b/i.test(text)) throw new Error('Not an Atom feed');
  const head = text.split(/<entry\b/i)[0] || text;
  const feed = {
    title: cleanInline(textContent(head, 'title') || '', 160),
    updatedAt: toIso(textContent(head, 'updated')),
    entries: [],
  };

  const entryBlocks = [...text.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)];
  for (const [, block] of entryBlocks) {
    const links = [...block.matchAll(/<link\b([^>]*?)\/?>/gi)].map((m) => parseAttrs(m[1]));
    const alternate = links.find((l) => !l.rel || l.rel === 'alternate') || links[0] || {};
    const categories = [...block.matchAll(/<category\b([^>]*?)\/?>(?:<\/category>)?/gi)].map((m) => parseAttrs(m[1]));
    const contentMatch = block.match(/<content\b([^>]*)>([\s\S]*?)<\/content>/i);
    feed.entries.push({
      id: textContent(block, 'id') || '',
      title: decodeEntities(unwrapCdata(textContent(block, 'title') || '')).trim(),
      updatedAt: toIso(textContent(block, 'updated')),
      publishedAt: toIso(textContent(block, 'published')),
      link: alternate.href || null,
      categories,
      contentHtml: contentMatch ? contentMatch[2] : '',
      summary: textContent(block, 'summary') || '',
    });
  }
  return feed;
}

/** Parse "2026-12-28 16:00" (UTC, as published by LootScraper) into ISO. */
export function parseUtcMinute(value) {
  const match = String(value ?? '').match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!match) return null;
  const [, y, mo, d, h, mi, s = '00'] = match;
  const ms = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s));
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/** Parse GamerPower's "YYYY-MM-DD HH:MM:SS" (UTC) timestamps. */
export function parseGamerPowerDate(value) {
  if (!value || /^n\/?a$/i.test(String(value).trim())) return null;
  const text = String(value).trim();
  const iso = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(text) ? text : `${text.replace(' ', 'T')}Z`;
  return toIso(iso);
}

/* ------------------------------------------------------------------ */
/* Offer factory                                                       */
/* ------------------------------------------------------------------ */

export const CONFIDENCE_RANK = { official: 3, curated: 2, aggregator: 1 };

export function emptyWorth() {
  return { amount: null, currency: null, label: null };
}

/** Build a normalized offer record with all fields present. */
export function makeOffer(input) {
  const title = cleanInline(input.title, 150) || 'Untitled offer';
  const store = input.store in STORES ? input.store : 'other';
  const type = input.type in TYPE_LABELS ? input.type : 'other';
  const platforms = normalizePlatforms(input.platforms || []);
  const startsAt = toIso(input.startsAt);
  const endsAt = toIso(input.endsAt);
  const hours = windowHours(startsAt, endsAt);
  const worthInput = input.worth || emptyWorth();
  const amount = worthInput.amount == null ? null : Number(worthInput.amount);
  const currency = worthInput.currency || null;
  const worth = {
    amount: Number.isFinite(amount) ? amount : null,
    currency,
    label: worthInput.label || (Number.isFinite(amount) && currency ? formatMoney(amount, currency) : null),
  };
  const worthUsd = input.worthUsd ?? (worth.currency === 'USD' && worth.amount != null ? worth.amount : null);
  const description = input.description ? truncateText(cleanDescription(input.description), 700) : null;
  const instructions = input.instructions ? truncateText(cleanDescription(input.instructions), 500) : null;
  const isMystery = Boolean(input.isMystery);
  const isSeasonal = input.isSeasonal ?? isSeasonalText(title, description, input.seasonalHint || '');
  const discoveredAt = toIso(input.discoveredAt) || new Date().toISOString();
  const sources = [];
  const seenSources = new Set();
  for (const source of input.sources || []) {
    if (!source?.sourceId) continue;
    const key = `${source.sourceId}|${source.ref || ''}|${source.feed || ''}`;
    if (seenSources.has(key)) continue;
    seenSources.add(key);
    sources.push({
      sourceId: source.sourceId,
      name: source.name || source.sourceId,
      url: isSafeUrl(source.url) ? source.url : null,
      ref: source.ref ? String(source.ref) : null,
      feed: source.feed || null,
    });
  }
  const status = input.status || computeStatus({ startsAt, endsAt }, input.now ?? Date.now());
  const offer = {
    id: input.id || null,
    title,
    normalizedTitle: normalizeTitle(title),
    store,
    storeLabel: STORES[store],
    type,
    typeLabel: TYPE_LABELS[type],
    platforms,
    platformGroups: platformGroupsOf(platforms),
    isMobile: isMobileOffer(platforms),
    status,
    startsAt,
    endsAt,
    discoveredAt,
    updatedAt: toIso(input.updatedAt) || discoveredAt,
    claimUrl: isSafeUrl(input.claimUrl) ? input.claimUrl : null,
    claimVia: input.claimVia || 'direct',
    detailsUrl: isSafeUrl(input.detailsUrl) ? input.detailsUrl : null,
    imageUrl: isSafeUrl(input.imageUrl) ? input.imageUrl : null,
    description,
    instructions,
    worth,
    worthUsd: worthUsd != null && Number.isFinite(Number(worthUsd)) ? Math.round(Number(worthUsd) * 100) / 100 : null,
    genres: uniqueStrings(input.genres || [], 12),
    rating: input.rating ? cleanInline(input.rating, 120) : null,
    isMystery,
    isSeasonal: Boolean(isSeasonal),
    dropWindowHours: hours,
    isFlash: hours != null && hours * HOUR_MS <= FLASH_WINDOW_MS,
    confidence: input.confidence || 'aggregator',
    confidenceRank: CONFIDENCE_RANK[input.confidence || 'aggregator'] || 1,
    sourceRef: input.sourceRef ? String(input.sourceRef) : null,
    sources,
    sourceIds: [...new Set(sources.map((s) => s.sourceId))],
  };
  return offer;
}

function cleanDescription(value) {
  const text = String(value ?? '');
  return /<[a-z][\s\S]*>/i.test(text) ? stripHtml(text) : decodeEntities(text).replace(/\s+/g, ' ').trim();
}

function uniqueStrings(values, limit = 20) {
  const out = [];
  const seen = new Set();
  for (const raw of values || []) {
    const value = String(raw ?? '').trim();
    if (!value) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(value);
    if (out.length >= limit) break;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Source A — Epic Games Store official promotions                     */
/* ------------------------------------------------------------------ */

function flattenPromoGroups(groups) {
  const out = [];
  for (const group of groups || []) {
    for (const offer of group?.promotionalOffers || []) out.push(offer);
  }
  return out;
}

const EPIC_IMAGE_PREFERENCE = ['OfferImageWide', 'DieselStoreFrontWide', 'OfferImageTall', 'Thumbnail'];

function pickEpicImage(images) {
  const list = Array.isArray(images) ? images : [];
  for (const type of EPIC_IMAGE_PREFERENCE) {
    const hit = list.find((image) => image?.type === type && isSafeUrl(image.url));
    if (hit) return hit.url;
  }
  return list.find((image) => isSafeUrl(image?.url))?.url || null;
}

/** Build URL-safe Epic store page slugs. */
export function epicProductUrl(productSlug) {
  if (typeof productSlug !== 'string') return null;
  const slug = productSlug.trim();
  if (!slug || slug === '[]' || /[\[\]\s]/.test(slug) || slug.includes('..')) return null;
  if (!/^[a-z0-9][a-z0-9/_.-]*$/i.test(slug)) return null;
  return `https://store.epicgames.com/en-US/p/${slug.split('/').map(encodeURIComponent).join('/')}`;
}

export const EPIC_FREE_GAMES_URL = 'https://store.epicgames.com/en-US/free-games';

/**
 * Parse the official freeGamesPromotions payload.
 * Picks the active window (or the earliest upcoming window) per element.
 */
export function parseEpicPayload(payload, { now = Date.now(), fetchedAt = new Date().toISOString() } = {}) {
  const elements = payload?.data?.Catalog?.searchStore?.elements;
  if (!Array.isArray(elements)) throw new Error('Unexpected Epic payload: missing Catalog.searchStore.elements');
  const t = Number(now);
  const offers = [];

  for (const element of elements) {
    if (!element || typeof element !== 'object' || !element.title) continue;
    const promotions = element.promotions || {};
    const windows = [
      ...flattenPromoGroups(promotions.promotionalOffers),
      ...flattenPromoGroups(promotions.upcomingPromotionalOffers),
    ]
      .map((w) => ({ startDate: toIso(w.startDate), endDate: toIso(w.endDate) }))
      .filter((w) => w.startDate && w.endDate && Date.parse(w.endDate) > t - 14 * DAY_MS);
    if (!windows.length) continue;

    windows.sort((a, b) => Date.parse(a.startDate) - Date.parse(b.startDate));
    const active = windows.filter((w) => Date.parse(w.startDate) <= t && t < Date.parse(w.endDate));
    const upcoming = windows.filter((w) => t < Date.parse(w.startDate));
    const window = active.sort((a, b) => Date.parse(b.endDate) - Date.parse(a.endDate))[0] || upcoming[0];
    if (!window) continue;

    // Epic's backend sometimes prefixes internal labels such as "FSM " to public titles.
    const title = cleanInline(element.title, 140).replace(/^FSM\s+/i, '');
    const slug = epicProductUrl(element.productSlug) || epicProductUrl(element.urlSlug);
    const detailsUrl = slug || EPIC_FREE_GAMES_URL;
    const productUrl = epicProductUrl(element.productSlug);
    const urlSlug = typeof element.urlSlug === 'string' ? element.urlSlug : '';
    const total = element.price?.totalPrice || {};
    const original = Number(total.originalPrice);
    const currency = total.currencyCode || null;
    let worth = emptyWorth();
    if (Number.isFinite(original) && original > 0) {
      const amount = original / 100;
      worth = { amount, currency, label: formatMoney(amount, currency) };
    }
    const description = cleanDescription(element.description || '');
    const imageUrl = pickEpicImage(element.keyImages);
    const sources = [{ sourceId: 'epic-official', name: 'Epic Games Store', url: detailsUrl, ref: `${element.id || urlSlug || title}:${window.startDate}` }];
    const offer = makeOffer({
      title,
      store: 'epic',
      type: 'game',
      platforms: ['PC'],
      startsAt: window.startDate,
      endsAt: window.endDate,
      discoveredAt: fetchedAt,
      updatedAt: fetchedAt,
      claimUrl: productUrl || EPIC_FREE_GAMES_URL,
      claimVia: productUrl ? 'direct' : 'official-page',
      detailsUrl,
      imageUrl,
      description: description && description !== title ? description : null,
      worth,
      isMystery: /mystery\s*game/i.test(title) || /mysterygame/i.test(urlSlug),
      isSeasonal: isSeasonalText(title, description, urlSlug),
      confidence: 'official',
      sourceRef: sources[0].ref,
      sources,
      now: t,
    });
    offers.push(offer);
  }
  return offers;
}

/* ------------------------------------------------------------------ */
/* Source B — LootScraper Atom feeds                                   */
/* ------------------------------------------------------------------ */

const LOOT_SOURCE_STORE = {
  EPIC: 'epic',
  STEAM: 'steam',
  AMAZON: 'amazon',
  FAB: 'fab',
  GOG: 'gog',
  HUMBLE: 'humble',
};

const LOOT_TYPE = { GAME: 'game', LOOT: 'loot', ASSET: 'asset' };

/** Parse a single LootScraper Atom entry into an offer (or null if unusable). */
export function parseLootEntry(entry, { feedName = 'unknown', feedUrl = '', fetchedAt = new Date().toISOString(), now = Date.now() } = {}) {
  if (!entry?.title) return null;
  const claimUrl = typeof entry.link === 'string' ? entry.link.trim() : '';
  if (!isSafeUrl(claimUrl)) return null;

  const categories = Array.isArray(entry.categories) ? entry.categories : [];
  const terms = {};
  const genres = [];
  const platforms = [];
  let sourceLabel = null;
  for (const category of categories) {
    const term = String(category.term || '');
    const idx = term.indexOf(':');
    if (idx < 1) continue;
    const key = term.slice(0, idx).toLowerCase();
    const value = term.slice(idx + 1).trim();
    if (key === 'genre') genres.push(value);
    else if (key === 'platform') platforms.push(category.label || value);
    else if (key === 'source') sourceLabel = value.toUpperCase();
    else if (key === 'type') terms.type = value.toUpperCase();
  }

  if (!sourceLabel) {
    const prefix = feedName.split('_')[0];
    sourceLabel = prefix === 'amazon' ? 'AMAZON' : prefix.toUpperCase();
  }
  const store = LOOT_SOURCE_STORE[sourceLabel] || 'other';

  // "Epic Games (Game, PC) - Monument Valley 3"
  let title = entry.title;
  const titleMatch = entry.title.match(/^[^()]+\(([^)]*)\)\s+-\s+([\s\S]+)$/);
  let typeHint = '';
  if (titleMatch) {
    const [typePart] = titleMatch[1].split(',');
    typeHint = typePart.trim().toUpperCase();
    title = titleMatch[2];
  }
  title = cleanInline(title, 140);
  if (!title) return null;
  const type = LOOT_TYPE[terms.type || typeHint] || 'game';
  if (!platforms.length) platforms.push('PC');

  const html = String(entry.contentHtml || '');
  const plain = stripHtml(html);
  const lines = plain
    .split('\n')
    .map((line) => line.replace(/^\s*[•\-]\s*/, '').trim())
    .filter(Boolean);

  const dateLine = (label) => {
    const line = lines.find((l) => l.startsWith(label));
    const match = line?.match(/(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2})/);
    return match ? parseUtcMinute(match[1]) : null;
  };
  const startsAt = dateLine('Offer valid from:');
  let endsAt = dateLine('Offer valid to:');

  const imageUrl = html.match(/<img\b[^>]*\bsrc=["']([^"']+)["']/i)?.[1] || null;

  // Description can span several visual lines until the next labelled line.
  const descStart = lines.findIndex((l) => l.startsWith('Description:'));
  let description = null;
  if (descStart >= 0) {
    const parts = [lines[descStart].slice('Description:'.length).trim()];
    for (let i = descStart + 1; i < lines.length; i += 1) {
      if (/^(Genres|Ratings|Release date|Recommended price|About the game|\* Any information|Claim it now)/i.test(lines[i])) break;
      parts.push(lines[i]);
    }
    description = parts.filter(Boolean).join(' ').trim() || null;
  }

  const genreLine = lines.find((l) => l.startsWith('Genres:'));
  if (genreLine) {
    for (const genre of genreLine.slice('Genres:'.length).split(',')) genres.push(genre.trim());
  }
  const ratingLine = lines.find((l) => l.startsWith('Ratings:'));
  const rating = ratingLine ? ratingLine.slice('Ratings:'.length).trim() : null;

  let worth = emptyWorth();
  const priceLine = lines.find((l) => l.startsWith('Recommended price'));
  if (priceLine) {
    const match = priceLine.match(/([\d.,]+)\s*([A-Z]{3})\b/);
    if (match) worth = parseWorth(`${match[1]} ${match[2]}`);
  }

  // Some feeds omit the "Offer valid to" line for evergreen loot; keep those.
  if (endsAt && Date.parse(endsAt) < Number(now) - 14 * DAY_MS) return null;

  return makeOffer({
    title,
    store,
    type,
    platforms,
    startsAt,
    endsAt,
    discoveredAt: entry.publishedAt || entry.updatedAt || fetchedAt,
    updatedAt: entry.updatedAt || fetchedAt,
    claimUrl,
    claimVia: 'direct',
    detailsUrl: claimUrl,
    imageUrl,
    description,
    worth,
    genres,
    rating,
    isMystery: /mystery\s+game/i.test(title),
    confidence: 'curated',
    sourceRef: `lootscraper:${entry.id || claimUrl}`,
    sources: [{ sourceId: 'lootscraper', name: 'LootScraper', url: 'https://github.com/eikowagenknecht/lootscraper', ref: entry.id || claimUrl, feed: feedName }],
    now,
  });
}

/* ------------------------------------------------------------------ */
/* Source C — GamerPower public API                                    */
/* ------------------------------------------------------------------ */

const GAMERPOWER_MAX_AGE_DAYS = 120;

function mapGamerPowerType(rawType, rawTitle) {
  const type = String(rawType || '').toLowerCase();
  const title = String(rawTitle || '');
  if (type === 'game') return 'game';
  if (type === 'dlc') return /playtest|beta/i.test(title) ? 'playtest' : 'dlc';
  if (type === 'early access') return 'playtest';
  return null; // "Other" entries are ads/app listings or unverifiable noise.
}

/** Build normalized offers from GamerPower giveaway rows. */
export function parseGamerPower(items, { now = Date.now(), fetchedAt = new Date().toISOString() } = {}) {
  if (!Array.isArray(items)) throw new Error('Unexpected GamerPower payload: expected an array');
  const t = Number(now);
  const cutoff = t - GAMERPOWER_MAX_AGE_DAYS * DAY_MS;
  const offers = [];

  for (const item of items) {
    if (!item || typeof item !== 'object' || !item.title) continue;
    if (item.status && String(item.status).toLowerCase() !== 'active') continue;
    if (/^(?:gamerpower\b|giveaway alerts chrome extension)/i.test(item.title)) continue;
    const type = mapGamerPowerType(item.type, item.title);
    if (!type) continue;

    const publishedAt = parseGamerPowerDate(item.published_date);
    const endAt = parseGamerPowerDate(item.end_date);
    if (endAt && endAt <= new Date(t).toISOString()) continue;
    // Endless key drops stay "active" on GamerPower for years; only surface recent ones.
    if (!endAt && publishedAt && Date.parse(publishedAt) < cutoff) continue;

    const claimUrl = String(item.open_giveaway_url || item.open_giveaway || '').trim();
    if (!isSafeUrl(claimUrl)) continue;
    const detailsUrl = String(item.gamerpower_url || '').trim();

    const rawPlatforms = String(item.platforms || '')
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);
    const title = cleanGamerPowerTitle(item.title);
    const store = detectStore(item.title, rawPlatforms);
    const worth = parseWorth(item.worth);
    const imageUrl = String(item.image || item.thumbnail || '').trim();
    const description = stripHtml(item.description || '');
    const instructions = stripHtml(item.instructions || '');

    const sources = [{ sourceId: 'gamerpower', name: 'GamerPower', url: isSafeUrl(detailsUrl) ? detailsUrl : claimUrl, ref: String(item.id ?? claimUrl) }];
    const offer = makeOffer({
      title,
      store,
      type,
      platforms: rawPlatforms,
      startsAt: null,
      endsAt: endAt,
      discoveredAt: publishedAt || fetchedAt,
      updatedAt: fetchedAt,
      claimUrl,
      claimVia: 'aggregator',
      detailsUrl,
      imageUrl,
      description: description || null,
      instructions: instructions || null,
      worth,
      isMystery: false,
      isSeasonal: isSeasonalText(title, description),
      confidence: 'aggregator',
      sourceRef: `gamerpower:${item.id}`,
      sources,
      now: t,
    });
    offers.push(offer);
  }
  return offers;
}

/* ------------------------------------------------------------------ */
/* Merge + dedupe                                                      */
/* ------------------------------------------------------------------ */

function earliestIso(a, b) {
  const da = a ? Date.parse(a) : NaN;
  const db = b ? Date.parse(b) : NaN;
  if (Number.isFinite(da) && Number.isFinite(db)) return da <= db ? a : b;
  return Number.isFinite(da) ? a : Number.isFinite(db) ? b : null;
}

function mergeSourceLists(primary, incoming) {
  const out = [];
  const seen = new Set();
  for (const source of [...(primary || []), ...(incoming || [])]) {
    const key = `${source.sourceId}|${source.ref || ''}|${source.feed || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(source);
  }
  return out;
}

function mergePair(primary, incoming) {
  const platforms = normalizePlatforms([...(primary.platforms || []), ...(incoming.platforms || [])]);
  const genres = uniqueStrings([...(primary.genres || []), ...(incoming.genres || [])], 20);
  const type = reconcileType(primary.type, incoming.type);
  const worth =
    primary.worth?.amount == null && incoming.worth?.amount != null
      ? { ...incoming.worth }
      : { ...(primary.worth || emptyWorth()) };
  const startsAt = primary.startsAt || incoming.startsAt || null;
  const endsAt = primary.endsAt || incoming.endsAt || null;
  const hours = windowHours(startsAt, endsAt);
  const description =
    primary.description && primary.description.length >= (incoming.description?.length || 0)
      ? primary.description
      : incoming.description || primary.description || null;
  const sources = mergeSourceLists(primary.sources, incoming.sources);
  return {
    ...primary,
    title: primary.title || incoming.title,
    normalizedTitle: primary.normalizedTitle || incoming.normalizedTitle,
    type,
    typeLabel: TYPE_LABELS[type] || type,
    platforms,
    platformGroups: platformGroupsOf(platforms),
    isMobile: isMobileOffer(platforms),
    startsAt,
    endsAt,
    dropWindowHours: hours,
    isFlash: hours != null && hours * HOUR_MS <= FLASH_WINDOW_MS,
    discoveredAt: earliestIso(primary.discoveredAt, incoming.discoveredAt) || primary.discoveredAt,
    updatedAt: earliestIso(primary.updatedAt, incoming.updatedAt) || primary.updatedAt,
    claimUrl: primary.claimUrl || incoming.claimUrl,
    claimVia: primary.claimUrl ? primary.claimVia : incoming.claimVia,
    detailsUrl: primary.detailsUrl || incoming.detailsUrl || null,
    imageUrl: primary.imageUrl || incoming.imageUrl || null,
    description,
    instructions: primary.instructions || incoming.instructions || null,
    worth,
    worthUsd: primary.worthUsd ?? incoming.worthUsd ?? null,
    genres,
    rating: primary.rating || incoming.rating || null,
    isMystery: Boolean(primary.isMystery || incoming.isMystery),
    isSeasonal: Boolean(primary.isSeasonal || incoming.isSeasonal),
    sources,
    sourceIds: [...new Set(sources.map((s) => s.sourceId))],
  };
}

export function mergeKey(offer) {
  return `${offer.store}|${offer.normalizedTitle}`;
}

/**
 * Merge normalized offers from every source.
 * Official > curated > aggregator wins primary fields; evidence is unioned.
 */
export function mergeOffers(buckets, { now = Date.now() } = {}) {
  const t = Number(now);
  const all = buckets
    .flat()
    .filter((offer) => offer && offer.title && offer.store && offer.claimUrl && isSafeUrl(offer.claimUrl));
  const rankOf = (offer) => offer.confidenceRank || CONFIDENCE_RANK[offer.confidence] || 0;
  const ordered = [...all].sort((a, b) => {
    const rank = rankOf(b) - rankOf(a);
    if (rank !== 0) return rank;
    const ea = a.endsAt ? Date.parse(a.endsAt) : Number.POSITIVE_INFINITY;
    const eb = b.endsAt ? Date.parse(b.endsAt) : Number.POSITIVE_INFINITY;
    if (ea !== eb) return ea - eb;
    return String(a.sourceRef || '').localeCompare(String(b.sourceRef || ''));
  });

  const merged = new Map();
  for (const offer of ordered) {
    const key = mergeKey(offer);
    if (!merged.has(key)) merged.set(key, { ...offer, worth: { ...offer.worth } });
    else merged.set(key, mergePair(merged.get(key), offer));
  }

  const usedIds = new Set();
  const out = [];
  for (const offer of merged.values()) {
    const status = computeStatus(offer, t);
    // Keep recently ended offers so the UI can show an "Ended" tab; older ones go to the archive.
    if (status === 'expired' && offer.endsAt && Date.parse(offer.endsAt) < t - 14 * DAY_MS) continue;
    const hours = windowHours(offer.startsAt, offer.endsAt);
    let id = `${offer.store}-${slugify(offer.title)}`;
    if (usedIds.has(id)) {
      let n = 2;
      while (usedIds.has(`${id}-${n}`)) n += 1;
      id = `${id}-${n}`;
    }
    usedIds.add(id);
    const finalOffer = {
      ...offer,
      id,
      title: offer.title,
      normalizedTitle: offer.normalizedTitle || normalizeTitle(offer.title),
      storeLabel: STORES[offer.store] || STORES.other,
      typeLabel: TYPE_LABELS[offer.type] || offer.type,
      status,
      dropWindowHours: hours,
      isFlash: hours != null && hours * HOUR_MS <= FLASH_WINDOW_MS,
      isSeasonal: Boolean(offer.isSeasonal || isSeasonalText(offer.title, offer.description)),
      worth: offer.worth && typeof offer.worth === 'object' ? offer.worth : emptyWorth(),
      sources: offer.sources || [],
      sourceIds: [...new Set((offer.sources || []).map((s) => s.sourceId))],
    };
    delete finalOffer.confidenceRank;
    out.push(finalOffer);
  }

  const order = { live: 0, upcoming: 1, expired: 2 };
  out.sort((a, b) => {
    const diff = order[a.status] - order[b.status];
    if (diff !== 0) return diff;
    if (a.status === 'upcoming') {
      return (Date.parse(a.startsAt) || 0) - (Date.parse(b.startsAt) || 0) || a.title.localeCompare(b.title);
    }
    if (a.status === 'expired') {
      return (Date.parse(b.endsAt) || 0) - (Date.parse(a.endsAt) || 0) || a.title.localeCompare(b.title);
    }
    const ea = a.endsAt ? Date.parse(a.endsAt) : Number.POSITIVE_INFINITY;
    const eb = b.endsAt ? Date.parse(b.endsAt) : Number.POSITIVE_INFINITY;
    return ea - eb || a.title.localeCompare(b.title);
  });
  return out;
}
