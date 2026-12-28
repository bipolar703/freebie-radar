#!/usr/bin/env node
/**
 * Freebie Radar MCP server — stdio, zero dependencies, dual-era.
 *
 * Speaks both:
 *   - Modern MCP (stateless, protocol 2026-07-28): server/discover + requests carrying
 *     params._meta["io.modelcontextprotocol/protocolVersion"], results with resultType.
 *   - Legacy MCP (2025-11-25 and earlier): initialize handshake, plain tool results.
 *
 * stdout is reserved for newline-delimited JSON-RPC. Logs go to stderr.
 * Data is read from --data <file>, $FREEBIE_RADAR_DATA, or ../public/data/offers.json.
 * The dataset file is re-stat'ed before every tool call so edits are picked up
 * without restarting the server.
 */
import { createInterface } from 'node:readline';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { computeStats, computeStatus, detectSeason } from '../public/app/core.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_DATA_FILE = path.resolve(__dirname, '../public/data/offers.json');

export const MODERN_PROTOCOL_VERSION = '2026-07-28';
export const LEGACY_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
export const SERVER_INFO = { name: 'freebie-radar', version: '1.0.0' };

const META_SERVER_INFO = 'io.modelcontextprotocol/serverInfo';
const META_PROTOCOL = 'io.modelcontextprotocol/protocolVersion';
const META_CAPS = 'io.modelcontextprotocol/clientCapabilities';

const INSTRUCTIONS =
  'Freebie Radar tracks live and upcoming free game offers across Epic Games Store, Steam, GOG, Amazon Games, itch.io and more, including seasonal mystery drops. Use search_offers to browse, get_offer for a single record, upcoming_drops for scheduled releases, get_stats for freshness and counts, and list_sources for source attribution. All timestamps are UTC. Freebie Radar is read-only: it never claims offers or handles credentials; share claimUrl so the user claims on the official store page.';

export class ToolInputError extends Error {
  constructor(message, details = []) {
    super(message);
    this.name = 'ToolInputError';
    this.details = details;
  }
}

export class NotFoundError extends Error {
  constructor(message) {
    super(message);
    this.name = 'NotFoundError';
  }
}

/* ----------------------------- tool definitions -------------------------- */

const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

export const TOOLS = [
  {
    name: 'search_offers',
    title: 'Search free offers',
    description:
      'Search and filter free game offers from the radar. Defaults to live offers ending soonest. Returns compact offers with claimUrl, worth and seasonal/mystery flags.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        status: {
          type: 'string',
          enum: ['live', 'upcoming', 'expired', 'all'],
          default: 'live',
          description: 'lifecycle filter; "all" = everything',
        },
        type: { type: 'string', enum: ['game', 'dlc', 'loot', 'asset', 'playtest', 'other'] },
        platform: {
          type: 'string',
          enum: ['pc', 'mobile', 'console', 'vr'],
          description: 'platform family',
        },
        store: { type: 'string', minLength: 2, maxLength: 24, description: 'store key, e.g. epic, steam, gog, amazon, itch' },
        seasonal: { type: 'boolean', description: 'only seasonal / holiday offers' },
        mystery: { type: 'boolean', description: 'only mystery drops' },
        query: { type: 'string', maxLength: 120, description: 'case-insensitive text match on title, store, genres and description' },
        endingSoonHours: { type: 'number', exclusiveMinimum: 0, maximum: 2160, description: 'only live offers ending within N hours from now' },
        sort: { type: 'string', enum: ['ending', 'value', 'newest', 'az'], default: 'ending' },
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 10 },
      },
    },
    annotations,
  },
  {
    name: 'get_offer',
    title: 'Get one offer',
    description: 'Get the full record for a single offer by its id, including description, instructions, evidence sources and current status.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: { id: { type: 'string', minLength: 1, maxLength: 200, description: 'offer id from search_offers' } },
      required: ['id'],
    },
    annotations,
  },
  {
    name: 'upcoming_drops',
    title: 'Upcoming drops',
    description: 'List scheduled upcoming free drops, optionally limited and filtered by store, with the next season drop highlighted.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        limit: { type: 'integer', minimum: 1, maximum: 100, description: 'maximum drops to return' },
        store: { type: 'string', minLength: 2, maxLength: 24, description: 'filter by store key' },
      },
    },
    annotations,
  },
  {
    name: 'get_stats',
    title: 'Radar stats',
    description: 'Return dataset freshness, live/upcoming/expired counts, store mix and the next season drop. Computed from the offer records, not cached stats.',
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
    annotations,
  },
  {
    name: 'list_sources',
    title: 'List sources',
    description: 'Return the data sources feeding the radar, in file order, with health and attribution.',
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
    annotations,
  },
];

/* --------------------------------- helpers ------------------------------- */

function truncate(text, max = 320) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1).trimEnd()}…`;
}

function worthLabel(worthUsd) {
  if (worthUsd === null || worthUsd === undefined || !Number.isFinite(worthUsd)) return null;
  return `$${Number(worthUsd).toFixed(2)}`;
}

function compactOffer(offer, now) {
  const status = computeStatus(offer, now);
  const ends = offer.endsAt ? Date.parse(offer.endsAt) : NaN;
  const starts = offer.startsAt ? Date.parse(offer.startsAt) : NaN;
  const out = {
    id: offer.id,
    title: offer.title,
    store: offer.store,
    storeLabel: offer.storeLabel,
    type: offer.type,
    typeLabel: offer.typeLabel,
    status,
    startsAt: offer.startsAt ?? null,
    endsAt: offer.endsAt ?? null,
    claimUrl: offer.claimUrl ?? null,
    detailsUrl: offer.detailsUrl ?? null,
    imageUrl: offer.imageUrl ?? null,
    worthUsd: offer.worthUsd ?? null,
    worthLabel: worthLabel(offer.worthUsd),
    platforms: offer.platforms || [],
    platformGroups: offer.platformGroups || [],
    genres: offer.genres || [],
    rating: offer.rating ?? null,
    isMystery: Boolean(offer.isMystery),
    isSeasonal: Boolean(offer.isSeasonal),
    isFlash: Boolean(offer.isFlash),
    confidence: offer.confidence ?? null,
    sourceIds: offer.sourceIds || [],
    description: truncate(offer.description, 320),
  };
  if (status === 'live' && Number.isFinite(ends)) {
    out.endsIn = ends - now;
  }
  if (status === 'upcoming' && Number.isFinite(starts)) {
    out.startsIn = starts - now;
  }
  return out;
}

function asString(value, name, { required = false, max = 200 } = {}) {
  if (value === undefined || value === null) {
    if (required) throw new ToolInputError(`${name} is required`);
    return undefined;
  }
  if (typeof value !== 'string') throw new ToolInputError(`${name} must be a string`);
  const trimmed = value.trim();
  if (required && !trimmed) throw new ToolInputError(`${name} must not be empty`);
  if (trimmed.length > max) throw new ToolInputError(`${name} must be at most ${max} characters`);
  return trimmed;
}

function asBoolean(value, name) {
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') throw new ToolInputError(`${name} must be a boolean`);
  return value;
}

function asEnum(value, name, allowed, fallback) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !allowed.includes(value)) {
    throw new ToolInputError(`${name} must be one of: ${allowed.join(', ')}`);
  }
  return value;
}

function asInteger(value, name, { min = 1, max } = {}) {
  if (value === undefined) return undefined;
  if (!Number.isInteger(value)) throw new ToolInputError(`${name} must be an integer`);
  if (value < min) throw new ToolInputError(`${name} must be at least ${min}`);
  if (max !== undefined && value > max) throw new ToolInputError(`${name} must be at most ${max}`);
  return value;
}

/** Validate search_offers arguments. Unknown or invalid keys are reported in details. */
export function parseSearchArgs(raw = {}) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new ToolInputError('arguments must be an object');
  const allowedKeys = new Set(['status', 'type', 'platform', 'store', 'seasonal', 'mystery', 'query', 'endingSoonHours', 'sort', 'limit']);
  const details = [];
  for (const key of Object.keys(raw)) {
    if (!allowedKeys.has(key)) details.push(`unknown argument: ${key}`);
  }
  // Validate each known key, collecting failures into details instead of throwing immediately.
  const status = capture(() => asEnum(raw.status, 'status', ['live', 'upcoming', 'expired', 'all'], 'live'), 'status', details);
  const type = capture(() => asEnum(raw.type, 'type', ['game', 'dlc', 'loot', 'asset', 'playtest', 'other'], undefined), 'type', details);
  const platform = capture(() => asEnum(raw.platform, 'platform', ['pc', 'mobile', 'console', 'vr'], undefined), 'platform', details);
  const storeRaw = capture(() => asString(raw.store, 'store', { max: 24 }), 'store', details);
  const store = storeRaw !== undefined ? storeRaw.toLowerCase() : undefined;
  const seasonal = capture(() => asBoolean(raw.seasonal, 'seasonal'), 'seasonal', details);
  const mystery = capture(() => asBoolean(raw.mystery, 'mystery'), 'mystery', details);
  const queryRaw = capture(() => asString(raw.query, 'query', { max: 120 }), 'query', details);
  const query = queryRaw !== undefined ? queryRaw.toLowerCase() : undefined;
  const sort = capture(() => asEnum(raw.sort, 'sort', ['ending', 'value', 'newest', 'az'], 'ending'), 'sort', details);
  const limit = capture(() => asInteger(raw.limit, 'limit', { min: 1, max: 50 }), 'limit', details);
  const endingSoonHours = raw.endingSoonHours !== undefined ? capture(() => asInteger(raw.endingSoonHours, 'endingSoonHours', { min: 1, max: 2160 }), 'endingSoonHours', details) : undefined;

  if (details.length) throw new ToolInputError('Invalid arguments', details);

  return { status, type, platform, store, seasonal, mystery, query, sort, limit, endingSoonHours };
}

/** Run a validator, pushing its message into details on failure; returns the value or undefined. */
function capture(fn, key, details) {
  try {
    return fn();
  } catch (error) {
    details.push(`${key}: ${error.message}`);
    return undefined;
  }
}

export function filterOffers(offers, args, now = Date.now()) {
  const matched = [];
  for (const offer of offers) {
    const status = computeStatus(offer, now);
    if (args.status !== 'all' && status !== args.status) continue;
    if (args.type && offer.type !== args.type) continue;
    if (args.store && offer.store !== args.store) continue;
    if (args.platform && !(offer.platformGroups || []).includes(args.platform)) continue;
    if (args.seasonal && !offer.isSeasonal) continue;
    if (args.mystery && !offer.isMystery) continue;
    if (args.endingSoonHours !== undefined) {
      const ends = offer.endsAt ? Date.parse(offer.endsAt) : NaN;
      if (!Number.isFinite(ends) || ends <= now || ends - now > args.endingSoonHours * 3_600_000) continue;
    }
    if (args.query) {
      const haystack = [offer.title, offer.storeLabel, offer.description, offer.typeLabel, ...(offer.genres || [])]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(args.query)) continue;
    }
    matched.push(offer);
  }

  const endsAt = (offer) => (offer.endsAt ? Date.parse(offer.endsAt) : Number.POSITIVE_INFINITY);
  switch (args.sort) {
    case 'value':
      matched.sort((a, b) => (b.worthUsd || 0) - (a.worthUsd || 0) || endsAt(a) - endsAt(b));
      break;
    case 'newest':
      matched.sort((a, b) => (Date.parse(b.discoveredAt || 0) || 0) - (Date.parse(a.discoveredAt || 0) || 0));
      break;
    case 'az':
      matched.sort((a, b) => String(a.normalizedTitle || a.title).localeCompare(String(b.normalizedTitle || b.title)));
      break;
    default:
      matched.sort((a, b) => {
        const aActive = computeStatus(a, now) === 'live' || computeStatus(a, now) === 'upcoming';
        const bActive = computeStatus(b, now) === 'live' || computeStatus(b, now) === 'upcoming';
        if (aActive !== bActive) return aActive ? -1 : 1;
        return endsAt(a) - endsAt(b);
      });
  }
  return matched;
}

/* --------------------------------- dataset ------------------------------- */

export async function loadDataset(dataFile = DEFAULT_DATA_FILE) {
  let text;
  try {
    text = await readFile(dataFile, 'utf8');
  } catch (error) {
    throw new Error(`Radar dataset not found at ${dataFile}: ${error.code || error.message}`);
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new Error(`Radar dataset is not valid JSON at ${dataFile}: ${error.message}`);
  }
  if (!data || !Array.isArray(data.offers)) throw new Error(`Radar dataset is malformed: missing offers[] at ${dataFile}`);
  return data;
}

export async function loadDatasetFresh(dataFile, cache) {
  const now = Date.now();
  let info;
  try {
    info = await stat(dataFile);
  } catch {
    // stat failure -> treat as not found on next load attempt.
    if (cache.data && cache.mtimeMs === undefined) return cache.data; // never loaded; leave cache empty
    throw new Error(`Radar dataset not found at ${dataFile}`);
  }
  if (cache.data && cache.mtimeMs === info.mtimeMs && cache.size === info.size) {
    return cache.data;
  }
  const data = await loadDataset(dataFile);
  cache.data = data;
  cache.mtimeMs = info.mtimeMs;
  cache.size = info.size;
  return data;
}

/* --------------------------------- tools --------------------------------- */

function buildSearchPayload(name, rawArgs, data, now) {
  const offers = data.offers;
  const args = parseSearchArgs(rawArgs);
  const matched = filterOffers(offers, args, now);
  const season = detectSeason(offers, now);
  const page = matched.slice(0, args.limit).map((offer) => compactOffer(offer, now));
  return {
    generatedAt: data.generatedAt,
    total: matched.length,
    returned: page.length,
    filters: {
      status: args.status,
      limit: args.limit,
      ...(args.type !== undefined ? { type: args.type } : {}),
      ...(args.platform !== undefined ? { platform: args.platform } : {}),
      ...(args.store !== undefined ? { store: args.store } : {}),
      ...(args.seasonal ? { seasonal: true } : {}),
      ...(args.mystery ? { mystery: true } : {}),
      ...(args.query !== undefined ? { query: args.query } : {}),
      ...(args.endingSoonHours !== undefined ? { endingSoonHours: args.endingSoonHours } : {}),
      sort: args.sort,
    },
    offers: page,
    season: {
      label: season.label ?? null,
      nextDrop: season.nextDrop ? { id: season.nextDrop.id } : null,
    },
  };
}

function buildGetOffer(rawArgs, data, now) {
  const offers = data.offers;
  if (rawArgs === null || typeof rawArgs !== 'object' || Array.isArray(rawArgs)) {
    throw new ToolInputError('arguments must be an object');
  }
  const known = new Set(['id']);
  const extra = Object.keys(rawArgs).filter((k) => !known.has(k));
  if (extra.length) throw new ToolInputError('Invalid arguments', extra.map((k) => `unknown argument: ${k}`));
  const id = asString(rawArgs.id, 'id', { required: true, max: 200 });
  const offer = offers.find((item) => item.id === id);
  if (!offer) throw new NotFoundError(`offer with id "${id}" not found`);
  const status = computeStatus(offer, now);
  return {
    id: offer.id,
    description: offer.description ?? null,
    instructions: offer.instructions ?? null,
    sources: (offer.sources || []).map((source) => ({ sourceId: source.sourceId })),
    status,
    store: offer.store,
    claimUrl: offer.claimUrl ?? null,
    detailsUrl: offer.detailsUrl ?? null,
    worthUsd: offer.worthUsd ?? null,
    isMystery: Boolean(offer.isMystery),
    isSeasonal: Boolean(offer.isSeasonal),
  };
}

function buildUpcomingDrops(rawArgs, data, now) {
  const offers = data.offers;
  if (rawArgs === null || typeof rawArgs !== 'object' || Array.isArray(rawArgs)) {
    throw new ToolInputError('arguments must be an object');
  }
  const limit = asInteger(rawArgs.limit, 'limit', { min: 1, max: 100 });
  const store = asString(rawArgs.store, 'store', { max: 24 })?.toLowerCase();
  const upcoming = offers
    .filter((offer) => computeStatus(offer, now) === 'upcoming' && (!store || offer.store === store))
    .sort((a, b) => Date.parse(a.startsAt || '0') - Date.parse(b.startsAt || '0'))
    .slice(0, limit ?? Infinity)
    .map((offer) => ({ id: offer.id, startsAt: offer.startsAt ?? null }));
  const season = detectSeason(offers, now);
  return {
    total: upcoming.length,
    returned: upcoming.length,
    drops: upcoming,
    season: { nextDrop: season.nextDrop ? { id: season.nextDrop.id } : null },
  };
}

function buildGetStats(data, now) {
  const offers = data.offers;
  const stats = computeStats(offers, now);
  const season = detectSeason(offers, now);
  const generated = Date.parse(data.generatedAt);
  return {
    generatedAt: data.generatedAt,
    checkedAt: new Date(now).toISOString(),
    ageSeconds: Number.isFinite(generated) ? Math.round((now - generated) / 1000) : 0,
    health: { status: (data.health && data.health.status) || 'unknown' },
    stats: {
      total: stats.total,
      live: stats.live,
      upcoming: stats.upcoming,
      expired: stats.expired,
    },
    stores: stats.stores,
    season: { nextDrop: season.nextDrop ? { id: season.nextDrop.id } : null },
  };
}

function buildListSources(data) {
  return {
    sources: (data.sources || []).map((source) => ({ id: source.id, url: source.url })),
    health: { status: (data.health && data.health.status) || 'unknown' },
    attribution: data.attribution ?? null,
  };
}

/* ------------------------------ server factory --------------------------- */

export function createRadarMcpServer({ dataFile = DEFAULT_DATA_FILE, now = () => Date.now(), log = () => {} } = {}) {
  let legacyVersion = null;
  const dataCache = {};
  const serverMeta = { [META_SERVER_INFO]: SERVER_INFO };

  function modernCheck(params) {
    if (params === null || typeof params !== 'object' || Array.isArray(params)) {
      return { error: { code: -32602, message: 'Invalid params: expected an object with _meta' } };
    }
    const meta = params._meta;
    if (meta === null || typeof meta !== 'object' || Array.isArray(meta)) {
      return {
        error: { code: -32602, message: `Invalid params: params._meta.${META_PROTOCOL} and params._meta.${META_CAPS} are required` },
      };
    }
    const version = meta[META_PROTOCOL];
    const capabilities = meta[META_CAPS];
    if (typeof version !== 'string' || version.length === 0) {
      return { error: { code: -32602, message: `Invalid params: missing params._meta.${META_PROTOCOL}` } };
    }
    if (capabilities === null || typeof capabilities !== 'object' || Array.isArray(capabilities)) {
      return { error: { code: -32602, message: `Invalid params: missing or invalid params._meta.${META_CAPS}` } };
    }
    if (version !== MODERN_PROTOCOL_VERSION) {
      return {
        error: { code: -32022, message: `Unsupported protocol version: ${version}`, data: { supported: [MODERN_PROTOCOL_VERSION], requested: version } },
      };
    }
    return { modern: true };
  }

  function isModernRequest(params) {
    return Boolean(params && typeof params === 'object' && !Array.isArray(params) && params._meta && typeof params._meta === 'object' && !Array.isArray(params._meta));
  }

  async function runTool(name, rawArgs) {
    let data;
    try {
      data = await loadDatasetFresh(dataFile, dataCache);
    } catch (error) {
      return { isError: true, payload: { error: error.message } };
    }
    let payload;
    try {
      switch (name) {
        case 'search_offers':
          payload = buildSearchPayload(name, rawArgs, data, now());
          break;
        case 'get_offer':
          payload = buildGetOffer(rawArgs, data, now());
          break;
        case 'upcoming_drops':
          payload = buildUpcomingDrops(rawArgs, data, now());
          break;
        case 'get_stats':
          if (rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) && Object.keys(rawArgs).length > 0) {
            const keys = Object.keys(rawArgs);
            throw new ToolInputError('get_stats accepts no arguments', keys.map((k) => `unknown argument: ${k}`));
          }
          payload = buildGetStats(data, now());
          break;
        case 'list_sources':
          payload = buildListSources(data);
          break;
        default:
          return { unknownTool: true, name };
      }
    } catch (error) {
      if (error instanceof ToolInputError) {
        return { isError: true, payload: { error: `Invalid arguments: ${error.message}`, details: error.details } };
      }
      if (error instanceof NotFoundError) {
        return { isError: true, payload: { error: error.message } };
      }
      throw error;
    }
    return { isError: false, payload };
  }

  function toolResult(outcome, modern) {
    const result = outcome.isError
      ? { content: [{ type: 'text', text: JSON.stringify(outcome.payload) }], isError: true }
      : {
          content: [{ type: 'text', text: JSON.stringify(outcome.payload) }],
          structuredContent: outcome.payload,
          isError: false,
        };
    if (modern) {
      result.resultType = 'complete';
      result._meta = serverMeta;
    }
    return result;
  }

  async function handleMessage(message) {
    if (message === null || typeof message !== 'object' || Array.isArray(message)) {
      return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } };
    }
    const { id, method, params } = message;
    const isNotification = !('id' in message) || id === undefined;
    const responseId = isNotification ? null : id;

    if (typeof method !== 'string' || !method) {
      if (isNotification) return null;
      return { jsonrpc: '2.0', id: responseId, error: { code: -32600, message: 'Invalid Request' } };
    }

    // Notifications never receive a reply.
    if (isNotification) return null;

    // server/discover is modern-only and always validates _meta.
    if (method === 'server/discover') {
      const check = modernCheck(params);
      if (check.error) return { jsonrpc: '2.0', id: responseId, error: check.error };
      return {
        jsonrpc: '2.0',
        id: responseId,
        result: {
          resultType: 'complete',
          supportedVersions: [MODERN_PROTOCOL_VERSION],
          capabilities: { tools: {} },
          _meta: serverMeta,
          instructions: INSTRUCTIONS,
          ttlMs: 300_000,
          cacheScope: 'public',
        },
      };
    }

    const modern = isModernRequest(params);
    if (modern) {
      const check = modernCheck(params);
      if (check.error) return { jsonrpc: '2.0', id: responseId, error: check.error };
    } else if (legacyVersion === null && (method === 'tools/list' || method === 'tools/call')) {
      // Fresh legacy connection: tool methods require initialize first.
      return { jsonrpc: '2.0', id: responseId, error: { code: -32602, message: 'initialize is required before tools/list or tools/call' } };
    }

    try {
      if (method === 'initialize') {
        if (isModernRequest(params)) {
          return { jsonrpc: '2.0', id: responseId, error: { code: -32602, message: 'initialize is a legacy method; modern clients use server/discover' } };
        }
        const requested = typeof params?.protocolVersion === 'string' ? params.protocolVersion : '';
        const negotiated = LEGACY_PROTOCOL_VERSIONS.includes(requested) ? requested : LEGACY_PROTOCOL_VERSIONS[0];
        legacyVersion = negotiated;
        log(`legacy initialize protocol=${negotiated} client=${params?.clientInfo?.name || 'unknown'}`);
        return {
          jsonrpc: '2.0',
          id: responseId,
          result: {
            protocolVersion: negotiated,
            capabilities: { tools: {} },
            serverInfo: { name: SERVER_INFO.name, version: SERVER_INFO.version },
            instructions: INSTRUCTIONS,
          },
        };
      }

      if (method === 'ping') {
        const result = modern ? { resultType: 'complete', _meta: serverMeta } : {};
        return { jsonrpc: '2.0', id: responseId, result };
      }

      if (method === 'tools/list') {
        const tools = modern
          ? TOOLS.map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema }))
          : TOOLS.map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema }));
        const result = modern
          ? { resultType: 'complete', tools, ttlMs: 300_000, cacheScope: 'public', _meta: serverMeta }
          : { tools };
        return { jsonrpc: '2.0', id: responseId, result };
      }

      if (method === 'tools/call') {
        if (params === null || typeof params !== 'object' || Array.isArray(params)) {
          return { jsonrpc: '2.0', id: responseId, error: { code: -32602, message: 'Invalid params: expected { name, arguments }' } };
        }
        const name = params.name;
        if (typeof name !== 'string' || !name) {
          return { jsonrpc: '2.0', id: responseId, error: { code: -32602, message: 'Invalid params: tool name is required' } };
        }
        const args = params.arguments ?? {};
        if (args === null || typeof args !== 'object' || Array.isArray(args)) {
          return { jsonrpc: '2.0', id: responseId, error: { code: -32602, message: 'Invalid params: arguments must be an object' } };
        }
        const outcome = await runTool(name, args);
        if (outcome.unknownTool) {
          const result = { content: [{ type: 'text', text: JSON.stringify({ error: `Unknown tool: ${name}` }) }], isError: true };
          if (modern) { result.resultType = 'complete'; result._meta = serverMeta; }
          return { jsonrpc: '2.0', id: responseId, result };
        }
        return { jsonrpc: '2.0', id: responseId, result: toolResult(outcome, modern) };
      }

      // Unknown method.
      return { jsonrpc: '2.0', id: responseId, error: { code: -32601, message: `Method not found: ${method}` } };
    } catch (error) {
      log(`internal error: ${error?.stack || error}`);
      return { jsonrpc: '2.0', id: responseId, error: { code: -32603, message: 'Internal error', data: { detail: error?.message || String(error) } } };
    }
  }

  return {
    handleMessage,
    get legacyProtocolVersion() {
      return legacyVersion;
    },
    dataFile,
  };
}

/* ----------------------------------- CLI --------------------------------- */

export async function main(argv = process.argv.slice(2)) {
  let dataFile = process.env.FREEBIE_RADAR_DATA || DEFAULT_DATA_FILE;
  try {
    const { values } = parseArgs({ args: argv, options: { data: { type: 'string' }, help: { type: 'boolean', short: 'h', default: false } } });
    if (values.help) {
      process.stdout.write(`Freebie Radar MCP server (stdio, dual-era MCP ${MODERN_PROTOCOL_VERSION} + legacy 2025-11-25)\nUsage: node mcp/server.mjs [--data path/to/offers.json]\nData: --data <file> or $FREEBIE_RADAR_DATA (defaults to public/data/offers.json)\n`);
      return;
    }
    if (values.data) dataFile = path.resolve(values.data);
  } catch (error) {
    process.stderr.write(`[freebie-radar-mcp] ${error.message}\n`);
    process.exit(2);
  }

  const server = createRadarMcpServer({ dataFile, log: (line) => process.stderr.write(`[freebie-radar-mcp] ${line}\n`) });
  try {
    const info = await stat(dataFile);
    process.stderr.write(`[freebie-radar-mcp] ready — data ${dataFile} (${info.size} bytes)\n`);
  } catch {
    process.stderr.write(`[freebie-radar-mcp] warning: data file not found at ${dataFile}; tool calls will return an error until it exists\n`);
  }

  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  let queue = Promise.resolve();
  let pending = 0;
  rl.on('line', (line) => {
    if (!line.trim()) return;
    pending += 1;
    queue = queue
      .then(async () => {
        let message;
        try {
          message = JSON.parse(line);
        } catch {
          process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })}\n`);
          return;
        }
        const response = await server.handleMessage(message);
        if (response) process.stdout.write(`${JSON.stringify(response)}\n`);
      })
      .catch((error) => {
        process.stderr.write(`[freebie-radar-mcp] handler failure: ${error?.stack || error}\n`);
      })
      .finally(() => {
        pending -= 1;
      });
  });
  rl.on('close', () => {
    const finish = () => (pending > 0 ? setTimeout(finish, 10) : queue.finally(() => process.exit(0)));
    void queue.finally(finish);
  });
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  main().catch((error) => {
    process.stderr.write(`[freebie-radar-mcp] fatal: ${error?.stack || error}\n`);
    process.exit(1);
  });
}
