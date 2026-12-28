/**
 * Freebie Radar — progressive web app controller.
 * No framework, no build step, no third-party runtime JS.
 * All UI nodes and upstream strings are built via DOM APIs / textContent (no innerHTML).
 */
import {
  DAY_MS,
  HOUR_MS,
  computeStats,
  computeStatus,
  detectSeason,
  isSafeUrl,
  platformGroupOf,
  platformGroupsOf,
} from './core.js';

/* ───────────────────────────── constants ───────────────────────────── */

const PAGE_FIRST = 12;
const PAGE_FIRST_FEATURED = 14;
const PAGE_MORE = 12;
const DATA_URL = 'data/offers.json';
const LS_PREFIX = 'freebie-radar:v1:';
const ALERT_WINDOW_MS = 30 * 60_000;

const STORE_MONO = {
  epic: 'EPIC',
  steam: 'STEAM',
  gog: 'GOG',
  amazon: 'AMAZON',
  itch: 'ITCH.IO',
  indiegala: 'INDIE GALA',
  fab: 'FAB',
  humble: 'HUMBLE',
  microsoft: 'XBOX',
  ubisoft: 'UBISOFT',
  rockstar: 'ROCKSTAR',
  stove: 'STOVE',
  mobile: 'MOBILE',
  other: 'FREE',
};

const TYPE_NAMES = {
  game: 'Full game',
  dlc: 'DLC',
  loot: 'Loot',
  playtest: 'Playtest',
  asset: 'Asset',
  other: 'Offer',
};

const STATUS_WORDS = {
  live: ['live drop', 'live drops'],
  upcoming: ['upcoming drop', 'upcoming drops'],
  expired: ['ended offer', 'recently ended offers'],
  all: ['offer', 'offers'],
};

const SORT_LABELS = {
  ending: 'ending soonest',
  value: 'highest value',
  newest: 'newest first',
  az: 'A → Z',
};

/* Static SVG icon specs rendered via createElementNS (zero innerHTML). */
const ICONS = {
  heart: {
    attrs: { viewBox: '0 0 24 24', 'aria-hidden': 'true' },
    shapes: [['path', { d: 'M12 20.2 4.6 13a4.7 4.7 0 0 1 6.6-6.7l.8.8.8-.8A4.7 4.7 0 0 1 19.4 13L12 20.2Z' }]],
  },
  arrow: {
    attrs: {
      viewBox: '0 0 20 20',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '2',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    },
    shapes: [['path', { d: 'M4 10h12m-5-5 5 5-5 5' }]],
  },
  eye: {
    attrs: {
      viewBox: '0 0 20 20',
      width: '16',
      height: '16',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.8',
      'aria-hidden': 'true',
    },
    shapes: [
      ['path', { d: 'M1.8 10s3-5.2 8.2-5.2S18.2 10 18.2 10s-3 5.2-8.2 5.2S1.8 10 1.8 10Z' }],
      ['circle', { cx: '10', cy: '10', r: '2.3' }],
    ],
  },
  bell: {
    attrs: { viewBox: '0 0 20 20', width: '18', height: '18', 'aria-hidden': 'true' },
    shapes: [
      [
        'path',
        {
          d: 'M10 3a5 5 0 0 0-5 5v3l-1.5 2.5h13L15 11V8a5 5 0 0 0-5-5Zm0 14a2.2 2.2 0 0 0 2.1-1.5H7.9A2.2 2.2 0 0 0 10 17Z',
          fill: 'none',
          stroke: 'currentColor',
          'stroke-width': '1.7',
          'stroke-linejoin': 'round',
        },
      ],
    ],
  },
  calendar: {
    attrs: {
      viewBox: '0 0 20 20',
      width: '16',
      height: '16',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.8',
      'stroke-linecap': 'round',
      'aria-hidden': 'true',
    },
    shapes: [
      ['rect', { x: '3', y: '4.5', width: '14', height: '12.5', rx: '2' }],
      ['path', { d: 'M3 8.5h14M7 3v3M13 3v3' }],
    ],
  },
  check: {
    attrs: {
      viewBox: '0 0 20 20',
      width: '16',
      height: '16',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '2.2',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    },
    shapes: [['path', { d: 'm4 10.5 4 4 8-9' }]],
  },
  retry: {
    attrs: {
      viewBox: '0 0 20 20',
      width: '16',
      height: '16',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.9',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    },
    shapes: [['path', { d: 'M16.5 10a6.5 6.5 0 1 1-1.9-4.6M16.5 3.5v4h-4' }]],
  },
};

const state = {
  data: null,
  offers: [],
  season: null,
  stats: null,
  health: null,
  now: Date.now(),
  loadedAt: 0,
  refreshing: false,
  lastAutoRefresh: 0,
  visible: 0,
  selectedId: null,
  deferredPrompt: null,
  alerts: readFlag('alerts'),
  claimed: readSet('claimed'),
  favorites: readSet('favorites'),
  notified: readSet('notified'),
  filter: {
    status: 'live',
    type: 'all',
    platform: 'all',
    seasonal: false,
    hideClaimed: false,
    query: '',
    sort: 'ending',
  },
};

const $ = (selector, scope = document) => scope.querySelector(selector);
const $$ = (selector, scope = document) => [...scope.querySelectorAll(selector)];

const dom = {};

/* ───────────────────────────── tiny DOM helper ───────────────────────── */

/**
 * Create an element via DOM APIs only.
 */
function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value == null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key === 'text') node.textContent = value;
    else if (key === 'style') node.setAttribute('style', value);
    else node.setAttribute(key, value === true ? '' : String(value));
  }
  append(node, children);
  return node;
}

function append(node, children) {
  for (const child of children) {
    if (child == null || child === false) continue;
    if (Array.isArray(child)) append(node, child);
    else if (child instanceof Node) node.appendChild(child);
    else node.appendChild(document.createTextNode(String(child)));
  }
}

const SVG_NS = 'http://www.w3.org/2000/svg';
function svgEl(tag, attrs = {}, ...children) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value == null || value === false) continue;
    if (key === 'text') node.textContent = value;
    else node.setAttribute(key, String(value));
  }
  append(node, children);
  return node;
}

/* ───────────────────────────── persistence ───────────────────────────── */

function readSet(name) {
  try {
    const raw = JSON.parse(localStorage.getItem(`${LS_PREFIX}${name}`) || '[]');
    return new Set(Array.isArray(raw) ? raw.filter((item) => typeof item === 'string') : []);
  } catch {
    return new Set();
  }
}

function writeSet(name, set) {
  try {
    localStorage.setItem(`${LS_PREFIX}${name}`, JSON.stringify([...set]));
  } catch {
    /* storage can be unavailable in private modes — degrade silently */
  }
}

function readFlag(name) {
  try {
    return localStorage.getItem(`${LS_PREFIX}${name}`) === '1';
  } catch {
    return false;
  }
}

function writeFlag(name, value) {
  try {
    localStorage.setItem(`${LS_PREFIX}${name}`, value ? '1' : '0');
  } catch {
    /* ignore */
  }
}

/* ───────────────────────────── formatting ───────────────────────────── */

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad2 = (n) => String(n).padStart(2, '0');

function parseTime(value) {
  const ms = value ? Date.parse(value) : NaN;
  return Number.isFinite(ms) ? ms : null;
}

function formatUsd(value) {
  if (!Number.isFinite(value)) return '—';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: value % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(value);
}

function formatUsdCompact(value) {
  if (!Number.isFinite(value) || value <= 0) return '$0';
  if (value >= 1000) return `$${(value / 1000).toFixed(1)}k`;
  return `$${Math.round(value)}`;
}

function worthLabel(offer) {
  if (!offer) return null;
  if (Number.isFinite(offer.worthUsd) && offer.worthUsd > 0) return formatUsd(offer.worthUsd);
  if (offer.worth?.amount > 0 && offer.worth?.label) return offer.worth.label;
  return null;
}

function formatUtc(iso, { year = false } = {}) {
  const ms = parseTime(iso);
  if (ms == null) return 'TBA';
  const d = new Date(ms);
  const currentYear = new Date(state.now).getUTCFullYear();
  const yearPart = year || d.getUTCFullYear() !== currentYear ? ` ${d.getUTCFullYear()}` : '';
  return `${d.getUTCDate()} ${MONTHS_SHORT[d.getUTCMonth()]}${yearPart} · ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())} UTC`;
}

function formatTimeUtc(iso) {
  const ms = parseTime(iso);
  if (ms == null) return '—';
  const d = new Date(ms);
  return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())} UTC`;
}

function formatClock(ms) {
  const abs = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(abs / 86400);
  const hh = Math.floor((abs % 86400) / 3600);
  const mm = Math.floor((abs % 3600) / 60);
  const ss = abs % 60;
  return `${d > 0 ? `${d}d ` : ''}${pad2(hh)}:${pad2(mm)}:${pad2(ss)}`;
}

/** Compact human countdown used in pills, timeline and announcements. */
function countdownWords(ms) {
  const abs = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(abs / 86400);
  const hh = Math.floor((abs % 86400) / 3600);
  const mm = Math.floor((abs % 3600) / 60);
  const ss = abs % 60;
  if (d >= 1) return `${d}d ${hh}h`;
  if (hh >= 1) return `${hh}h ${pad2(mm)}m`;
  if (mm >= 1) return `${mm}m ${pad2(ss)}s`;
  return `${ss}s`;
}

function shortText(value, max = 220) {
  const clean = String(value || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  return `${cut.slice(0, lastSpace > max * 0.6 ? lastSpace : max).trimEnd()}…`;
}

function fallbackDescription(offer) {
  if (offer.description) return offer.description;
  if (offer.type === 'dlc') return `A free ${offer.storeLabel} add-on for a limited time. Check the store page for the exact contents and how to add it to your library.`;
  if (offer.type === 'loot') return `Free in-game loot from ${offer.storeLabel}. Open the claim page to see which items are included and how to redeem them.`;
  if (offer.type === 'playtest') return `A free playtest opportunity via ${offer.storeLabel}. Availability can be limited — follow the store page for access details.`;
  if (offer.type === 'asset') return `A free asset pack for creators, available for a limited time on ${offer.storeLabel}.`;
  return `Free for a limited time on ${offer.storeLabel}. Confirm the offer details on the store page before claiming.`;
}

/* ───────────────────────────── derived views ─────────────────────────── */

function rebuildDerived() {
  state.offers = state.data.offers.map((offer) => ({ ...offer, status: computeStatus(offer, state.now) }));
  state.season = detectSeason(state.offers, state.now);
  state.stats = computeStats(state.offers, state.now);
  state.health = state.data.health || {
    status: 'fresh',
    sourcesOk: state.data.sources?.length || 0,
    sourcesTotal: state.data.sources?.length || 0,
    staleSources: [],
  };
  state.seasonId = state.season.id;
}

/** Detect live/upcoming/expired transitions without waiting for the next deploy. */
function syncStatuses(now) {
  if (!state.data) return false;
  let changed = false;
  const next = state.offers.map((offer) => {
    const status = computeStatus(offer, now);
    if (status === offer.status) return offer;
    changed = true;
    return { ...offer, status };
  });
  if (changed) {
    state.offers = next;
    state.season = detectSeason(next, now);
    state.stats = computeStats(next, now);
    state.seasonId = state.season.id;
  }
  return changed;
}

function deadlineInfo(offer, now = state.now) {
  const status = computeStatus(offer, now);
  const start = parseTime(offer.startsAt);
  const end = parseTime(offer.endsAt);
  if (status === 'expired') {
    if (end != null) {
      const ago = now - end;
      if (ago < 7 * DAY_MS) return { text: `Ended ${countdownWords(ago)} ago`, cls: 'deadline--ended', kind: 'ended' };
    }
    return { text: 'Offer ended', cls: 'deadline--ended', kind: 'ended' };
  }
  if (status === 'upcoming') {
    const ms = start != null ? Math.max(0, start - now) : 0;
    return { text: `Starts in ${countdownWords(ms)}`, cls: 'deadline--upcoming', kind: 'start' };
  }
  if (end != null) {
    const ms = Math.max(0, end - now);
    let cls = '';
    if (ms <= 2 * HOUR_MS) cls = 'deadline--urgent';
    else if (ms <= 24 * HOUR_MS) cls = 'deadline--soon';
    return { text: `Ends in ${countdownWords(ms)}`, cls, kind: 'end' };
  }
  return { text: 'Ongoing · no end date', cls: '', kind: 'none' };
}

function badgesFor(offer, { detail = false } = {}) {
  const badges = [];
  if (offer.status === 'live') {
    badges.push(h('span', { class: 'badge badge--live' }, h('span', { class: 'badge__dot' }), 'Live now'));
  } else if (offer.status === 'upcoming') {
    badges.push(h('span', { class: 'badge badge--upcoming' }, 'Upcoming'));
  } else {
    badges.push(h('span', { class: 'badge badge--ended' }, 'Ended'));
  }
  if (offer.isMystery) badges.push(h('span', { class: 'badge badge--mystery' }, '✦ Mystery'));
  if (offer.isFlash && offer.status !== 'expired') badges.push(h('span', { class: 'badge badge--flash' }, 'Flash · ≤72h'));
  if (offer.isSeasonal) badges.push(h('span', { class: 'badge badge--season' }, 'Seasonal'));
  if (state.claimed.has(offer.id)) badges.push(h('span', { class: 'badge badge--claimed' }, '✓ Claimed'));
  if (!detail && badges.length > 4) return badges.slice(0, 4);
  return badges;
}

function matchesQuery(offer, query) {
  if (!query) return true;
  const haystack = [
    offer.title,
    offer.storeLabel,
    offer.typeLabel,
    offer.description || '',
    ...(offer.genres || []),
    ...(offer.platforms || []),
  ]
    .join(' ')
    .toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((term) => haystack.includes(term));
}

function passesFilter(offer, filter, { ignoreStatus = false, query = null } = {}) {
  if (!ignoreStatus && filter.status !== 'all' && offer.status !== filter.status) return false;
  if (filter.type !== 'all' && offer.type !== filter.type) return false;
  if (filter.platform !== 'all' && !platformGroupsOf(offer.platforms).includes(filter.platform)) return false;
  if (filter.seasonal && !offer.isSeasonal) return false;
  if (filter.hideClaimed && state.claimed.has(offer.id)) return false;
  return matchesQuery(offer, query == null ? filter.query : query);
}

function endingSort(a, b) {
  const order = { live: 0, upcoming: 1, expired: 2 };
  const diff = order[a.status] - order[b.status];
  if (diff !== 0) return diff;
  if (a.status === 'upcoming') {
    return (parseTime(a.startsAt) ?? Infinity) - (parseTime(b.startsAt) ?? Infinity) || a.title.localeCompare(b.title);
  }
  if (a.status === 'expired') {
    return (parseTime(b.endsAt) ?? 0) - (parseTime(a.endsAt) ?? 0) || a.title.localeCompare(b.title);
  }
  return (parseTime(a.endsAt) ?? Infinity) - (parseTime(b.endsAt) ?? Infinity) || a.title.localeCompare(b.title);
}

function sortOffers(list, sort) {
  const copy = [...list];
  if (sort === 'value') {
    copy.sort((a, b) => (b.worthUsd ?? -1) - (a.worthUsd ?? -1) || endingSort(a, b));
  } else if (sort === 'newest') {
    copy.sort((a, b) => (parseTime(b.discoveredAt) ?? 0) - (parseTime(a.discoveredAt) ?? 0) || a.title.localeCompare(b.title));
  } else if (sort === 'az') {
    copy.sort((a, b) => a.title.localeCompare(b.title));
  } else {
    copy.sort(endingSort);
  }
  return copy;
}

function computeView() {
  const filter = state.filter;
  // Tab counts respect every active filter except the status itself.
  const counts = {};
  for (const status of ['live', 'upcoming', 'expired']) {
    counts[status] = state.offers.filter(
      (offer) => offer.status === status && passesFilter(offer, filter, { ignoreStatus: true }),
    ).length;
  }
  counts.all = counts.live + counts.upcoming + counts.expired;

  let list = state.offers.filter((offer) => passesFilter(offer, filter));
  list = sortOffers(list, filter.sort);

  const isDefaultView =
    filter.status === 'live' &&
    filter.type === 'all' &&
    filter.platform === 'all' &&
    !filter.seasonal &&
    !filter.hideClaimed &&
    !filter.query.trim() &&
    filter.sort === 'ending';

  let featured = null;
  if (isDefaultView && list.length > 2) {
    featured =
      list.find((offer) => offer.isMystery && offer.status === 'live') ||
      list.find((offer) => offer.isSeasonal && offer.isFlash) ||
      list.find((offer) => offer.confidence === 'official') ||
      null;
    if (featured) list = [featured, ...list.filter((offer) => offer.id !== featured.id)];
  }
  return { counts, list, featured };
}

/* ───────────────────────────── rendering: chrome ─────────────────────── */

function renderTicker() {
  if (!state.data) return;
  const { stats, season, health } = state;
  const nextRel = season.nextDrop ? `next drop in ${countdownWords(parseTime(season.nextDrop.startsAt) - state.now)}` : 'no drop scheduled yet';
  const strong = (text) => h('strong', { text });
  const item = (...children) => h('span', { class: 'ticker__item' }, ...children);
  const group = h(
    'div',
    { class: 'ticker__group' },
    item(h('span', { class: 'pulse' }), strong(`${stats.live} live`), ' freebies on the radar'),
    item(strong(season.rhythmLabel.toUpperCase()), ` · ${nextRel}`),
    item(strong(`${season.seasonalCount} seasonal`), ` flagged · ${season.mysteryCount} mystery`),
    item('TOTAL KNOWN VALUE ', strong(formatUsd(stats.liveWorthUsd))),
    item(
      strong(`${health.sourcesOk}/${health.sourcesTotal} sources`),
      health.status === 'fresh' ? ' fresh' : health.status === 'partial' ? ' fresh · some stale' : ' stale',
      ` · synced ${formatTimeUtc(state.data.generatedAt)}`,
    ),
    item('NO ADS · NO ACCOUNT · ', strong('MIT LICENSED')),
    item('AUTOMATED REFRESHES BY ', strong('GITHUB ACTIONS')),
    item('ZERO RUNTIME DEPENDENCIES · ', strong('OPEN DATA')),
  );
  dom.tickerTrack.replaceChildren(group, group.cloneNode(true));
  dom.tickerTrack.style.animationDuration = `${Math.max(34, group.childElementCount * 7)}s`;
}

function renderHeroCopy() {
  if (!state.season) return;
  const { season } = state;
  dom.heroKicker.replaceChildren(h('span', { class: 'pulse' }), `${season.label} · ${season.rhythmLabel}`);
  dom.heroLede.textContent = `${season.tagline} One calm, ad-free radar for every free game, DLC and mystery drop worth your time — merged without duplicates and timed to the minute.`;
}

function renderRadarStatic() {
  const tickGroup = $('#radarTicks');
  const ticks = [];
  for (let i = 0; i < 72; i += 1) {
    const angle = (i * 5 * Math.PI) / 180;
    const major = i % 6 === 0;
    const r1 = major ? 197 : 206;
    const r2 = 217;
    ticks.push(
      svgEl('line', {
        class: `radar__tick${major ? ' radar__tick--major' : ''}`,
        x1: (240 + r1 * Math.sin(angle)).toFixed(2),
        y1: (240 - r1 * Math.cos(angle)).toFixed(2),
        x2: (240 + r2 * Math.sin(angle)).toFixed(2),
        y2: (240 - r2 * Math.cos(angle)).toFixed(2),
      }),
    );
  }
  tickGroup.replaceChildren(...ticks);
}

function hashString(value) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function renderRadarBlips() {
  const group = $('#radarBlips');
  if (!state.offers.length) {
    group.replaceChildren();
    return;
  }
  const active = state.offers
    .filter((offer) => offer.status === 'live')
    .sort(
      (a, b) =>
        Number(Boolean(b.isMystery)) - Number(Boolean(a.isMystery)) ||
        Number(Boolean(b.isSeasonal)) - Number(Boolean(a.isSeasonal)) ||
        (b.worthUsd ?? 0) - (a.worthUsd ?? 0),
    )
    .slice(0, 11);
  const shapes = active.map((offer, index) => {
    const hash = hashString(offer.id);
    const angle = (((index * 137.5 + (hash % 47) - 23) % 360) + 360) % 360 * (Math.PI / 180);
    const radius = 102 + ((hash >>> 5) % 92);
    const x = (240 + radius * Math.cos(angle)).toFixed(1);
    const y = (240 + radius * Math.sin(angle)).toFixed(1);
    const mystery = Boolean(offer.isMystery);
    const delay = `${(-((hash % 10) / 10) * 3).toFixed(2)}s`;
    return svgEl(
      'g',
      {},
      svgEl('circle', {
        class: `radar__blip-ring${mystery ? ' radar__blip-ring--mystery' : ''}`,
        cx: x,
        cy: y,
        r: mystery ? 8 : 5.5,
        style: `animation-delay:${delay}`,
      }),
      svgEl('circle', {
        class: `radar__blip${mystery ? ' radar__blip--mystery' : ''}`,
        cx: x,
        cy: y,
        r: mystery ? 5.2 : 3.8,
        style: `animation-delay:${delay}`,
      }),
      svgEl('title', { text: offer.title }),
    );
  });
  group.replaceChildren(...shapes);
}

function dialTarget() {
  if (state.season?.nextDrop) {
    const drop = state.season.nextDrop;
    return {
      overline: drop.isMystery ? 'Next mystery drop' : 'Next scheduled drop',
      name: drop.title,
      when: drop.startsAt,
      dateText: formatUtc(drop.startsAt, { year: false }),
      isMystery: Boolean(drop.isMystery),
    };
  }
  const next = state.offers
    .filter((offer) => offer.status === 'upcoming' && parseTime(offer.startsAt))
    .sort((a, b) => parseTime(a.startsAt) - parseTime(b.startsAt))[0];
  if (next) {
    return {
      overline: 'Next scheduled drop',
      name: next.title,
      when: next.startsAt,
      dateText: formatUtc(next.startsAt, { year: false }),
    };
  }
  const ending = state.offers
    .filter((offer) => offer.status === 'live' && parseTime(offer.endsAt))
    .sort((a, b) => parseTime(a.endsAt) - parseTime(b.endsAt))[0];
  if (ending) {
    return {
      overline: 'Next deadline',
      name: ending.title,
      when: ending.endsAt,
      dateText: `ends ${formatUtc(ending.endsAt, { year: false })}`,
    };
  }
  return null;
}

function updateDial() {
  if (!dom.dialCountdown) return;
  const target = state.offers.length ? dialTarget() : null;
  if (!target) {
    dom.dialOverline.textContent = 'Radar clear';
    dom.dialCountdown.textContent = '--:--:--';
    dom.dialDropName.textContent = 'No scheduled drops right now';
    dom.dialDropDate.textContent = 'Scanning stores continuously';
    return;
  }
  const ms = (parseTime(target.when) ?? state.now) - state.now;
  dom.dialOverline.textContent = target.overline;
  dom.dialCountdown.textContent = formatClock(ms);
  dom.dialDropName.textContent = target.name;
  dom.dialDropDate.textContent = target.dateText;
  dom.dialCountdown.setAttribute('aria-label', `${formatClock(ms)} until ${target.name}`);
}

function renderScoreboard() {
  const { stats, season } = state;
  dom.statLive.textContent = String(stats.live);
  dom.statLiveNote.textContent = `${Object.keys(stats.stores).length} stores · ${season.seasonalCount} seasonal`;
  dom.statUpcoming.textContent = String(stats.upcoming);
  dom.statUpcomingNote.textContent = season.upcomingMysteryCount
    ? `${season.upcomingMysteryCount} mystery drop${season.upcomingMysteryCount === 1 ? '' : 's'} queued`
    : 'scheduled drops';
  dom.statMystery.textContent = String(season.liveMysteryCount);
  dom.statMysteryNote.textContent = season.cadenceHours
    ? `${season.mysteryCount} on radar · ${season.cadenceHours}h cadence`
    : `${season.mysteryCount} seasonal surprises tracked`;
  dom.statValue.textContent = formatUsdCompact(stats.liveWorthUsd);
  dom.statValue.title = `${formatUsd(stats.liveWorthUsd)} total known value across live offers`;
  dom.statValueNote.textContent = `total known value, live${stats.liveWorthUsd > 1000 ? '' : ''}`;
  dom.statEnding.textContent = String(stats.endingSoon);
  dom.statEndingNote.textContent = stats.endingSoon === 1 ? 'worth claiming in the next 24h' : 'worth claiming in the next 24h';
}

/* ───────────────────────────── rendering: cards ──────────────────────── */

function buildIconSvg(icon) {
  const spec = ICONS[icon];
  return svgEl(
    'svg',
    spec.attrs,
    ...spec.shapes.map(([tag, attrs]) => svgEl(tag, attrs)),
  );
}

function iconNode(icon) {
  return h('span', { class: 'icon' }, buildIconSvg(icon));
}

function buildCard(offer, featured = false) {
  const status = offer.status;
  const claimed = state.claimed.has(offer.id);
  const fav = state.favorites.has(offer.id);
  const worth = worthLabel(offer);
  const imgUrl = isSafeUrl(offer.imageUrl) ? offer.imageUrl : null;
  const claimUrl = isSafeUrl(offer.claimUrl) ? offer.claimUrl : null;

  const media = h('div', { class: 'card__media' });
  media.append(
    h(
      'div',
      { class: 'card__fallback', 'aria-hidden': 'true' },
      h('span', { text: STORE_MONO[offer.store] || 'FREE' }),
      h('span', { class: 'card__fallback-label', text: `${offer.storeLabel} · free offer` }),
    ),
  );
  if (imgUrl) {
    const img = h('img', {
      src: imgUrl,
      alt: '',
      loading: featured ? 'eager' : 'lazy',
      decoding: 'async',
      referrerpolicy: 'no-referrer',
      width: '640',
      height: '400',
    });
    img.addEventListener('error', () => media.classList.add('has-fallback'), { once: true });
    media.append(img);
  } else {
    media.classList.add('has-fallback');
  }
  media.append(h('div', { class: 'card__badges' }, badgesFor(offer)));
  media.append(
    h(
      'button',
      {
        class: 'fav',
        type: 'button',
        'data-action': 'favorite',
        'data-id': offer.id,
        'aria-pressed': fav ? 'true' : 'false',
        'aria-label': `${fav ? 'Remove' : 'Save'} ${offer.title} ${fav ? 'from' : 'to'} favorites`,
        title: fav ? 'Remove from favorites' : 'Save to favorites',
      },
      buildIconSvg('heart'),
    ),
  );
  if (featured) {
    media.append(h('span', { class: 'spotlight-tag' }, '✦ On the radar'));
  }

  const deadline = deadlineInfo(offer);
  let claimNode;
  if (claimUrl && status !== 'expired') {
    const label = status === 'upcoming' ? 'Preview drop' : claimed ? 'Open store' : 'Claim free';
    claimNode = h(
      'a',
      {
        class: `claim-btn${claimed ? ' claim-btn--claimed' : ''}`,
        href: claimUrl,
        target: '_blank',
        rel: 'noopener noreferrer',
        'data-claim-id': offer.id,
        'aria-label': `${label}: ${offer.title} at ${offer.storeLabel} (opens in a new tab)`,
      },
      label,
      iconNode('arrow'),
    );
  } else {
    claimNode = h('span', { class: 'claim-btn claim-btn--disabled', 'aria-disabled': 'true' }, status === 'expired' ? 'Offer ended' : 'Link unavailable');
  }

  const desc = shortText(offer.description || fallbackDescription(offer), featured ? 300 : 190);

  const body = h(
    'div',
    { class: 'card__body' },
    h(
      'div',
      { class: 'card__meta' },
      h('span', { class: 'store-chip', text: offer.storeLabel }),
      h('span', { class: 'type-label', text: TYPE_NAMES[offer.type] || offer.typeLabel || 'Offer' }),
    ),
    h('h3', { class: 'card__title' }, h('button', { type: 'button', 'data-action': 'open', 'data-id': offer.id, text: offer.title })),
    h('p', { class: 'card__desc', text: desc }),
    h(
      'div',
      { class: 'card__facts' },
      h('span', {
        class: `deadline ${deadline.cls}`.trim(),
        'data-deadline-id': offer.id,
        text: deadline.text,
      }),
      worth ? h('span', { class: 'worth', text: `${worth} value` }) : null,
    ),
    h(
      'div',
      { class: 'card__actions' },
      claimNode,
      h('button', { class: 'detail-btn', type: 'button', 'data-action': 'open', 'data-id': offer.id, 'aria-label': `Details for ${offer.title}`, text: 'Details' }),
    ),
  );

  return h(
    'article',
    {
      class: `card${claimed ? ' is-claimed' : ''}${status === 'expired' ? ' is-ended' : ''}`,
      'data-id': offer.id,
      'data-store': offer.store,
      'data-status': status,
      'data-featured': featured ? 'true' : null,
      'aria-label': `${offer.title} — ${offer.storeLabel}`,
    },
    media,
    body,
  );
}

function buildEmptyState() {
  const filter = state.filter;
  let title = 'Nothing matches those filters';
  let copy = 'Loosen a filter or clear the search to see the rest of the radar.';
  if (filter.query.trim()) {
    title = 'No drops match that search';
    copy = `We couldn’t find a live offer for “${shortText(filter.query, 40)}”. Try a shorter word, or search all statuses.`;
  } else if (filter.status === 'upcoming') {
    title = 'No upcoming drops announced yet';
    copy = 'Stores usually reveal the next seasonal drop within 24 hours. Check Live now, or leave this tab open — it updates itself.';
  } else if (filter.status === 'expired') {
    title = 'No recently ended offers';
    copy = 'Expired offers stay listed for 14 days so you can see what you missed.';
  } else if (filter.hideClaimed && state.claimed.size > 0) {
    title = 'You’ve claimed everything that matches';
    copy = 'Nice work. Turn off “Hide claimed” to review the offers you already grabbed.';
  }
  return h(
    'div',
    { class: 'empty-state' },
    h('div', { class: 'empty-state__glyph', 'aria-hidden': 'true', text: '◌' }),
    h('h3', { text: title }),
    h('p', { text: copy }),
    h('button', { class: 'btn btn--primary', type: 'button', 'data-action': 'clear-filters', text: 'Clear all filters' }),
  );
}

function renderGrid() {
  if (!state.data) return;
  const { counts, list, featured } = computeView();
  const filter = state.filter;

  // Tabs + counts
  for (const tab of $$('.tab', dom.toolbar)) {
    const active = tab.dataset.status === filter.status;
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-selected', active ? 'true' : 'false');
    tab.tabIndex = active ? 0 : -1;
  }
  for (const countNode of $$('.tab__count', dom.toolbar)) {
    countNode.textContent = String(counts[countNode.dataset.count] ?? 0);
  }

  // Chips + toggles (keeps state in sync when Clear filters is used)
  for (const chip of $$('[data-type]', dom.toolbar)) chip.classList.toggle('is-active', chip.dataset.type === filter.type);
  for (const chip of $$('[data-platform]', dom.toolbar)) chip.classList.toggle('is-active', chip.dataset.platform === filter.platform);
  dom.seasonalToggle.setAttribute('aria-pressed', filter.seasonal ? 'true' : 'false');
  dom.claimedToggle.setAttribute('aria-pressed', filter.hideClaimed ? 'true' : 'false');
  if (dom.searchInput.value !== filter.query) dom.searchInput.value = filter.query;
  if (dom.sortSelect.value !== filter.sort) dom.sortSelect.value = filter.sort;

  const firstPage = featured ? PAGE_FIRST_FEATURED : PAGE_FIRST;
  const limit = state.visible > 0 ? state.visible : firstPage;
  const shown = list.slice(0, limit);

  if (shown.length === 0) {
    dom.dropGrid.replaceChildren(buildEmptyState());
    dom.dropGrid.setAttribute('aria-busy', 'false');
  } else {
    const nodes = shown.map((offer) => buildCard(offer, featured && offer.id === featured.id));
    dom.dropGrid.replaceChildren(...nodes);
    dom.dropGrid.setAttribute('aria-busy', 'false');
  }

  // Result summary
  const words = STATUS_WORDS[filter.status] || STATUS_WORDS.all;
  const word = list.length === 1 ? words[0] : words[1];
  const summary = [];
  summary.push('Showing ', h('strong', { text: String(shown.length) }), ' of ', h('strong', { text: String(list.length) }), ` ${word}`);
  if (filter.query.trim()) summary.push(' for ', h('strong', { text: `“${shortText(filter.query, 30)}”` }));
  summary.push(` · ${SORT_LABELS[filter.sort] || filter.sort}`);
  if (state.season && (filter.seasonal || filter.status === 'live')) {
    summary.push(` · ${state.season.shortLabel || state.season.label}`);
  }
  dom.resultsSummary.replaceChildren(...summary);

  const remaining = list.length - shown.length;
  dom.loadMoreBtn.hidden = remaining <= 0;
  dom.loadMoreBtn.textContent = remaining > 0 ? `Load ${Math.min(PAGE_MORE, remaining)} more · ${remaining} remaining` : 'All caught up';
}

function updateDeadlines() {
  if (!state.offers.length) return;
  const byId = state.offerById || (state.offerById = new Map(state.offers.map((offer) => [offer.id, offer])));
  for (const node of $$('[data-deadline-id]')) {
    const offer = byId.get(node.dataset.deadlineId);
    if (!offer) continue;
    const info = deadlineInfo(offer, state.now);
    if (node.textContent !== info.text) node.textContent = info.text;
    const cls = `deadline ${info.cls}`.trim();
    if (node.className !== cls) node.className = cls;
  }
}

/* ───────────────────────────── rendering: timeline ───────────────────── */

function timelineEvents(now) {
  const events = [];
  for (const offer of state.offers) {
    const start = parseTime(offer.startsAt);
    const end = parseTime(offer.endsAt);
    const status = offer.status;
    if (status === 'upcoming' && start != null && start > now) {
      events.push({ id: `${offer.id}:start`, kind: 'start', time: start, offer });
    }
    if ((status === 'live' || status === 'upcoming') && end != null && end > now) {
      events.push({ id: `${offer.id}:end`, kind: 'end', time: end, offer });
    }
  }
  events.sort((a, b) => a.time - b.time || Number(b.kind === 'start') - Number(a.kind === 'start'));
  return events;
}

function renderTimeline() {
  const now = state.now;
  const events = timelineEvents(now).slice(0, 8);
  if (!events.length) {
    dom.calendarList.replaceChildren(h('li', { class: 'timeline__empty', text: 'No deadlines in the next window yet. New drops appear here as soon as stores announce them.' }));
    return;
  }
  const items = events.map((event) => {
    const d = new Date(event.time);
    const day = pad2(d.getUTCDate());
    const month = MONTHS_SHORT[d.getUTCMonth()].toUpperCase();
    const kindLabel = event.kind === 'start' ? 'Drop goes live' : 'Last chance to claim';
    const offer = event.offer;
    return h(
      'li',
      { class: 'timeline__item', 'data-kind': event.kind },
      h(
        'button',
        { class: 'timeline__btn', type: 'button', 'data-open-id': offer.id, 'aria-label': `${kindLabel}: ${offer.title}, ${formatUtc(new Date(event.time).toISOString())}` },
        h('span', { class: 'timeline__date', 'aria-hidden': 'true' }, h('strong', { text: day }), h('span', { text: month })),
        h(
          'span',
          { class: 'timeline__info' },
          h('span', { class: 'timeline__kind', text: kindLabel }),
          h('span', { class: 'timeline__title-text', text: offer.title }),
          h('span', {
            class: 'timeline__meta',
            text: `${offer.storeLabel} · ${TYPE_NAMES[offer.type] || 'Offer'}${offer.isMystery ? ' · Mystery' : ''} · ${formatTimeUtc(new Date(event.time).toISOString())}`,
          }),
        ),
        h('span', { class: 'timeline__rel', 'data-rel-at': String(event.time), text: `in ${countdownWords(event.time - now)}` }),
      ),
    );
  });
  dom.calendarList.replaceChildren(...items);
}

function updateRelative() {
  const now = state.now;
  for (const node of $$('[data-rel-at]')) {
    const target = Number(node.dataset.relAt);
    if (!Number.isFinite(target)) continue;
    const ms = target - now;
    const text = ms <= 0 ? 'now' : `in ${countdownWords(ms)}`;
    if (node.textContent !== text) node.textContent = text;
  }
}

/* ───────────────────────────── rendering: sources ────────────────────── */

function renderSources() {
  const data = state.data;
  const sources = Array.isArray(data.sources) ? data.sources : [];
  const health = state.health || {};
  const stateName = health.status || (health.staleSources?.length ? 'partial' : 'fresh');
  dom.healthBadge.dataset.state = stateName;
  if (stateName === 'fresh') {
    dom.healthText.textContent = `All ${sources.length} sources fresh`;
  } else if (stateName === 'partial') {
    dom.healthText.textContent = `${health.sourcesOk}/${health.sourcesTotal} sources fresh · ${health.staleSources?.length || 0} stale`;
  } else {
    dom.healthText.textContent = `Sources stale · using last snapshot`;
  }

  if (!sources.length) {
    dom.sourcesList.replaceChildren(h('div', { class: 'sources-empty', text: 'No source report was found in this snapshot.' }));
    return;
  }
  const kindNames = { official: 'Official', curated: 'Curated', aggregator: 'Aggregator' };
  const rows = sources.map((source) => {
    const stateLabel = source.ok ? 'Fresh' : source.stale ? `Stale · +${source.reused}` : 'Failed';
    const meta = source.ok
      ? `${kindNames[source.kind] || source.kind} · ${source.count} offer${source.count === 1 ? '' : 's'} · ${source.durationMs} ms`
      : `${kindNames[source.kind] || source.kind} · ${source.error || 'request failed'}${source.stale ? ` · reused ${source.reused}` : ''}`;
    return h(
      'div',
      {
        class: 'source-row',
        'data-ok': source.ok ? 'true' : 'false',
        'data-stale': source.stale ? 'true' : 'false',
        'data-kind': source.kind,
        title: source.url || source.name,
      },
      h('span', { class: 'source-row__dot', 'aria-hidden': 'true' }),
      h('span', { class: 'source-row__name', text: source.name }),
      h('span', { class: 'source-row__meta', text: meta }),
      h('span', { class: 'source-row__state', text: stateLabel }),
    );
  });
  dom.sourcesList.replaceChildren(...rows);
}

function renderFooter() {
  const data = state.data;
  let healthNote = '';
  if (state.health?.status === 'partial') healthNote = ` · ${state.health.staleSources.length} source${state.health.staleSources.length === 1 ? '' : 's'} reused`;
  if (state.health?.status === 'stale') healthNote = ' · stale snapshot';
  dom.footerUpdated.textContent = `Data synced ${formatUtc(data.generatedAt, { year: true })}${healthNote}`;
  dom.lastUpdated.textContent = `Synced ${formatUtc(data.generatedAt, { year: false })}${healthNote}`;
}

function renderNotifyButton() {
  const supported = 'Notification' in window;
  let label;
  if (!supported) label = 'Alerts unsupported here';
  else if (state.alerts && Notification.permission === 'granted') label = 'Browser alerts on';
  else if (Notification.permission === 'denied') label = 'Alerts blocked in browser';
  else label = 'Enable browser alerts';
  dom.notifyBtn.replaceChildren(iconNode('bell'), label);
  dom.notifyBtn.setAttribute('aria-pressed', state.alerts && supported && Notification.permission === 'granted' ? 'true' : 'false');
  dom.notifyBtn.classList.toggle('btn--lime', state.alerts && supported && Notification.permission === 'granted');
  dom.notifyBtn.classList.toggle('btn--outline-light', !(state.alerts && supported && Notification.permission === 'granted'));
  if (dom.notifyHint) {
    if (!supported) dom.notifyHint.textContent = 'This browser does not expose the Notification API. Use the calendar (.ics) or RSS feed instead — both work everywhere.';
    else if (Notification.permission === 'denied') dom.notifyHint.textContent = 'Notifications are blocked for this site. Allow them in your browser’s site settings, or use the calendar and RSS options instead.';
    else if (state.alerts && Notification.permission === 'granted') dom.notifyHint.textContent = `Alerts are on for this browser. We’ll ping you 30 minutes before a tracked drop starts or ends while the app is open${state.notified.size ? ` · ${state.notified.size} already sent` : ''}. Click again to turn them off.`;
    else dom.notifyHint.textContent = 'Browser alerts are delivered while this tab or installed app is open — no server, no tracking account. We warn you 30 minutes before a drop starts or ends.';
  }
}

function updateRadarCaption() {
  if (!dom.radarCaption || !state.stats || !state.season) return;
  const health = state.health || {};
  const ok = health.sourcesOk ?? '—';
  const total = health.sourcesTotal ?? '—';
  dom.radarCaption.textContent = `Tracking ${state.stats.live} live offers · ${state.season.seasonalCount} seasonal flags · ${state.season.rhythmLabel} · ${ok}/${total} sources fresh`;
}

function renderAll() {
  if (!state.data) return;
  state.offerById = new Map(state.offers.map((offer) => [offer.id, offer]));
  renderHeroCopy();
  renderTicker();
  renderRadarBlips();
  renderScoreboard();
  renderGrid();
  renderTimeline();
  renderSources();
  renderFooter();
  renderNotifyButton();
  updateDial();
  updateDeadlines();
  updateRelative();
  updateRadarCaption();
  if (state.selectedId) renderDetail(state.selectedId);
}

/* ───────────────────────────── detail dialog ─────────────────────────── */

function buildOfferIcs(offer) {
  const now = state.now;
  const startMs = parseTime(offer.startsAt) ?? now;
  const endMs = parseTime(offer.endsAt);
  let eventStart;
  let eventEnd;
  let summary;
  if (offer.status === 'upcoming' && startMs > now) {
    eventStart = startMs;
    eventEnd = endMs && endMs > startMs ? Math.min(endMs, startMs + HOUR_MS) : startMs + 30 * 60_000;
    summary = `Free drop starts: ${offer.title}`;
  } else if (endMs && endMs > now) {
    eventEnd = endMs;
    eventStart = Math.max(now, endMs - HOUR_MS);
    summary = `Last chance: ${offer.title}`;
  } else {
    return null;
  }
  const stamp = (ms) => `${new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')}`;
  const esc = (text) => String(text || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
  const description = [
    `Free on ${offer.storeLabel}${worthLabel(offer) ? ` (worth ${worthLabel(offer)})` : ''}.`,
    `Offer window: ${offer.startsAt ? formatUtc(offer.startsAt, { year: true }) : 'TBA'} → ${offer.endsAt ? formatUtc(offer.endsAt, { year: true }) : 'no listed end'}.`,
    `Claim page: ${offer.claimUrl}`,
    'Sent by Freebie Radar — confirm the offer on the store page before claiming.',
  ].join('\n');
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Freebie Radar//Drop Reminder//EN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:freebie-radar-reminder-${offer.id}-${stamp(eventEnd)}@bipolar703.github.io`,
    `DTSTAMP:${stamp(now)}`,
    `DTSTART:${stamp(eventStart)}`,
    `DTEND:${stamp(eventEnd)}`,
    `SUMMARY:${esc(summary)}`,
    `DESCRIPTION:${esc(description)}`,
    `URL:${offer.claimUrl}`,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${esc(summary)}`,
    'TRIGGER:-PT10M',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}

function renderDetail(id) {
  const offer = state.offers.find((item) => item.id === id);
  if (!offer || !dom.detailBody) return;
  const status = computeStatus(offer, state.now);
  const viewOffer = status === offer.status ? offer : { ...offer, status };
  const fav = state.favorites.has(offer.id);
  const claimed = state.claimed.has(offer.id);
  const worth = worthLabel(offer);
  const imgUrl = isSafeUrl(offer.imageUrl) ? offer.imageUrl : null;
  const claimUrl = isSafeUrl(offer.claimUrl) ? offer.claimUrl : null;
  const deadline = deadlineInfo(offer, state.now);
  const start = parseTime(offer.startsAt);
  const end = parseTime(offer.endsAt);

  const media = h('div', { class: `detail__media${imgUrl ? '' : ' has-fallback'}` });
  if (imgUrl) {
    const img = h('img', { src: imgUrl, alt: '', referrerpolicy: 'no-referrer', decoding: 'async' });
    img.addEventListener('error', () => media.classList.add('has-fallback'), { once: true });
    media.append(img);
  }
  media.append(h('span', { class: 'detail__fallback-word', text: STORE_MONO[offer.store] || 'FREE' }));
  media.append(h('div', { class: 'detail__badges' }, badgesFor(viewOffer, { detail: true })));

  const facts = [];
  const addFact = (label, value) => facts.push(h('div', { class: 'fact' }, h('span', { class: 'fact__label', text: label }), h('span', { class: 'fact__value', text: value })));
  addFact('Status', deadline.text);
  addFact('Claim window', `${start ? formatUtc(offer.startsAt, { year: true }) : 'TBA'} → ${end ? formatUtc(offer.endsAt, { year: true }) : 'no listed end'}`);
  addFact('Value', worth || 'Not listed');
  addFact('Platforms', (offer.platforms || []).length ? offer.platforms.join(' · ') : 'Not specified');
  addFact('Type', `${TYPE_NAMES[offer.type] || 'Offer'}${offer.isMystery ? ' · Mystery drop' : ''}`);
  addFact('Source', offer.confidence === 'official' ? 'Official store data' : offer.confidence === 'curated' ? 'Curated feeds · verified merge' : 'Community aggregator');
  if (offer.rating) addFact('Rating', shortText(offer.rating, 70));
  if (offer.genres?.length) addFact('Genres', offer.genres.join(', '));
  if (offer.dropWindowHours && offer.isMystery) addFact('Drop window', `${offer.dropWindowHours}h rotation`);

  const evidence = (offer.sources || []).map((source) => {
    const url = isSafeUrl(source.url) ? source.url : null;
    const refText = source.feed ? `feed: ${source.feed}` : source.ref ? `ref: ${shortText(String(source.ref), 46)}` : '';
    return h(
      'li',
      {},
      h('span', { class: `conf-tag conf-tag--${source.sourceId === 'epic-official' ? 'official' : source.sourceId === 'lootscraper' ? 'curated' : 'aggregator'}`, text: source.sourceId === 'epic-official' ? 'official' : source.sourceId === 'lootscraper' ? 'curated' : 'aggregator' }),
      url
        ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', text: source.name || 'Source' })
        : h('span', { text: source.name || 'Source' }),
      refText ? h('span', { text: `· ${refText}` }) : null,
    );
  });

  const actions = [];
  if (claimUrl && status !== 'expired') {
    actions.push(
      h(
        'a',
        { class: `claim-btn${claimed ? ' claim-btn--claimed' : ''}`, href: claimUrl, target: '_blank', rel: 'noopener noreferrer', 'data-claim-id': offer.id },
        status === 'upcoming' ? 'Preview on store' : claimed ? 'Open store page' : 'Claim free on store',
        iconNode('arrow'),
      ),
    );
  } else {
    actions.push(h('span', { class: 'claim-btn claim-btn--disabled', 'aria-disabled': 'true', text: 'Offer ended' }));
  }
  actions.push(
    h(
      'button',
      { class: 'btn btn--outline fav-btn', type: 'button', 'data-action': 'favorite', 'data-id': offer.id, 'aria-pressed': fav ? 'true' : 'false' },
      iconNode('heart'),
      fav ? 'Saved' : 'Save',
    ),
  );
  if (status !== 'expired') {
    actions.push(
      h(
        'button',
        {
          class: 'btn btn--outline claimed-btn',
          type: 'button',
          'data-action': 'claimed',
          'data-id': offer.id,
          'aria-pressed': claimed ? 'true' : 'false',
        },
        iconNode('check'),
        claimed ? 'Claimed' : 'Mark claimed',
      ),
    );
  }
  if (status !== 'expired' && (offer.endsAt || offer.startsAt)) {
    actions.push(
      h(
        'button',
        { class: 'btn btn--outline', type: 'button', 'data-action': 'ics', 'data-id': offer.id },
        iconNode('calendar'),
        'Remind me (.ics)',
      ),
    );
  }

  const body = h(
    'div',
    { class: 'detail__body' },
    h(
      'div',
      { class: 'detail__meta' },
      h('span', { class: 'store-chip', text: offer.storeLabel }),
      h('span', { text: `· ${TYPE_NAMES[offer.type] || 'Offer'}` }),
      offer.isFlash && status !== 'expired' ? h('span', { text: '· Flash window' }) : null,
    ),
    h('h2', { class: 'detail__title', id: 'detailTitle', text: offer.title }),
    h('p', { class: 'detail__desc', text: fallbackDescription(offer) }),
    h('div', { class: 'detail__facts' }, facts),
    offer.instructions ? h('div', { class: 'detail__section' }, h('h4', { text: 'How to claim' }), h('p', { text: offer.instructions })) : null,
    h('div', { class: 'detail__section' }, h('h4', { text: 'Evidence trail' }), h('ul', { class: 'detail__evidence' }, evidence)),
    h('div', { class: 'detail__actions' }, actions),
    h('p', {
      class: 'detail__tiny',
      text: `Offer details are merged from independent feeds and can lag the store by minutes. Always confirm price and availability on the store page before claiming. First spotted ${formatUtc(offer.discoveredAt, { year: true })}.`,
    }),
  );

  dom.detailBody.replaceChildren(h('div', { class: 'detail__scroll' }, media, body));
  dom.offerDialog.setAttribute('aria-label', offer.title);
}

function openDetail(id) {
  const offer = state.offers.find((item) => item.id === id);
  if (!offer || !dom.offerDialog) return;
  state.selectedId = id;
  renderDetail(id);
  if (typeof dom.offerDialog.showModal === 'function') {
    if (!dom.offerDialog.open) dom.offerDialog.showModal();
  } else {
    dom.offerDialog.setAttribute('open', '');
  }
  document.documentElement.style.overflow = 'hidden';
  dom.detailClose?.focus({ preventScroll: true });
}

function closeDetail() {
  if (!dom.offerDialog) return;
  if (typeof dom.offerDialog.close === 'function' && dom.offerDialog.open) dom.offerDialog.close();
  else dom.offerDialog.removeAttribute('open');
}

function onDialogClosed() {
  state.selectedId = null;
  document.documentElement.style.overflow = '';
  if (state.data) renderGrid();
}

/* ───────────────────────────── user actions ──────────────────────────── */

let toastTimer = null;
function showToast(message, ms = 2800) {
  if (!dom.toast) return;
  dom.toast.textContent = message;
  dom.toast.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => dom.toast.classList.remove('is-visible'), ms);
}

function toggleFavorite(id, sourceButton = null) {
  const offer = state.offers.find((item) => item.id === id);
  if (!offer) return;
  const on = !state.favorites.has(id);
  if (on) state.favorites.add(id);
  else state.favorites.delete(id);
  writeSet('favorites', state.favorites);
  for (const node of $$(`[data-action="favorite"][data-id="${CSS.escape(id)}"]`)) {
    node.setAttribute('aria-pressed', on ? 'true' : 'false');
    node.setAttribute('aria-label', `${on ? 'Remove' : 'Save'} ${offer.title} ${on ? 'from' : 'to'} favorites`);
    if (node.classList.contains('fav-btn')) node.lastChild.textContent = on ? ' Saved' : ' Save';
    if (node.classList.contains('fav')) node.title = on ? 'Remove from favorites' : 'Save to favorites';
  }
  if (sourceButton && sourceButton.classList.contains('fav-btn')) {
    sourceButton.lastChild.textContent = on ? ' Saved' : ' Save';
  }
  showToast(on ? `Saved “${shortText(offer.title, 36)}” to favorites` : `Removed “${shortText(offer.title, 36)}” from favorites`);
}

function toggleClaimed(id) {
  const offer = state.offers.find((item) => item.id === id);
  if (!offer) return;
  const on = !state.claimed.has(id);
  if (on) state.claimed.add(id);
  else state.claimed.delete(id);
  writeSet('claimed', state.claimed);
  showToast(on ? `Marked “${shortText(offer.title, 36)}” as claimed` : `Moved back to unclaimed`);
  state.offerById = new Map(state.offers.map((item) => [item.id, item]));
  renderGrid();
  renderScoreboard();
  if (state.selectedId) renderDetail(state.selectedId);
}

function clearFilters() {
  state.filter = { status: 'live', type: 'all', platform: 'all', seasonal: false, hideClaimed: false, query: '', sort: 'ending' };
  state.visible = 0;
  renderGrid();
}

function downloadOfferIcs(id) {
  const offer = state.offers.find((item) => item.id === id);
  if (!offer) return;
  const ics = buildOfferIcs(offer);
  if (!ics) {
    showToast('This offer has no date to remind you about');
    return;
  }
  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: `freebie-radar-${offer.id}.ics`, hidden: true });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  showToast('Calendar reminder downloaded — open it to add the alert');
}

async function refreshData(reason = 'auto') {
  if (state.refreshing) return false;
  state.refreshing = true;
  const manual = reason === 'manual';
  if (dom.refreshBtn) {
    dom.refreshBtn.disabled = true;
    dom.refreshBtn.classList.add('is-spinning');
  }
  if (manual) dom.dropGrid.classList.add('is-refreshing');
  try {
    const response = await fetch(`${DATA_URL}?v=${Date.now()}`, { cache: 'no-store', signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (!data || !Array.isArray(data.offers) || typeof data.generatedAt !== 'string') {
      throw new Error('Unexpected radar payload');
    }
    state.now = Date.now();
    state.data = data;
    state.loadedAt = state.now;
    state.lastAutoRefresh = state.now;
    state.visible = 0;
    rebuildDerived();
    renderAll();
    if (manual) showToast(`Radar refreshed — ${state.stats.live} live and ${state.stats.upcoming} upcoming drops`);
    return true;
  } catch (error) {
    console.warn('[freebie-radar] refresh failed:', error?.message || error);
    if (!state.data) {
      dom.dropGrid.replaceChildren(
        h(
          'div',
          { class: 'empty-state' },
          h('div', { class: 'empty-state__glyph', 'aria-hidden': 'true', text: '⌁' }),
          h('h3', { text: 'The radar signal dropped' }),
          h('p', { text: 'We couldn’t load the latest offers. Check your connection, or open the raw JSON feed directly. If you are offline, the installed app will show the last snapshot it cached.' }),
          h(
            'p',
            { class: 'hero__cta', style: 'justify-content:center' },
            h('button', { class: 'btn btn--primary', type: 'button', 'data-action': 'retry' }, iconNode('retry'), 'Try again'),
            h('a', { class: 'btn btn--outline', href: DATA_URL, target: '_blank', rel: 'noopener noreferrer', text: 'Open offers.json' }),
          ),
        ),
      );
      dom.dropGrid.setAttribute('aria-busy', 'false');
      if (dom.resultsSummary) dom.resultsSummary.textContent = 'Radar offline — could not load data';
      if (dom.lastUpdated) dom.lastUpdated.textContent = 'Offline';
    } else {
      showToast(manual ? 'Refresh failed — showing the last radar snapshot' : 'Using the last cached radar snapshot');
    }
    return false;
  } finally {
    state.refreshing = false;
    if (dom.refreshBtn) {
      dom.refreshBtn.disabled = false;
      dom.refreshBtn.classList.remove('is-spinning');
    }
    dom.dropGrid.classList.remove('is-refreshing');
  }
}

/* ───────────────────────────── alerts ────────────────────────────────── */

function alertsSupported() {
  return 'Notification' in window;
}

async function onNotifyClick() {
  if (!alertsSupported()) {
    showToast('Browser alerts are not supported here — use the calendar or RSS instead');
    return;
  }
  if (state.alerts && Notification.permission === 'granted') {
    state.alerts = false;
    writeFlag('alerts', false);
    renderNotifyButton();
    showToast('Browser alerts turned off');
    return;
  }
  let permission = Notification.permission;
  if (permission !== 'granted') {
    try {
      permission = await Notification.requestPermission();
    } catch {
      permission = 'denied';
    }
  }
  if (permission === 'granted') {
    state.alerts = true;
    writeFlag('alerts', true);
    renderNotifyButton();
    showToast('Drop alerts on — we’ll warn you 30 minutes before starts and ends');
    checkAlerts(Date.now(), { allowCatchUp: true });
  } else {
    renderNotifyButton();
    showToast(permission === 'denied' ? 'Alerts are blocked in your browser settings' : 'Permission was dismissed — you can try again anytime');
  }
}

function checkAlerts(now, { allowCatchUp = false } = {}) {
  if (!state.alerts || !alertsSupported() || Notification.permission !== 'granted') return;
  if (!state.offers.length) return;
  let sent = 0;
  let changed = false;
  for (const offer of state.offers) {
    if (sent >= 3) break;
    const start = parseTime(offer.startsAt);
    const end = parseTime(offer.endsAt);
    const status = computeStatus(offer, now);
    const candidates = [];
    if (status === 'upcoming' && start != null) {
      candidates.push({ key: `${offer.id}:start`, at: start, label: 'starts' });
    }
    if ((status === 'live' || status === 'upcoming') && end != null) {
      candidates.push({ key: `${offer.id}:end`, at: end, label: 'ends' });
    }
    for (const candidate of candidates) {
      const diff = candidate.at - now;
      if (diff > ALERT_WINDOW_MS || diff < (allowCatchUp ? -ALERT_WINDOW_MS : -60_000)) continue;
      if (state.notified.has(candidate.key)) continue;
      const minutes = Math.max(1, Math.round(Math.abs(diff) / 60_000));
      const when = diff >= 0 ? `in ~${minutes} min` : 'now';
      const title = candidate.label === 'starts' ? `Free drop ${when}: ${offer.title}` : `Last chance (${when}): ${offer.title}`;
      const body = candidate.label === 'starts'
        ? `${offer.storeLabel}${offer.isMystery ? ' mystery drop' : ' freebie'} goes live ${when}. Open Freebie Radar to claim.`
        : `${offer.storeLabel}${offer.isMystery ? ' mystery drop' : ' free offer'} ends ${when}. Confirm on the store page before it’s gone.`;
      try {
        const notification = new Notification(title, {
          body,
          tag: `freebie-radar-${candidate.key}`,
          icon: 'icons/icon-192.png',
          badge: 'icons/icon-192.png',
          data: { url: offer.claimUrl || location.href },
        });
        notification.onclick = () => {
          window.focus();
          if (isSafeUrl(offer.claimUrl)) window.open(offer.claimUrl, '_blank', 'noopener,noreferrer');
          notification.close();
        };
        state.notified.add(candidate.key);
        changed = true;
        sent += 1;
        if (sent >= 3) break;
      } catch {
        break;
      }
    }
  }
  if (changed) {
    writeSet('notified', state.notified);
    renderNotifyButton();
  }
}

/* ───────────────────────────── install + SW ──────────────────────────── */

function setupInstall() {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    state.deferredPrompt = event;
    dom.installBtn.hidden = false;
  });
  dom.installBtn?.addEventListener('click', async () => {
    if (!state.deferredPrompt) {
      showToast('Open your browser menu and choose “Install app” or “Add to Home screen”');
      return;
    }
    state.deferredPrompt.prompt();
    try {
      const choice = await state.deferredPrompt.userChoice;
      if (choice?.outcome === 'accepted') showToast('Freebie Radar installed — look for the radar icon');
    } catch {
      /* ignore */
    }
    state.deferredPrompt = null;
    dom.installBtn.hidden = true;
  });
  window.addEventListener('appinstalled', () => {
    dom.installBtn.hidden = true;
    showToast('Freebie Radar installed');
  });
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  if (!['https:', 'http:'].includes(location.protocol)) return;
  const doRegister = () => {
    navigator.serviceWorker.register('sw.js').catch((error) => console.warn('[freebie-radar] SW registration failed:', error?.message || error));
  };
  if (document.readyState === 'complete') doRegister();
  else window.addEventListener('load', doRegister, { once: true });
}

/* ───────────────────────────── events ────────────────────────────────── */

function bindEvents() {
  dom.searchInput.addEventListener('input', () => {
    state.filter.query = dom.searchInput.value;
    state.visible = 0;
    renderGrid();
  });
  dom.sortSelect.addEventListener('change', () => {
    state.filter.sort = dom.sortSelect.value;
    state.visible = 0;
    renderGrid();
  });

  dom.toolbar.addEventListener('click', (event) => {
    const tab = event.target.closest('.tab');
    if (tab) {
      state.filter.status = tab.dataset.status;
      state.visible = 0;
      renderGrid();
      return;
    }
    const chip = event.target.closest('.chip[data-type], .chip[data-platform]');
    if (chip) {
      if (chip.dataset.type) state.filter.type = chip.dataset.type;
      if (chip.dataset.platform) state.filter.platform = chip.dataset.platform;
      state.visible = 0;
      renderGrid();
      return;
    }
    if (event.target.closest('#seasonalToggle')) {
      state.filter.seasonal = !state.filter.seasonal;
      state.visible = 0;
      renderGrid();
      return;
    }
    if (event.target.closest('#claimedToggle')) {
      state.filter.hideClaimed = !state.filter.hideClaimed;
      state.visible = 0;
      renderGrid();
    }
  });

  // Roving arrow-key navigation on the status tabs (WAI-ARIA tablist pattern).
  dom.toolbar.addEventListener('keydown', (event) => {
    const tab = event.target.closest('.tab');
    if (!tab || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const tabs = $$('.tab', dom.toolbar);
    const index = tabs.indexOf(tab);
    let next = index;
    if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
    if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = tabs.length - 1;
    event.preventDefault();
    tabs[next].focus();
    state.filter.status = tabs[next].dataset.status;
    state.visible = 0;
    renderGrid();
  });

  dom.loadMoreBtn.addEventListener('click', () => {
    const { featured } = computeView();
    const firstPage = featured ? PAGE_FIRST_FEATURED : PAGE_FIRST;
    state.visible = (state.visible > 0 ? state.visible : firstPage) + PAGE_MORE;
    renderGrid();
    const cards = $$('.card', dom.dropGrid);
    const firstNew = cards[Math.max(0, state.visible - PAGE_MORE)];
    firstNew?.querySelector('button, a')?.focus({ preventScroll: false });
  });

  dom.dropGrid.addEventListener('click', (event) => {
    const actionNode = event.target.closest('[data-action]');
    if (!actionNode) return;
    const { action, id } = actionNode.dataset;
    if (action === 'favorite' && id) toggleFavorite(id, actionNode);
    else if (action === 'open' && id) openDetail(id);
    else if (action === 'clear-filters') clearFilters();
    else if (action === 'retry') refreshData('manual');
  });

  dom.calendarList.addEventListener('click', (event) => {
    const button = event.target.closest('[data-open-id]');
    if (button) openDetail(button.dataset.openId);
  });

  // Track explicit claim clicks only as a helpful hint, never auto-marking as claimed.
  document.addEventListener('click', (event) => {
    const claim = event.target.closest('a.claim-btn[data-claim-id]');
    if (!claim) return;
    const offer = state.offers.find((item) => item.id === claim.dataset.claimId);
    if (offer) showToast(`Opening ${offer.storeLabel} — mark it claimed from Details after checkout`);
  });

  dom.detailBody.addEventListener('click', (event) => {
    const actionNode = event.target.closest('[data-action]');
    if (!actionNode) return;
    const { action, id } = actionNode.dataset;
    if (action === 'favorite' && id) toggleFavorite(id, actionNode);
    else if (action === 'claimed' && id) toggleClaimed(id);
    else if (action === 'ics' && id) downloadOfferIcs(id);
  });

  dom.detailClose.addEventListener('click', closeDetail);
  dom.offerDialog.addEventListener('click', (event) => {
    if (event.target === dom.offerDialog) closeDetail();
  });
  dom.offerDialog.addEventListener('close', onDialogClosed);
  dom.offerDialog.addEventListener('cancel', () => {
    // native dialog handles Escape; cleanup happens on close
  });

  dom.refreshBtn.addEventListener('click', () => refreshData('manual'));
  dom.notifyBtn.addEventListener('click', onNotifyClick);

  for (const button of $$('[data-copy-url]')) {
    button.addEventListener('click', async () => {
      const url = new URL(button.dataset.copyUrl, location.href).href;
      try {
        await navigator.clipboard.writeText(url);
        showToast('JSON endpoint URL copied to clipboard');
      } catch {
        try {
          const area = h('textarea', { readonly: true, style: 'position:fixed;left:-9999px;top:0' });
          area.value = url;
          document.body.append(area);
          area.select();
          const ok = document.execCommand('copy');
          area.remove();
          showToast(ok ? 'JSON endpoint URL copied to clipboard' : `JSON endpoint: ${url}`);
        } catch {
          showToast(`JSON endpoint: ${url}`);
        }
      }
    });
  }

  // "/" focuses search, like every good power-user site.
  document.addEventListener('keydown', (event) => {
    if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || document.activeElement?.isContentEditable) return;
    if (dom.offerDialog?.open) return;
    event.preventDefault();
    dom.searchInput.focus();
    dom.searchInput.select();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    const now = Date.now();
    if (state.data && now - state.lastAutoRefresh > 30 * 60_000) refreshData('auto');
    else if (state.data) tick(now);
  });

  window.addEventListener('online', () => {
    showToast('Back online — checking for fresh drops');
    refreshData('auto');
  });
  window.addEventListener('offline', () => showToast('You’re offline — showing the last snapshot'));
}

function bindDom() {
  dom.tickerTrack = $('#tickerTrack');
  dom.heroKicker = $('#heroKicker');
  dom.heroLede = $('#heroLede');
  dom.dialOverline = $('#dialOverline');
  dom.dialCountdown = $('#dialCountdown');
  dom.dialDropName = $('#dialDropName');
  dom.dialDropDate = $('#dialDropDate');
  dom.radarCaption = $('#radarCaption');
  dom.statLive = $('#statLive');
  dom.statLiveNote = $('#statLiveNote');
  dom.statUpcoming = $('#statUpcoming');
  dom.statUpcomingNote = $('#statUpcomingNote');
  dom.statMystery = $('#statMystery');
  dom.statMysteryNote = $('#statMysteryNote');
  dom.statValue = $('#statValue');
  dom.statValueNote = $('#statValueNote');
  dom.statEnding = $('#statEnding');
  dom.statEndingNote = $('#statEndingNote');
  dom.toolbar = $('.toolbar');
  dom.searchInput = $('#searchInput');
  dom.sortSelect = $('#sortSelect');
  dom.seasonalToggle = $('#seasonalToggle');
  dom.claimedToggle = $('#claimedToggle');
  dom.dropGrid = $('#dropGrid');
  dom.resultsSummary = $('#resultsSummary');
  dom.loadMoreBtn = $('#loadMoreBtn');
  dom.lastUpdated = $('#lastUpdated');
  dom.refreshBtn = $('#refreshBtn');
  dom.calendarList = $('#calendarList');
  dom.healthBadge = $('#healthBadge');
  dom.healthText = $('#healthText');
  dom.sourcesList = $('#sourcesList');
  dom.footerUpdated = $('#footerUpdated');
  dom.notifyBtn = $('#notifyBtn');
  dom.notifyHint = $('#notifyHint');
  dom.installBtn = $('#installBtn');
  dom.offerDialog = $('#offerDialog');
  dom.detailBody = $('#detailBody');
  dom.detailClose = $('#detailClose');
  dom.toast = $('#toast');
}

/* ───────────────────────────── clock tick ────────────────────────────── */

function tick(now = Date.now()) {
  state.now = now;
  if (!state.data) {
    updateDial();
    return;
  }
  const statusChanged = syncStatuses(now);
  if (statusChanged) {
    renderAll();
  } else {
    updateDial();
    updateDeadlines();
    updateRelative();
    if (now - (state._lastTicker || 0) > 60_000) {
      state._lastTicker = now;
      renderTicker();
    }
    // Calendar day or season rollover (e.g. 1 Dec → holiday season)
    if (now - (state._lastSeasonCheck || 0) > 30_000) {
      state._lastSeasonCheck = now;
      const seasonNow = detectSeason(state.offers, now);
      if (seasonNow.id !== state.seasonId) {
        rebuildDerived();
        renderAll();
      }
    }
    if (state.selectedId && now - (state._lastDetail || 0) > 30_000) {
      state._lastDetail = now;
      renderDetail(state.selectedId);
    }
  }
  checkAlerts(now);
  // A gentle self-refresh while the tab stays open (every 30 minutes).
  if (document.visibilityState === 'visible' && now - state.lastAutoRefresh > 30 * 60_000 && !state.refreshing) {
    state.lastAutoRefresh = now;
    refreshData('auto');
  }
}

/* ───────────────────────────── boot ──────────────────────────────────── */

async function init() {
  bindDom();
  bindEvents();
  renderRadarStatic();
  registerServiceWorker();
  setupInstall();
  window.setInterval(() => tick(Date.now()), 1000);
  await refreshData('initial');
}

init().catch((error) => {
  console.error('[freebie-radar] fatal boot error:', error);
  const grid = document.getElementById('dropGrid');
  if (grid) {
    grid.replaceChildren();
    const box = document.createElement('div');
    box.className = 'empty-state';
    const heading = document.createElement('h3');
    heading.textContent = 'Something went wrong starting the radar';
    const copy = document.createElement('p');
    copy.textContent = 'Reload the page to try again. The raw data feed is always available at data/offers.json.';
    box.append(heading, copy);
    grid.append(box);
  }
});
