/**
 * Pure, dependency-free helpers shared by the collector, the PWA and tests.
 * Keep this file browser-safe: no Node imports, no DOM access.
 */

export const SCHEMA_VERSION = 1;
export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;
export const FLASH_WINDOW_MS = 72 * HOUR_MS;

/** Normalize any date-ish value to an ISO string, or null. */
export function toIso(value) {
  if (value == null || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  const time = date.getTime();
  return Number.isFinite(time) ? date.toISOString() : null;
}

/** Only https (and http on localhost) URLs are allowed through to the UI. */
export function isSafeUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) return false;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:') return true;
    return url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
  } catch {
    return false;
  }
}

/**
 * Status is derived from time at read time so a cached page still flips a
 * drop from "upcoming" to "live" to "expired" without waiting for a rebuild.
 */
export function computeStatus(offer, now = Date.now()) {
  const t = now instanceof Date ? now.getTime() : Number(now);
  const starts = offer?.startsAt ? Date.parse(offer.startsAt) : NaN;
  const ends = offer?.endsAt ? Date.parse(offer.endsAt) : NaN;
  if (Number.isFinite(ends) && t >= ends) return 'expired';
  if (Number.isFinite(starts) && t < starts) return 'upcoming';
  if (!Number.isFinite(starts) && !Number.isFinite(ends)) {
    // No window at all: trust the collector's status (e.g. rolling key giveaways).
    return offer?.status === 'expired' ? 'expired' : 'live';
  }
  return 'live';
}

/** Hours between start and end when both exist, else null. */
export function windowHours(startsAt, endsAt) {
  const start = startsAt ? Date.parse(startsAt) : NaN;
  const end = endsAt ? Date.parse(endsAt) : NaN;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  return Math.round(((end - start) / HOUR_MS) * 10) / 10;
}

export function platformGroupOf(platform) {
  const p = String(platform || '').toLowerCase();
  if (!p) return 'other';
  if (/android|ios|iphone|ipad|mobile/.test(p)) return 'mobile';
  if (/playstation|xbox|nintendo|switch/.test(p)) return 'console';
  if (/\bvr\b|rift|quest|vive/.test(p)) return 'vr';
  if (/pc|windows|mac|linux|steam|epic|gog|itch|drm|amazon|humble|browser/.test(p)) return 'pc';
  return 'other';
}

export function platformGroupsOf(platforms = []) {
  const groups = new Set();
  for (const platform of platforms) groups.add(platformGroupOf(platform));
  return [...groups];
}

export function isMobileOffer(platforms = []) {
  return platforms.some((p) => platformGroupOf(p) === 'mobile');
}

const SEASONAL_PATTERN =
  /holiday|christmas|xmas|winter|mystery\s+game|advent|festive|new\s+year|no[eë]l|santa|snow|cozy|season|summer|spring|autumn|fall\s+sale|black\s+friday|lunar/i;

export function isSeasonalText(...parts) {
  return SEASONAL_PATTERN.test(parts.filter(Boolean).join(' '));
}

export function seasonKindForMonth(month) {
  if (month === 10 || month === 11 || month === 0) return 'winter';
  if (month >= 1 && month <= 4) return 'spring';
  if (month >= 5 && month <= 7) return 'summer';
  return 'autumn';
}

const SEASON_COPY = {
  winter: {
    kicker: "'TIS THE SEASON FOR FREE",
    label: (year) => `Holiday Drop Season ${year}`,
    tagline: 'Daily mystery drops, holiday freebies and limited-time giveaways across every store.',
    short: 'Holiday drops',
  },
  spring: {
    kicker: 'SPRING CLEANING, GAME EDITION',
    label: (year) => `Spring Refresh ${year}`,
    tagline: 'Fresh limited-time giveaways and store promotions as the shelves restock.',
    short: 'Spring refresh',
  },
  summer: {
    kicker: 'SUMMER, BUT MAKE IT FREE',
    label: (year) => `Summer of Freebies ${year}`,
    tagline: 'Long days, short windows — catch the season’s giveaways before they melt.',
    short: 'Summer drops',
  },
  autumn: {
    kicker: 'COZY SEASON, ZERO-DOLLAR GAMES',
    label: (year) => `Autumn Drops ${year}`,
    tagline: 'Cozy-season giveaways, store promos and short-window freebies in one place.',
    short: 'Autumn drops',
  },
};

/**
 * Season engine. Derives the active season from the calendar and live data,
 * then finds the next scheduled drop and the seasonal mystery cadence.
 */
export function detectSeason(offers = [], now = Date.now()) {
  const t = now instanceof Date ? now.getTime() : Number(now);
  const date = new Date(t);
  const month = date.getUTCMonth();
  const year = date.getUTCFullYear();
  const kind = seasonKindForMonth(month);
  const copy = SEASON_COPY[kind];

  const decorated = offers.map((offer) => ({ ...offer, _status: computeStatus(offer, t) }));
  const active = decorated.filter((o) => o._status === 'live' || o._status === 'upcoming');
  const seasonal = active.filter((o) => o.isSeasonal);
  const liveSeasonal = active.filter((o) => o.isSeasonal && o._status === 'live');
  const mystery = active.filter((o) => o.isMystery);
  const liveMystery = mystery.filter((o) => o._status === 'live');
  const upcoming = active
    .filter((o) => o._status === 'upcoming' && o.startsAt)
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  const next = upcoming[0] || null;

  const windows = mystery
    .map((o) => o.dropWindowHours)
    .filter((h) => Number.isFinite(h) && h > 0 && h <= 48);
  const cadenceHours = windows.length ? Math.round(windows.sort((a, b) => a - b)[Math.floor(windows.length / 2)]) : null;

  let rhythmLabel = 'Rolling store freebies';
  if (cadenceHours) rhythmLabel = `${cadenceHours}-hour mystery drops`;
  else if (seasonal.length) rhythmLabel = `${copy.short} are live`;

  const nextDrop = next
    ? {
        id: next.id,
        title: next.title,
        startsAt: next.startsAt,
        endsAt: next.endsAt || null,
        isMystery: Boolean(next.isMystery),
        store: next.store,
        storeLabel: next.storeLabel,
        imageUrl: next.imageUrl || null,
        claimUrl: next.claimUrl || null,
        dropWindowHours: next.dropWindowHours ?? null,
      }
    : null;

  return {
    id: `${kind}-${year}`,
    kind,
    label: copy.label(year),
    shortLabel: copy.short,
    kicker: copy.kicker,
    tagline: copy.tagline,
    isHolidaySeason: kind === 'winter',
    generatedFor: date.toISOString().slice(0, 10),
    seasonalCount: seasonal.length,
    liveSeasonalCount: liveSeasonal.length,
    mysteryCount: mystery.length,
    liveMysteryCount: liveMystery.length,
    upcomingMysteryCount: upcoming.filter((o) => o.isMystery).length,
    cadenceHours,
    rhythmLabel,
    nextDrop,
  };
}

/** Compact human duration for server-side text (client has its own live formatter). */
export function coarseDuration(ms) {
  if (!Number.isFinite(ms)) return '';
  const abs = Math.abs(ms);
  if (abs < 60_000) return 'under a minute';
  const days = Math.floor(abs / DAY_MS);
  const hours = Math.floor((abs % DAY_MS) / HOUR_MS);
  const minutes = Math.floor((abs % HOUR_MS) / 60_000);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

/** Generate stats used by both the data file and the UI. */
export function computeStats(offers = [], now = Date.now()) {
  const t = now instanceof Date ? now.getTime() : Number(now);
  let live = 0;
  let upcoming = 0;
  let expired = 0;
  let endingSoon = 0;
  let mysteryLive = 0;
  let liveWorthUsd = 0;
  const stores = {};
  for (const raw of offers) {
    const status = computeStatus(raw, t);
    if (status === 'live') {
      live += 1;
      if (raw.worthUsd) liveWorthUsd += raw.worthUsd;
      if (raw.isMystery) mysteryLive += 1;
      const ends = raw.endsAt ? Date.parse(raw.endsAt) : NaN;
      if (Number.isFinite(ends) && ends - t <= 24 * HOUR_MS) endingSoon += 1;
    } else if (status === 'upcoming') {
      upcoming += 1;
    } else {
      expired += 1;
    }
    const key = raw.store || 'other';
    stores[key] = (stores[key] || 0) + 1;
  }
  return {
    total: offers.length,
    live,
    upcoming,
    expired,
    endingSoon,
    mysteryLive,
    liveWorthUsd: Math.round(liveWorthUsd * 100) / 100,
    stores,
  };
}
