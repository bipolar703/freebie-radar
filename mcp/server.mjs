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
 */
import { createInterface } from 'node:readline';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { computeStats, computeStatus, coarseDuration, detectSeason, HOUR_MS } from '../public/app/core.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_DATA_FILE = path.resolve(__dirname, '../public/data/offers.json');

export const MODERN_PROTOCOL_VERSION = '2026-07-28';
export const LEGACY_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
export const SERVER_INFO = { name: 'freebie-radar', version: '1.0.0', title: 'Freebie Radar' };

export const META_KEYS = {
  protocolVersion: 'io.modelcontextprotocol/protocolVersion',
  clientCapabilities: 'io.modelcontextprotocol/clientCapabilities',
  clientInfo: 'io.modelcontextprotocol/clientInfo',
  serverInfo: 'io.modelcontextprotocol/serverInfo',
};

const INSTRUCTIONS =
  'Freebie Radar tracks live and upcoming free game offers across Epic Games Store, Steam, GOG, Amazon Games, itch.io, IndieGala, Fab and mobile stores, including seasonal mystery drops. Start with next_drop or season_summary, then list_freebies to browse. All timestamps are UTC. Freebie Radar is read-only: it never claims offers or handles credentials; share claimUrl so the user claims on the official store page.';

export class ToolInputError extends Error {}

/* ----------------------------- tool definitions -------------------------- */

const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

export const TOOLS = [
  {
    name: 'list_freebies',
    title: 'List free offers',
    description:
      'List free game offers from the radar with filters and sorting. Defaults to live offers ending soonest. Returns compact offers with claimUrl, deadlines, worth and evidence sources.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        status: {
          type: 'string',
          enum: ['live', 'upcoming', 'expired', 'active', 'all'],
          default: 'live',
          description: 'lifecycle filter; "active" = live + upcoming, "all" = everything',
        },
        type: { type: 'string', enum: ['game', 'dlc', 'loot', 'asset', 'playtest', 'other'] },
        platform: { type: 'string', enum: ['pc', 'mobile', 'console', 'vr', 'other'], description: 'platform family' },
        store: { type: 'string', minLength: 2, maxLength: 24, description: 'store key, e.g. epic, steam, gog, amazon, itch, indiegala, fab, mobile' },
        seasonal: { type: 'boolean', description: 'only seasonal / holiday offers' },
        mystery: { type: 'boolean', description: 'only mystery drops' },
        endingWithinHours: { type: 'number', exclusiveMinimum: 0, maximum: 2160, description: 'only active offers ending within N hours from now' },
        search: { type: 'string', maxLength: 120, description: 'case-insensitive text match on title, store, genres and description' },
        sort: { type: 'string', enum: ['ending', 'value', 'newest', 'az'], default: 'ending' },
        limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
      },
    },
    annotations,
  },
  {
    name: 'get_freebie',
    title: 'Get one offer',
    description: 'Get the full record for a single offer by its id, including description, instructions, evidence sources and current status.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: { id: { type: 'string', minLength: 1, maxLength: 200, description: 'offer id from list_freebies' } },
      required: ['id'],
    },
    annotations,
  },
  {
    name: 'next_drop',
    title: 'Next scheduled drop',
    description: 'Show the next scheduled free drop (for example Epic’s 24-hour holiday mystery game) with countdown, cadence, upcoming schedule and currently live mystery/seasonal drops.',
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
    annotations,
  },
  {
    name: 'season_summary',
    title: 'Season summary',
    description: 'Summarize the active season: label, rhythm, live/upcoming/expired counts, value, store mix, mystery-drop count and data freshness.',
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
    annotations,
  },
  {
    name: 'radar_health',
    title: 'Radar health',
    description: 'Report dataset freshness, source status (which feeds succeeded, failed or were served stale), offer counts and schema version.',
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
    annotations,
  },
  {
    name: 'radar_links',
    title: 'Radar links',
    description: 'Return public URLs for the radar site, JSON dataset, Atom feed, iCalendar deadlines, repository and local commands.',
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

function compactOffer(offer, now) {
  const status = computeStatus(offer, now);
  const ends = offer.endsAt ? Date.parse(offer.endsAt) : NaN;
  const starts = offer.startsAt ? Date.parse(offer.startsAt) : NaN;
  return {
    id: offer.id,
    title: offer.title,
    store: offer.store,
    storeLabel: offer.storeLabel,
    type: offer.type,
    typeLabel: offer.typeLabel,
    status,
    startsAt: offer.startsAt ?? null,
    endsAt: offer.endsAt ?? null,
    ...(status !== 'expired' && Number.isFinite(ends)
      ? status === 'live'
        ? { endsIn: coarseDuration(ends - now), endsInHours: Math.round((ends - now) / HOUR_MS * 10) / 10 }
        : {}
      : {}),
    ...(status === 'upcoming' && Number.isFinite(starts) ? { startsIn: coarseDuration(starts - now) } : {}),
    claimUrl: offer.claimUrl,
    detailsUrl: offer.detailsUrl ?? null,
    imageUrl: offer.imageUrl ?? null,
    worth: offer.worth ?? null,
    worthUsd: offer.worthUsd ?? null,
    platforms: offer.platforms || [],
    genres: offer.genres || [],
    rating: offer.rating ?? null,
    isMystery: Boolean(offer.isMystery),
    isSeasonal: Boolean(offer.isSeasonal),
    isFlash: Boolean(offer.isFlash),
    confidence: offer.confidence,
    sourceIds: offer.sourceIds || [],
    description: truncate(offer.description, 320),
  };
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

/** Validate list_freebies arguments (exported for tests). */
export function parseListArgs(raw = {}) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new ToolInputError('arguments must be an object');
  const allowedKeys = new Set(['status', 'type', 'platform', 'store', 'seasonal', 'mystery', 'endingWithinHours', 'search', 'sort', 'limit']);
  for (const key of Object.keys(raw)) {
    if (!allowedKeys.has(key)) throw new ToolInputError(`unknown argument: ${key}`);
  }
  const args = {
    status: asEnum(raw.status, 'status', ['live', 'upcoming', 'expired', 'active', 'all'], 'live'),
    type: asEnum(raw.type, 'type', ['game', 'dlc', 'loot', 'asset', 'playtest', 'other'], undefined),
    platform: asEnum(raw.platform, 'platform', ['pc', 'mobile', 'console', 'vr', 'other'], undefined),
    store: asString(raw.store, 'store', { max: 24 })?.toLowerCase(),
    seasonal: asBoolean(raw.seasonal, 'seasonal'),
    mystery: asBoolean(raw.mystery, 'mystery'),
    search: asString(raw.search, 'search', { max: 120 })?.toLowerCase(),
    sort: asEnum(raw.sort, 'sort', ['ending', 'value', 'newest', 'az'], 'ending'),
    limit: 20,
  };
  if (raw.endingWithinHours !== undefined) {
    const hours = raw.endingWithinHours;
    if (typeof hours !== 'number' || !Number.isFinite(hours) || hours <= 0 || hours > 2160) {
      throw new ToolInputError('endingWithinHours must be a number between 0 (exclusive) and 2160');
    }
    args.endingWithinHours = hours;
  }
  if (raw.limit !== undefined) {
    if (!Number.isInteger(raw.limit) || raw.limit < 1 || raw.limit > 100) {
      throw new ToolInputError('limit must be an integer between 1 and 100');
    }
    args.limit = raw.limit;
  }
  return args;
}

export function filterOffers(offers, args, now = Date.now()) {
  const matched = [];
  for (const offer of offers) {
    const status = computeStatus(offer, now);
    if (args.status === 'active' && !['live', 'upcoming'].includes(status)) continue;
    if (['live', 'upcoming', 'expired'].includes(args.status) && status !== args.status) continue;
    if (args.type && offer.type !== args.type) continue;
    if (args.store && offer.store !== args.store) continue;
    if (args.platform && !(offer.platformGroups || []).includes(args.platform)) continue;
    if (args.seasonal && !offer.isSeasonal) continue;
    if (args.mystery && !offer.isMystery) continue;
    if (args.endingWithinHours !== undefined) {
      const ends = offer.endsAt ? Date.parse(offer.endsAt) : NaN;
      if (!Number.isFinite(ends) || ends <= now || ends - now > args.endingWithinHours * HOUR_MS) continue;
    }
    if (args.search) {
      const haystack = [offer.title, offer.storeLabel, offer.description, offer.typeLabel, ...(offer.genres || [])]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(args.search)) continue;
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
      matched.sort((a, b) => String(a.title).localeCompare(String(b.title)));
      break;
    default:
      matched.sort((a, b) => {
        const aStatus = computeStatus(a, now);
        const bStatus = computeStatus(b, now);
        const aActive = aStatus === 'live' || aStatus === 'upcoming';
        const bActive = bStatus === 'live' || bStatus === 'upcoming';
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
    throw new Error(`Radar dataset could not be read at ${dataFile}: ${error.code || error.message}`);
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new Error(`Radar dataset is not valid JSON: ${error.message}`);
  }
  if (!data || !Array.isArray(data.offers)) throw new Error('Radar dataset is missing offers[]');
  return data;
}

/* --------------------------------- tools --------------------------------- */

function buildToolPayload(name, rawArgs, data, now, dataFile) {
  const offers = data.offers;
  const active = offers.filter((offer) => ['live', 'upcoming'].includes(computeStatus(offer, now)));
  const args = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? rawArgs : {};

  if (name === 'list_freebies') {
    const parsed = parseListArgs(args);
    const matched = filterOffers(offers, parsed, now);
    return {
      generatedAt: data.generatedAt,
      asOf: new Date(now).toISOString(),
      timezone: 'UTC',
      season: {
        id: data.season?.id,
        label: data.season?.label,
        rhythmLabel: data.season?.rhythmLabel,
        nextDrop: data.season?.nextDrop ?? null,
      },
      totalOffers: offers.length,
      totalActive: active.length,
      matched: matched.length,
      returned: Math.min(matched.length, parsed.limit),
      filters: parsed,
      offers: matched.slice(0, parsed.limit).map((offer) => compactOffer(offer, now)),
    };
  }

  if (name === 'get_freebie') {
    const id = asString(args.id, 'id', { required: true, max: 200 });
    const offer = offers.find((item) => item.id === id);
    if (!offer) throw new ToolInputError(`no offer with id "${id}" (use list_freebies to discover ids)`);
    const status = computeStatus(offer, now);
    const ends = offer.endsAt ? Date.parse(offer.endsAt) : NaN;
    const starts = offer.startsAt ? Date.parse(offer.startsAt) : NaN;
    return {
      asOf: new Date(now).toISOString(),
      timezone: 'UTC',
      offer: {
        ...offer,
        status,
        ...(status === 'live' && Number.isFinite(ends) ? { endsIn: coarseDuration(ends - now) } : {}),
        ...(status === 'upcoming' && Number.isFinite(starts) ? { startsIn: coarseDuration(starts - now) } : {}),
      },
      reminder: 'Read-only radar: claim manually via offer.claimUrl on the official store.',
    };
  }

  if (name === 'next_drop') {
    const season = detectSeason(offers, now);
    const next = season.nextDrop;
    const starts = next?.startsAt ? Date.parse(next.startsAt) : NaN;
    const ends = next?.endsAt ? Date.parse(next.endsAt) : NaN;
    const upcoming = offers
      .filter((offer) => computeStatus(offer, now) === 'upcoming')
      .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
      .map((offer) => compactOffer(offer, now));
    const liveMystery = offers
      .filter((offer) => offer.isMystery && computeStatus(offer, now) === 'live')
      .map((offer) => compactOffer(offer, now));
    return {
      asOf: new Date(now).toISOString(),
      timezone: 'UTC',
      season: {
        id: season.id,
        label: season.label,
        rhythmLabel: season.rhythmLabel,
        cadenceHours: season.cadenceHours,
        tagline: season.tagline,
      },
      nextDrop: next
        ? {
            ...next,
            ...(Number.isFinite(starts) ? { startsIn: coarseDuration(starts - now) } : {}),
            ...(Number.isFinite(ends) ? { windowHours: Math.round(((ends - starts) / HOUR_MS) * 10) / 10 } : {}),
          }
        : null,
      liveMystery,
      upcoming,
      note: next ? 'Times are UTC. Offer details can change; confirm on the store page.' : 'No scheduled upcoming drop is currently listed.',
    };
  }

  if (name === 'season_summary') {
    const season = detectSeason(offers, now);
    const stats = computeStats(offers, now);
    return {
      asOf: new Date(now).toISOString(),
      timezone: 'UTC',
      generatedAt: data.generatedAt,
      season,
      stats,
      health: data.health ?? null,
      sourcesOk: data.health ? `${data.health.sourcesOk}/${data.health.sourcesTotal}` : null,
      totalOffers: offers.length,
    };
  }

  if (name === 'radar_health') {
    const generated = Date.parse(data.generatedAt);
    const ageMs = Number.isFinite(generated) ? now - generated : NaN;
    return {
      asOf: new Date(now).toISOString(),
      status: Number.isFinite(ageMs) && ageMs > 12 * HOUR_MS ? 'stale' : data.health?.status === 'fresh' ? 'fresh' : data.health?.status || 'unknown',
      generatedAt: data.generatedAt,
      ageHours: Number.isFinite(ageMs) ? Math.round((Math.max(0, ageMs) / HOUR_MS) * 10) / 10 : null,
      health: data.health ?? null,
      schemaVersion: data.schemaVersion,
      offerCount: offers.length,
      activeOfferCount: active.length,
      sources: (data.sources || []).map((source) => ({
        id: source.id,
        name: source.name,
        kind: source.kind,
        ok: source.ok,
        stale: source.stale,
        count: source.count,
        reused: source.reused ?? 0,
        error: source.error ?? null,
        url: source.url,
      })),
      siteUrl: data.siteUrl,
      dataFile,
    };
  }

  if (name === 'radar_links') {
    const base = String(data.siteUrl || 'https://bipolar703.github.io/freebie-radar/').replace(/\/?$/, '/');
    const repo = data.project?.repo || 'https://github.com/bipolar703/freebie-radar';
    return {
      site: base,
      jsonData: `${base}data/offers.json`,
      atomFeed: `${base}feed.xml`,
      calendarIcs: `${base}freebies.ics`,
      repository: repo,
      docs: {
        cheatsheet: `${repo}/blob/main/docs/CHEATSHEET.md`,
        mcp: `${repo}/blob/main/docs/MCP.md`,
        skill: `${repo}/blob/main/skills/freebie-radar/SKILL.md`,
      },
      localCommands: {
        collect: 'node scripts/collect.mjs',
        verify: 'node scripts/check-data.mjs && node --test test/*.test.mjs',
        query: 'node scripts/query.mjs --status live --type game --platform pc',
        mcp: `node mcp/server.mjs --data ${path.relative(process.cwd(), dataFile) || dataFile}`,
      },
      attribution: data.attribution ?? null,
    };
  }

  return null;
}

/* ------------------------------ server factory --------------------------- */

export function createRadarMcpServer({ dataFile = DEFAULT_DATA_FILE, now = () => Date.now(), log = () => {} } = {}) {
  let legacyVersion = null;

  const serverResultMeta = () => ({ [META_KEYS.serverInfo]: SERVER_INFO });

  function modernCheck(params) {
    if (params === null || typeof params !== 'object' || Array.isArray(params)) {
      return { error: { code: -32602, message: 'Invalid params: expected an object with _meta' } };
    }
    const meta = params._meta;
    if (meta === null || typeof meta !== 'object' || Array.isArray(meta)) {
      return {
        error: {
          code: -32602,
          message: `Invalid params: params._meta.${META_KEYS.protocolVersion} and params._meta.${META_KEYS.clientCapabilities} are required`,
        },
      };
    }
    const version = meta[META_KEYS.protocolVersion];
    const capabilities = meta[META_KEYS.clientCapabilities];
    if (typeof version !== 'string' || version.length === 0) {
      return { error: { code: -32602, message: `Invalid params: missing params._meta.${META_KEYS.protocolVersion}` } };
    }
    if (capabilities === null || typeof capabilities !== 'object' || Array.isArray(capabilities)) {
      return { error: { code: -32602, message: `Invalid params: missing or invalid params._meta.${META_KEYS.clientCapabilities}` } };
    }
    if (version !== MODERN_PROTOCOL_VERSION) {
      return {
        error: {
          code: -32022,
          message: `Unsupported protocol version: ${version}`,
          data: { supported: [MODERN_PROTOCOL_VERSION], requested: version },
        },
      };
    }
    return { modern: true };
  }

  function isModernRequest(params) {
    return Boolean(params && typeof params === 'object' && !Array.isArray(params) && params._meta && typeof params._meta === 'object' && !Array.isArray(params._meta));
  }

  async function runTool(name, args) {
    const tool = TOOLS.find((item) => item.name === name);
    if (!tool) return { unknownTool: true, name };
    let data;
    try {
      data = await loadDataset(dataFile);
    } catch (error) {
      return { isError: true, text: error.message };
    }
    let payload;
    try {
      payload = buildToolPayload(name, args, data, now(), dataFile);
    } catch (error) {
      if (error instanceof ToolInputError) return { isError: true, text: `Invalid arguments: ${error.message}` };
      throw error;
    }
    if (!payload) return { unknownTool: true, name };
    return { isError: false, payload };
  }

  function toolResult(outcome, modern) {
    const result = outcome.isError
      ? { content: [{ type: 'text', text: outcome.text }], isError: true }
      : {
          content: [{ type: 'text', text: JSON.stringify(outcome.payload, null, 2) }],
          structuredContent: outcome.payload,
          isError: false,
        };
    if (modern) {
      result.resultType = 'complete';
      result._meta = serverResultMeta();
    }
    return result;
  }

  async function handleMessage(message) {
    if (message === null || typeof message !== 'object' || Array.isArray(message)) {
      return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } };
    }
    const { id, method, params } = message;
    const isNotification = !('id' in message) || id === undefined;
    const hasId = !isNotification;
    const responseId = hasId ? id : null;

    if (message.jsonrpc !== '2.0' || typeof method !== 'string' || !method) {
      if (isNotification) return null;
      return { jsonrpc: '2.0', id: responseId, error: { code: -32600, message: 'Invalid Request' } };
    }

    // Notifications never receive a reply (legacy notifications/initialized, cancelled, etc.).
    if (isNotification) {
      if (method === 'notifications/initialized') log('legacy client initialized');
      return null;
    }

    // Modern-only discovery method.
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
          _meta: serverResultMeta(),
          instructions: INSTRUCTIONS,
          ttlMs: 3_600_000,
          cacheScope: 'public',
        },
      };
    }

    const modern = method === 'initialize' ? false : isModernRequest(params);
    if (modern) {
      const check = modernCheck(params);
      if (check.error) return { jsonrpc: '2.0', id: responseId, error: check.error };
    }

    try {
      if (method === 'initialize') {
        if (isModernRequest(params)) {
          return { jsonrpc: '2.0', id: responseId, error: checkError('initialize is a legacy method; modern clients use server/discover') };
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
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: SERVER_INFO.name, version: SERVER_INFO.version, title: SERVER_INFO.title },
            instructions: INSTRUCTIONS,
          },
        };
      }

      if (method === 'ping') {
        const result = modern ? { resultType: 'complete', _meta: serverResultMeta() } : {};
        return { jsonrpc: '2.0', id: responseId, result };
      }

      if (method === 'tools/list') {
        const result = modern
          ? { resultType: 'complete', tools: TOOLS, ttlMs: 300_000, cacheScope: 'public', _meta: serverResultMeta() }
          : { tools: TOOLS };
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
          return { jsonrpc: '2.0', id: responseId, error: { code: -32602, message: `Unknown tool: ${name}` } };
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

  function checkError(message) {
    return { code: -32602, message };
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
      process.stdout.write(`Freebie Radar MCP server (stdio, dual-era MCP ${MODERN_PROTOCOL_VERSION} + legacy 2025-11-25)\nUsage: node mcp/server.mjs [--data path/to/offers.json]\n`);
      return;
    }
    if (values.data) dataFile = path.resolve(values.data);
  } catch (error) {
    process.stderr.write(`[freebie-radar-mcp] ${error.message}\n`);
    process.exit(2);
  }

  const server = createRadarMcpServer({ dataFile, log: (line) => process.stderr.write(`[freebie-radar-mcp] ${line}\n`) });
  // Touch the data file once so misconfiguration is visible in the logs, but keep serving.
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
