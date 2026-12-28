/** Store metadata, text hygiene and title normalization helpers. */

export const STORES = {
  epic: 'Epic Games Store',
  steam: 'Steam',
  gog: 'GOG.com',
  amazon: 'Amazon Prime Gaming',
  itch: 'Itch.io',
  indiegala: 'IndieGala',
  fab: 'Fab',
  humble: 'Humble Bundle',
  microsoft: 'Microsoft Store',
  ubisoft: 'Ubisoft Connect',
  rockstar: 'Rockstar Games',
  stove: 'STOVE',
  mobile: 'Mobile stores',
  other: 'Other stores',
};

export const TYPE_LABELS = {
  game: 'Game',
  dlc: 'DLC',
  loot: 'Loot',
  asset: 'Asset',
  playtest: 'Playtest',
  other: 'Other',
};

export const TYPE_PRIORITY = ['game', 'dlc', 'asset', 'playtest', 'loot', 'other'];

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  rsquo: '’',
  lsquo: '‘',
  ldquo: '“',
  rdquo: '”',
  hellip: '…',
  copy: '©',
  reg: '®',
  trade: '™',
  euro: '€',
  pound: '£',
  times: '×',
};

/** Decode XML/HTML entities, including numeric ones. */
export function decodeEntities(input) {
  return String(input ?? '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, body) => {
    if (body[0] === '#') {
      const hex = body[1]?.toLowerCase() === 'x';
      const code = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
      if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
        try {
          return String.fromCodePoint(code);
        } catch {
          return match;
        }
      }
      return match;
    }
    const value = NAMED_ENTITIES[body.toLowerCase()];
    return value ?? match;
  });
}

/** Turn an HTML fragment into readable plain text, keeping some line breaks. */
export function stripHtml(input) {
  let text = String(input ?? '');
  text = text.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ');
  text = text.replace(/<br\s*\/?>/gi, '\n');
  text = text.replace(/<\/(p|div|li|ul|ol|h[1-6]|tr)>/gi, '\n');
  text = text.replace(/<li\b[^>]*>/gi, '• ');
  text = text.replace(/<[^>]+>/g, ' ');
  text = decodeEntities(text);
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function cleanInline(input, maxLength = 80) {
  return stripHtml(input).replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

function slugify(input, maxLength = 72) {
  const slug = String(input ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!slug) return 'offer';
  if (slug.length <= maxLength) return slug;
  return slug.slice(0, maxLength).replace(/-[^-]*$/, '') || slug.slice(0, maxLength);
}

export { slugify };

/** Normalize a title for dedupe across sources. */
export function normalizeTitle(input) {
  return String(input ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[®™©]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

const MONEY_LOCALE = { USD: 'en-US', EUR: 'en-IE', GBP: 'en-GB', CAD: 'en-CA', AUD: 'en-AU', JPY: 'ja-JP' };

export function formatMoney(amount, currency) {
  if (amount == null || !Number.isFinite(Number(amount)) || !currency) return null;
  const value = Number(amount);
  const code = String(currency).toUpperCase();
  try {
    return new Intl.NumberFormat(MONEY_LOCALE[code] || 'en-US', {
      style: 'currency',
      currency: code,
      minimumFractionDigits: value % 1 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${value.toFixed(2)} ${code}`;
  }
}

/** Parse "$14.99", "€ 5,99", "USD 10" or "N/A" into a worth object. */
export function parseWorth(input) {
  const raw = String(input ?? '').trim();
  const empty = { amount: null, currency: null, label: null };
  if (!raw || /^n\/?a$/i.test(raw)) return empty;
  let code = null;
  let numberText = null;
  let match;
  if ((match = raw.match(/^(?:[A-Z]{2,3}\s*)?[$\uFF04]\s*([\d.,]+)/))) {
    code = 'USD';
    numberText = match[1];
  } else if ((match = raw.match(/^([A-Z]{3})\s*([\d.,]+)/i))) {
    code = match[1].toUpperCase();
    numberText = match[2];
  } else if ((match = raw.match(/^€\s*([\d.,]+)/))) {
    code = 'EUR';
    numberText = match[1];
  } else if ((match = raw.match(/^£\s*([\d.,]+)/))) {
    code = 'GBP';
    numberText = match[1];
  } else if ((match = raw.match(/^([\d.,]+)\s*([A-Z]{3})/i))) {
    code = match[2].toUpperCase();
    numberText = match[1];
  }
  if (!code || !numberText) return empty;
  let normalized = numberText;
  if (normalized.includes(',') && normalized.includes('.')) {
    normalized = normalized.lastIndexOf(',') > normalized.lastIndexOf('.')
      ? normalized.replace(/\./g, '').replace(',', '.')
      : normalized.replace(/,/g, '');
  } else if (/^\d{1,3}(,\d{3})+$/.test(normalized)) {
    normalized = normalized.replace(/,/g, '');
  } else if (normalized.includes(',')) {
    normalized = normalized.replace(',', '.');
  }
  const amount = Number.parseFloat(normalized);
  if (!Number.isFinite(amount)) return empty;
  return { amount, currency: code, label: formatMoney(amount, code) };
}

const STORE_TITLE_PATTERNS = [
  ['epic', /\(epic games\)/i],
  ['steam', /\(steam\)/i],
  ['gog', /\(gog(?:\.com)?\)/i],
  ['itch', /\(itch\.?io\)/i],
  ['indiegala', /\(indiegala\)/i],
  ['amazon', /\((?:amazon|prime gaming)\)/i],
  ['stove', /\(stove\)/i],
  ['humble', /\(humble(?: bundle)?\)/i],
  ['fab', /\(fab\)/i],
];

const PLATFORM_STORE_TOKENS = [
  ['epic', /^epic games store$/i],
  ['steam', /^steam$/i],
  ['gog', /^gog(?:\.com)?$/i],
  ['itch', /^itch\.?io$/i],
  ['amazon', /^prime gaming$|^amazon/i],
  ['indiegala', /^indiegala$/i],
];

/**
 * Detect the primary store for a GamerPower-style item.
 * Title hints win, then the platform list is scanned in its original order.
 */
export function detectStore(title, rawPlatforms = []) {
  const text = String(title ?? '');
  for (const [store, pattern] of STORE_TITLE_PATTERNS) {
    if (pattern.test(text)) return store;
  }
  for (const platform of rawPlatforms) {
    for (const [store, pattern] of PLATFORM_STORE_TOKENS) {
      if (pattern.test(String(platform).trim())) return store;
    }
  }
  const joined = rawPlatforms.join(' ').toLowerCase();
  if (/android|ios|iphone|ipad|mobile/.test(joined)) return 'mobile';
  return 'other';
}

/** Display title for an aggregator entry: strip "(Steam) Giveaway" style noise. */
export function cleanGamerPowerTitle(rawTitle) {
  let title = String(rawTitle ?? '').trim();
  title = title.replace(/\s*\((?:epic games|steam|gog(?:\.com)?|itch\.?io|indiegala|amazon|prime gaming|stove|humble(?: bundle)?|fab|mobile|pc)\)\s*/gi, ' ');
  title = title.replace(/\s+giveaway\s*$/i, '');
  title = title.replace(/\s+key\s*$/i, '');
  title = title.replace(/\s+giveaway\s*$/i, '');
  title = title.replace(/\s+dlc\s*$/i, '');
  title = title.replace(/\s{2,}/g, ' ').replace(/\s+([:;,\-])/g, '$1').trim();
  if (!title) title = String(rawTitle ?? '').trim() || 'Untitled offer';
  return title;
}

/** Normalize platform strings, filtering empties and duplicating noise. */
export function normalizePlatforms(rawPlatforms) {
  const list = Array.isArray(rawPlatforms) ? rawPlatforms : [];
  const seen = new Map();
  for (const raw of list) {
    const name = String(raw ?? '').replace(/\s+/g, ' ').trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (!seen.has(key)) seen.set(key, name);
  }
  return [...seen.values()];
}

/** Pick the most descriptive type when two sources disagree. */
export function reconcileType(primaryType, otherType) {
  if (!primaryType) return otherType || 'other';
  if (!otherType) return primaryType;
  if (primaryType === otherType) return primaryType;
  if (primaryType === 'loot' && otherType === 'dlc') return 'dlc';
  if (primaryType === 'other') return otherType;
  return primaryType;
}

export function truncateText(text, maxLength = 700) {
  const value = String(text ?? '');
  if (value.length <= maxLength) return value;
  const cut = value.slice(0, maxLength);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > maxLength * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}
