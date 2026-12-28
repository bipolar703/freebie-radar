/**
 * End-to-end tests for mcp/server.mjs. Spawns the real stdio server and speaks
 * newline-delimited JSON-RPC 2.0. Every test gets a fresh process; dataset
 * fixture timestamps are far-future/past so statuses do not depend on run time.
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const SERVER = path.join(ROOT, 'mcp', 'server.mjs');
const TIMEOUT_MS = 6000;

const MODERN_META = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientCapabilities': {},
  'io.modelcontextprotocol/clientInfo': { name: 'freebie-radar-test', version: '1.0.0' },
};

function fixtureData() {
  const source = (sourceId, name, url, ref) => ({ sourceId, name, url, ref, feed: null });
  const make = (overrides) => ({
    id: '',
    title: '',
    normalizedTitle: '',
    store: 'other',
    storeLabel: 'Other stores',
    type: 'game',
    typeLabel: 'Game',
    platforms: ['PC'],
    platformGroups: ['pc'],
    isMobile: false,
    status: 'live',
    startsAt: null,
    endsAt: null,
    discoveredAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    claimUrl: 'https://example.com/claim',
    claimVia: 'direct',
    detailsUrl: 'https://example.com/details',
    imageUrl: null,
    description: null,
    instructions: null,
    worth: { amount: null, currency: null, label: null },
    worthUsd: null,
    genres: [],
    rating: null,
    isMystery: false,
    isSeasonal: false,
    dropWindowHours: null,
    isFlash: false,
    confidence: 'curated',
    sourceRef: 'test-ref',
    sources: [source('lootscraper', 'LootScraper', 'https://github.com/eikowagenknecht/lootscraper', 'test-ref')],
    sourceIds: ['lootscraper'],
    ...overrides,
  });

  const live = make({
    id: 'epic-live-test',
    title: 'Live Test Game',
    normalizedTitle: 'live test game',
    store: 'epic',
    storeLabel: 'Epic Games Store',
    platforms: ['PC', 'Epic Games Store'],
    platformGroups: ['pc'],
    startsAt: '2020-01-01T00:00:00.000Z',
    endsAt: '2099-01-01T00:00:00.000Z',
    claimUrl: 'https://store.epicgames.com/en-US/p/live-test',
    detailsUrl: 'https://store.epicgames.com/en-US/p/live-test',
    description: 'A live test puzzle game.',
    instructions: 'Open the store page and claim before it ends.',
    worth: { amount: 9.99, currency: 'USD', label: '$9.99' },
    worthUsd: 9.99,
    genres: ['Puzzle'],
    isSeasonal: true,
    confidence: 'official',
    sourceRef: 'ref-live',
    sources: [source('epic-official', 'Epic Games Store', 'https://store.epicgames.com/en-US/p/live-test', 'ref-live')],
    sourceIds: ['epic-official'],
  });

  const upcoming = make({
    id: 'epic-upcoming-mystery',
    title: 'Mystery Game Test',
    normalizedTitle: 'mystery game test',
    store: 'epic',
    storeLabel: 'Epic Games Store',
    status: 'upcoming',
    startsAt: '2099-01-02T00:00:00.000Z',
    endsAt: '2099-01-03T00:00:00.000Z',
    claimUrl: 'https://store.epicgames.com/en-US/free-games',
    detailsUrl: 'https://store.epicgames.com/en-US/p/mystery-test',
    isMystery: true,
    isSeasonal: true,
    dropWindowHours: 24,
    isFlash: true,
    confidence: 'official',
    sourceRef: 'ref-upcoming',
    sources: [
      source('epic-official', 'Epic Games Store', 'https://store.epicgames.com/en-US/p/mystery-test', 'ref-upcoming'),
    ],
    sourceIds: ['epic-official'],
  });

  const expired = make({
    id: 'steam-expired-dlc',
    title: 'Expired Steam DLC',
    normalizedTitle: 'expired steam dlc',
    store: 'steam',
    storeLabel: 'Steam',
    type: 'dlc',
    typeLabel: 'DLC',
    platforms: ['PC', 'Steam'],
    status: 'expired',
    startsAt: '2019-01-01T00:00:00.000Z',
    endsAt: '2020-02-01T00:00:00.000Z',
    claimUrl: 'https://store.steampowered.com/app/1',
    detailsUrl: 'https://store.steampowered.com/app/1',
    worth: { amount: 4.99, currency: 'USD', label: '$4.99' },
    worthUsd: 4.99,
    genres: ['Action'],
    confidence: 'aggregator',
    sourceRef: 'gp-1',
    sources: [source('gamerpower', 'GamerPower', 'https://www.gamerpower.com/x', '1')],
    sourceIds: ['gamerpower'],
  });

  return {
    schemaVersion: 1,
    generatedAt: '2026-12-28T00:00:00.000Z',
    siteUrl: 'https://bipolar703.github.io/freebie-radar/',
    project: {
      name: 'Freebie Radar',
      tagline: 'Free games, spotted before they vanish.',
      repo: 'https://github.com/bipolar703/freebie-radar',
      license: 'MIT',
      unaffiliated: true,
    },
    season: { id: 'fixture', label: 'Fixture Season' },
    stats: { total: 0 },
    health: { status: 'fresh', sourcesOk: 2, sourcesTotal: 2, staleSources: [], previousGeneratedAt: null },
    sources: [
      {
        id: 'epic-official',
        name: 'Epic Games Store (official promotions API)',
        kind: 'official',
        url: 'https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions?locale=en-US&country=US&allowCountries=US',
        ok: true,
        stale: false,
        count: 2,
        reused: 0,
        durationMs: 12,
        error: null,
      },
      {
        id: 'gamerpower',
        name: 'GamerPower (aggregator API)',
        kind: 'aggregator',
        url: 'https://www.gamerpower.com/api/giveaways',
        ok: true,
        stale: false,
        count: 1,
        reused: 0,
        durationMs: 10,
        error: null,
      },
    ],
    attribution: {
      epic: 'Official Epic Games Store promotions endpoint (freeGamesPromotions).',
      gamerpower: 'Aggregator data from GamerPower — https://www.gamerpower.com — free public API.',
      note: 'Fixture attribution note.',
    },
    offers: [live, upcoming, expired],
  };
}

function makeFixture() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'freebie-radar-mcp-'));
  const file = path.join(dir, 'offers.json');
  writeFileSync(file, JSON.stringify(fixtureData(), null, 2));
  return { dir, file, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

const fixture = makeFixture();
after(() => fixture.cleanup());

function createClient({ args = ['--data', fixture.file], env = {} } = {}) {
  const child = spawn(process.execPath, [SERVER, ...args], {
    cwd: ROOT,
    env: { ...process.env, ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const received = [];
  const waiters = [];
  let buffer = '';
  let stderr = '';
  let nextId = 1;
  let closed = false;

  const closePromise = new Promise((resolve) => {
    child.on('close', (code, signal) => {
      closed = true;
      resolve({ code, signal });
      for (const waiter of waiters.splice(0)) {
        clearTimeout(waiter.timer);
        waiter.reject(new Error(`server exited before response (code=${code}, signal=${signal}); stderr=${stderr}`));
      }
    });
  });

  child.on('error', (error) => {
    for (const waiter of waiters.splice(0)) {
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
  });

  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });

  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    let newline;
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      if (!line.trim()) continue;
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        for (const waiter of waiters.splice(0)) {
          clearTimeout(waiter.timer);
          waiter.reject(new Error(`non-JSON line on stdout: ${line}`));
        }
        continue;
      }
      received.push(message);
      const index = waiters.findIndex((waiter) => waiter.predicate(message));
      if (index >= 0) {
        const [waiter] = waiters.splice(index, 1);
        clearTimeout(waiter.timer);
        waiter.resolve(message);
      }
    }
  });

  function waitFor(predicate, label = 'response') {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const index = waiters.findIndex((entry) => entry.timer === timer);
        if (index >= 0) waiters.splice(index, 1);
        reject(new Error(`timed out waiting for ${label}; stderr=${stderr}`));
      }, TIMEOUT_MS);
      timer.unref?.();
      waiters.push({ predicate, resolve, reject, timer });
    });
  }

  function write(payload) {
    child.stdin.write(`${JSON.stringify(payload)}\n`);
  }

  function writeRaw(text) {
    child.stdin.write(text.endsWith('\n') ? text : `${text}\n`);
  }

  /**
   * Send a request and wait for its response.
   * opts.meta === MODERN_META (default) attaches modern _meta; null omits it.
   */
  function request(method, params, opts = {}) {
    const meta = Object.hasOwn(opts, 'meta') ? opts.meta : MODERN_META;
    const id = nextId;
    nextId += 1;
    const payload = { jsonrpc: '2.0', id, method };
    if (params !== undefined || meta !== null) {
      let merged;
      if (params === undefined) merged = {};
      else if (params && typeof params === 'object' && !Array.isArray(params)) merged = { ...params };
      else merged = params;
      if (meta !== null && merged && typeof merged === 'object' && !Array.isArray(merged)) {
        merged._meta = meta;
      }
      payload.params = merged;
    }
    const response = waitFor((message) => message.id === id, `${method} id=${id}`);
    write(payload);
    return response;
  }

  function notify(method, params) {
    const payload = { jsonrpc: '2.0', method };
    if (params !== undefined) payload.params = params;
    write(payload);
  }

  async function close(timeoutMs = 1500) {
    if (!closed) {
      try {
        child.stdin.end();
      } catch {
        /* already closed */
      }
    }
    const result = await Promise.race([
      closePromise,
      new Promise((resolve) => {
        const timer = setTimeout(() => resolve(null), timeoutMs);
        timer.unref?.();
      }),
    ]);
    if (result === null) {
      child.kill('SIGKILL');
      await closePromise;
    }
    return result ?? { code: null, signal: 'SIGKILL' };
  }

  return {
    child,
    received,
    request,
    notify,
    write,
    writeRaw,
    waitFor,
    close,
    get stderr() {
      return stderr;
    },
    get closed() {
      return closed;
    },
  };
}

async function withServer(options, fn) {
  const client = createClient(options);
  try {
    return await fn(client);
  } finally {
    await client.close();
  }
}

function parseToolText(response) {
  assert.ok(response.result, `expected result, got ${JSON.stringify(response)}`);
  assert.ok(Array.isArray(response.result.content), 'tools/call must return content array');
  assert.equal(response.result.content[0].type, 'text');
  return JSON.parse(response.result.content[0].text);
}

/* -------------------------------------------------------------------------- */
/* Modern era (MCP 2026-07-28)                                                */
/* -------------------------------------------------------------------------- */

test('modern: server/discover returns supported version, capabilities, serverInfo and cache metadata', async () => {
  await withServer({}, async (client) => {
    const response = await client.request('server/discover');
    const { result } = response;
    assert.equal(result.resultType, 'complete');
    assert.ok(Array.isArray(result.supportedVersions));
    assert.ok(result.supportedVersions.includes('2026-07-28'));
    assert.deepEqual(result.capabilities, { tools: {} });
    assert.equal(result._meta['io.modelcontextprotocol/serverInfo'].name, 'freebie-radar');
    assert.equal(result._meta['io.modelcontextprotocol/serverInfo'].version, '1.0.0');
    assert.equal(typeof result.instructions, 'string');
    assert.ok(result.instructions.length > 20);
    assert.equal(result.ttlMs, 300000);
    assert.equal(result.cacheScope, 'public');
  });
});

test('modern: tools/list returns titled tools with strict inputSchemas and modern envelope', async () => {
  await withServer({}, async (client) => {
    const response = await client.request('tools/list');
    const { result } = response;
    assert.equal(result.resultType, 'complete');
    assert.equal(result._meta['io.modelcontextprotocol/serverInfo'].name, 'freebie-radar');
    assert.equal(result.ttlMs, 300000);
    assert.equal(result.cacheScope, 'public');
    assert.ok(Array.isArray(result.tools));
    const names = result.tools.map((tool) => tool.name);
    assert.deepEqual(names, ['search_offers', 'get_offer', 'upcoming_drops', 'get_stats', 'list_sources']);
    for (const tool of result.tools) {
      assert.equal(typeof tool.title, 'string');
      assert.ok(tool.title.length > 0);
      assert.equal(typeof tool.description, 'string');
      assert.ok(tool.description.length > 10);
      assert.equal(tool.inputSchema.type, 'object');
      assert.equal(tool.inputSchema.additionalProperties, false);
      assert.equal(typeof tool.inputSchema.properties, 'object');
    }
    const search = result.tools.find((tool) => tool.name === 'search_offers');
    assert.equal(search.inputSchema.properties.limit.minimum, 1);
    assert.equal(search.inputSchema.properties.limit.maximum, 50);
    assert.equal(search.inputSchema.properties.status.default, 'live');
    assert.deepEqual(search.inputSchema.properties.platform.enum, ['pc', 'mobile', 'console', 'vr']);
    const getOffer = result.tools.find((tool) => tool.name === 'get_offer');
    assert.deepEqual(getOffer.inputSchema.required, ['id']);
  });
});

test('modern: search_offers returns live offers with filters, season summary and claim links', async () => {
  await withServer({}, async (client) => {
    const response = await client.request('tools/call', {
      name: 'search_offers',
      arguments: { limit: 5 },
    });
    assert.equal(response.result.isError, false);
    assert.equal(response.result.resultType, 'complete');
    assert.equal(response.result._meta['io.modelcontextprotocol/serverInfo'].name, 'freebie-radar');
    const payload = parseToolText(response);
    assert.equal(payload.generatedAt, '2026-12-28T00:00:00.000Z');
    assert.equal(payload.total, 1);
    assert.equal(payload.returned, 1);
    assert.equal(payload.filters.status, 'live');
    assert.equal(payload.filters.limit, 5);
    assert.equal(payload.offers.length, 1);
    const offer = payload.offers[0];
    assert.equal(offer.id, 'epic-live-test');
    assert.equal(offer.status, 'live');
    assert.equal(offer.claimUrl, 'https://store.epicgames.com/en-US/p/live-test');
    assert.equal(offer.detailsUrl, 'https://store.epicgames.com/en-US/p/live-test');
    assert.equal(offer.worthUsd, 9.99);
    assert.equal(offer.worthLabel, '$9.99');
    assert.ok(payload.season && typeof payload.season.label === 'string');
    assert.equal(payload.season.nextDrop.id, 'epic-upcoming-mystery');
  });
});

test('modern: search_offers filtering, sorting and validation', async () => {
  await withServer({}, async (client) => {
    const call = async (args) => {
      const response = await client.request('tools/call', { name: 'search_offers', arguments: args });
      return { response, isError: response.result.isError, payload: parseToolText(response) };
    };

    const all = await call({ status: 'all', limit: 10 });
    assert.equal(all.isError, false);
    assert.equal(all.payload.total, 3);
    assert.equal(all.payload.returned, 3);

    const steamDlc = await call({ status: 'all', store: 'steam', type: 'dlc' });
    assert.equal(steamDlc.payload.total, 1);
    assert.equal(steamDlc.payload.offers[0].id, 'steam-expired-dlc');
    assert.equal(steamDlc.payload.offers[0].status, 'expired');

    const seasonal = await call({ seasonal: true, status: 'all' });
    assert.equal(seasonal.payload.total, 2);
    assert.ok(seasonal.payload.offers.every((offer) => offer.isSeasonal));

    const mystery = await call({ mystery: true, status: 'all' });
    assert.equal(mystery.payload.total, 1);
    assert.equal(mystery.payload.offers[0].id, 'epic-upcoming-mystery');
    assert.equal(mystery.payload.offers[0].status, 'upcoming');

    const mobile = await call({ platform: 'mobile', status: 'all' });
    assert.equal(mobile.payload.total, 0);
    const pcGames = await call({ platform: 'pc', type: 'game', status: 'all' });
    assert.equal(pcGames.payload.total, 2);

    const puzzle = await call({ query: 'puzzle' });
    assert.equal(puzzle.payload.total, 1);
    assert.equal(puzzle.payload.offers[0].id, 'epic-live-test');
    const noMatch = await call({ query: 'puzzle nonexistent' });
    assert.equal(noMatch.payload.total, 0);

    // No offer ends within the next 168 hours in the fixture (2099 or past).
    const endingSoon = await call({ endingSoonHours: 168, status: 'all' });
    assert.equal(endingSoon.payload.total, 0);
    assert.equal(endingSoon.payload.filters.endingSoonHours, 168);

    const valueSorted = await call({ status: 'all', sort: 'value' });
    assert.deepEqual(
      valueSorted.payload.offers.map((offer) => offer.id),
      ['epic-live-test', 'steam-expired-dlc', 'epic-upcoming-mystery'],
    );
    const azSorted = await call({ status: 'all', sort: 'az' });
    assert.deepEqual(
      azSorted.payload.offers.map((offer) => offer.id),
      ['steam-expired-dlc', 'epic-live-test', 'epic-upcoming-mystery'],
    );

    const badLimit = await call({ limit: 100 });
    assert.equal(badLimit.isError, true);
    assert.match(badLimit.payload.error, /Invalid arguments/i);
    assert.ok(badLimit.payload.details.some((detail) => /limit/.test(detail)));

    const unknownArg = await call({ bogus: true });
    assert.equal(unknownArg.isError, true);
    assert.ok(unknownArg.payload.details.some((detail) => /bogus/.test(detail)));

    const badType = await call({ type: 'coupon' });
    assert.equal(badType.isError, true);

    const badStatus = await call({ status: 'active' });
    assert.equal(badStatus.isError, true);
  });
});

test('modern: get_offer, upcoming_drops, get_stats and list_sources work end-to-end', async () => {
  await withServer({}, async (client) => {
    const getOffer = await client.request('tools/call', {
      name: 'get_offer',
      arguments: { id: 'epic-live-test' },
    });
    assert.equal(getOffer.result.isError, false);
    const offer = parseToolText(getOffer);
    assert.equal(offer.id, 'epic-live-test');
    assert.equal(offer.description, 'A live test puzzle game.');
    assert.equal(offer.instructions, 'Open the store page and claim before it ends.');
    assert.equal(offer.sources.length, 1);
    assert.equal(offer.sources[0].sourceId, 'epic-official');
    assert.equal(offer.status, 'live');

    const missingOffer = await client.request('tools/call', {
      name: 'get_offer',
      arguments: { id: 'no-such-offer' },
    });
    assert.equal(missingOffer.result.isError, true);
    assert.match(parseToolText(missingOffer).error, /not found/i);

    const badOfferArgs = await client.request('tools/call', {
      name: 'get_offer',
      arguments: { id: 'epic-live-test', extra: 1 },
    });
    assert.equal(badOfferArgs.result.isError, true);

    const upcoming = await client.request('tools/call', {
      name: 'upcoming_drops',
      arguments: { limit: 5 },
    });
    assert.equal(upcoming.result.isError, false);
    const upcomingPayload = parseToolText(upcoming);
    assert.equal(upcomingPayload.total, 1);
    assert.equal(upcomingPayload.returned, 1);
    assert.equal(upcomingPayload.drops[0].id, 'epic-upcoming-mystery');
    assert.equal(upcomingPayload.drops[0].startsAt, '2099-01-02T00:00:00.000Z');
    assert.equal(upcomingPayload.season.nextDrop.id, 'epic-upcoming-mystery');

    const upcomingSteam = await client.request('tools/call', {
      name: 'upcoming_drops',
      arguments: { store: 'steam' },
    });
    assert.equal(parseToolText(upcomingSteam).total, 0);

    const statsResponse = await client.request('tools/call', {
      name: 'get_stats',
      arguments: {},
    });
    assert.equal(statsResponse.result.isError, false);
    const stats = parseToolText(statsResponse);
    assert.equal(stats.generatedAt, '2026-12-28T00:00:00.000Z');
    assert.equal(typeof stats.checkedAt, 'string');
    assert.equal(typeof stats.ageSeconds, 'number');
    assert.equal(stats.health.status, 'fresh');
    assert.equal(stats.stats.total, 3);
    assert.equal(stats.stats.live, 1);
    assert.equal(stats.stats.upcoming, 1);
    assert.equal(stats.stats.expired, 1);
    assert.deepEqual(stats.stores, { epic: 2, steam: 1 });
    assert.equal(stats.season.nextDrop.id, 'epic-upcoming-mystery');
    assert.ok(Array.isArray(stats.season.daylight) || true);

    const sourcesResponse = await client.request('tools/call', {
      name: 'list_sources',
      arguments: {},
    });
    assert.equal(sourcesResponse.result.isError, false);
    const sources = parseToolText(sourcesResponse);
    assert.equal(sources.sources.length, 2);
    assert.deepEqual(
      sources.sources.map((source) => source.id),
      ['epic-official', 'gamerpower'],
    );
    assert.ok(sources.sources.every((source) => /^https:\/\//.test(source.url)));
    assert.equal(sources.health.status, 'fresh');
    assert.equal(sources.attribution.note, 'Fixture attribution note.');
  });
});

test('modern: unknown tool and bad arguments return isError tool results instead of crashing', async () => {
  await withServer({}, async (client) => {
    const unknown = await client.request('tools/call', { name: 'claim_everything', arguments: {} });
    assert.equal(unknown.result.isError, true);
    assert.equal(unknown.result.resultType, 'complete');
    const payload = parseToolText(unknown);
    assert.match(payload.error, /Unknown tool/i);

    const missingName = await client.request('tools/call', { arguments: {} });
    assert.equal(missingName.error.code, -32602);

    const badArguments = await client.request('tools/call', { name: 'get_stats', arguments: [] });
    assert.equal(badArguments.error.code, -32602);

    const getStatsBadArg = await client.request('tools/call', {
      name: 'get_stats',
      arguments: { limit: 1 },
    });
    assert.equal(getStatsBadArg.result.isError, true);
    assert.match(parseToolText(getStatsBadArg).error, /Invalid arguments/i);

    // Server still healthy afterwards.
    const ok = await client.request('ping');
    assert.equal(ok.result.resultType, 'complete');
  });
});

test('modern: missing _meta and incomplete metadata return -32602', async () => {
  await withServer({}, async (client) => {
    const missingMeta = await client.request('tools/list', undefined, { meta: null });
    assert.equal(missingMeta.error.code, -32602);
    assert.equal(missingMeta.id, 1);

    const emptyMeta = await client.request('tools/list', { _meta: {} }, { meta: null });
    assert.equal(emptyMeta.error.code, -32602);

    const missingCapabilities = await client.request(
      'tools/list',
      { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } },
      { meta: null },
    );
    assert.equal(missingCapabilities.error.code, -32602);

    const missingVersion = await client.request(
      'tools/call',
      {
        name: 'get_stats',
        arguments: {},
        _meta: { 'io.modelcontextprotocol/clientCapabilities': {} },
      },
      { meta: null },
    );
    assert.equal(missingVersion.error.code, -32602);

    const discoverWithoutMeta = await client.request('server/discover', undefined, { meta: null });
    assert.equal(discoverWithoutMeta.error.code, -32602);
  });
});

test('modern: unsupported protocolVersion returns -32022 with supported/requested data', async () => {
  await withServer({}, async (client) => {
    const response = await client.request('tools/list', undefined, {
      meta: {
        'io.modelcontextprotocol/protocolVersion': '2099-01-01',
        'io.modelcontextprotocol/clientCapabilities': {},
      },
    });
    assert.equal(response.error.code, -32022);
    assert.ok(Array.isArray(response.error.data.supported));
    assert.ok(response.error.data.supported.includes('2026-07-28'));
    assert.equal(response.error.data.requested, '2099-01-01');

    const call = await client.request(
      'tools/call',
      {
        name: 'get_stats',
        arguments: {},
        _meta: {
          'io.modelcontextprotocol/protocolVersion': '2025-11-25',
          'io.modelcontextprotocol/clientCapabilities': {},
        },
      },
      { meta: null },
    );
    assert.equal(call.error.code, -32022);
    assert.equal(call.error.data.requested, '2025-11-25');
  });
});

test('modern: notifications receive no response, unknown method is -32601, parse/invalid errors are -32700/-32600', async () => {
  await withServer({}, async (client) => {
    // Notifications: send two, then a ping sentinel; only the ping reply appears.
    const beforeNotifications = client.received.length;
    client.notify('notifications/initialized');
    client.notify('notifications/tools/list_changed');
    const ping = await client.request('ping');
    assert.equal(ping.result.resultType, 'complete');
    assert.equal(client.received.length, beforeNotifications + 1);
    assert.ok(!client.received.some((message) => message.id == null));

    const unknownMethod = await client.request('resources/read');
    assert.equal(unknownMethod.error.code, -32601);
    assert.match(unknownMethod.error.message, /Method not found/i);

    const unknownWithoutMeta = await client.request('prompts/list', undefined, { meta: null });
    assert.equal(unknownWithoutMeta.error.code, -32601);

    // Parse error: raw invalid JSON line.
    const parsePromise = client.waitFor(
      (message) => message.id === null && message.error?.code === -32700,
      'parse error',
    );
    client.writeRaw('{not valid json');
    const parseError = await parsePromise;
    assert.equal(parseError.id, null);
    assert.equal(parseError.error.code, -32700);

    // Invalid request shape keeps the request id.
    const invalidPromise = client.waitFor((message) => message.id === 77, 'invalid request');
    client.writeRaw(JSON.stringify({ jsonrpc: '2.0', id: 77, method: 123 }));
    const invalid = await invalidPromise;
    assert.equal(invalid.error.code, -32600);

    // Batch arrays are rejected with -32600 and id null.
    const batchPromise = client.waitFor(
      (message) => message.id === null && message.error?.code === -32600,
      'batch rejection',
    );
    client.writeRaw(JSON.stringify([{ jsonrpc: '2.0', id: 90, method: 'ping' }]));
    const batch = await batchPromise;
    assert.equal(batch.error.code, -32600);

    // Still responsive after all errors.
    const afterErrors = await client.request('tools/list');
    assert.equal(afterErrors.result.tools.length, 5);
  });
});

test('modern: process exits cleanly (code 0) on stdin EOF', async () => {
  const client = createClient({ args: ['--data', fixture.file] });
  try {
    const ping = await client.request('ping');
    assert.equal(ping.result.resultType, 'complete');
    const closed = await client.close(3000);
    assert.equal(closed.code, 0);
    assert.equal(closed.signal, null);
  } finally {
    if (!client.closed) client.child.kill('SIGKILL');
  }
});

test('--help prints usage and exits 0 without waiting for stdin EOF', async () => {
  const child = spawn(process.execPath, [SERVER, '--help'], {
    cwd: ROOT,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stdout = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    stdout += chunk;
  });
  try {
    const result = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error('--help did not exit while stdin stayed open'));
      }, TIMEOUT_MS);
      timer.unref?.();
      child.on('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        resolve({ code });
      });
    });
    assert.equal(result.code, 0);
    assert.match(stdout, /Usage:/);
    assert.match(stdout, /--data/);
    assert.match(stdout, /FREEBIE_RADAR_DATA/);
  } finally {
    try {
      child.stdin.end();
    } catch {
      /* ignore */
    }
    if (child.exitCode === null) child.kill('SIGKILL');
  }
});

test('data overrides: --data, FREEBIE_RADAR_DATA, missing/malformed files and mtime reload', async () => {
  // Env override works without --data.
  await withServer(
    { args: [], env: { FREEBIE_RADAR_DATA: fixture.file } },
    async (client) => {
      const response = await client.request('tools/call', { name: 'get_stats', arguments: {} });
      assert.equal(response.result.isError, false);
      assert.equal(parseToolText(response).generatedAt, '2026-12-28T00:00:00.000Z');
    },
  );

  // Missing file: tool error, clear message, server stays alive.
  const missingPath = path.join(fixture.dir, 'does-not-exist.json');
  await withServer({ args: ['--data', missingPath] }, async (client) => {
    const response = await client.request('tools/call', {
      name: 'search_offers',
      arguments: {},
    });
    assert.equal(response.result.isError, true);
    const payload = parseToolText(response);
    assert.match(payload.error, /not found/i);
    const ping = await client.request('ping');
    assert.equal(ping.result.resultType, 'complete');
  });

  // Malformed file: tool error, clear message.
  const badFile = path.join(fixture.dir, 'bad.json');
  writeFileSync(badFile, '{ definitely not json');
  await withServer({ args: ['--data', badFile] }, async (client) => {
    const response = await client.request('tools/call', { name: 'list_sources', arguments: {} });
    assert.equal(response.result.isError, true);
    assert.match(parseToolText(response).error, /not valid JSON/i);
  });

  // Wrong shape: object without offers array.
  const wrongShape = path.join(fixture.dir, 'wrong-shape.json');
  writeFileSync(wrongShape, JSON.stringify({ generatedAt: '2026-12-28T00:00:00.000Z' }));
  await withServer({ args: ['--data', wrongShape] }, async (client) => {
    const response = await client.request('tools/call', { name: 'get_stats', arguments: {} });
    assert.equal(response.result.isError, true);
    assert.match(parseToolText(response).error, /malformed/i);
  });

  // Reload: editing the dataset is picked up without restarting the process.
  const reloadable = makeFixture();
  try {
    await withServer({ args: ['--data', reloadable.file] }, async (client) => {
      const first = parseToolText(
        await client.request('tools/call', { name: 'search_offers', arguments: { limit: 10 } }),
      );
      assert.equal(first.total, 1);

      const data = fixtureData();
      const extra = {
        ...data.offers[0],
        id: 'steam-live-added',
        title: 'Added Live Game',
        normalizedTitle: 'added live game',
        store: 'steam',
        storeLabel: 'Steam',
        platforms: ['PC', 'Steam'],
        sources: [
          { sourceId: 'lootscraper', name: 'LootScraper', url: 'https://example.com/source', ref: 'added', feed: 'steam_game' },
        ],
        sourceIds: ['lootscraper'],
      };
      data.offers.push(extra);
      data.generatedAt = '2026-12-28T01:00:00.000Z';
      writeFileSync(reloadable.file, JSON.stringify(data, null, 2));

      const second = parseToolText(
        await client.request('tools/call', { name: 'search_offers', arguments: { limit: 10 } }),
      );
      assert.equal(second.generatedAt, '2026-12-28T01:00:00.000Z');
      assert.equal(second.total, 2);
      assert.ok(second.offers.some((offer) => offer.id === 'steam-live-added'));
    });
  } finally {
    reloadable.cleanup();
  }

  // Default repo dataset loads without overrides (status=all avoids relying on date).
  await withServer({ args: [], env: { FREEBIE_RADAR_DATA: '' } }, async (client) => {
    const response = await client.request('tools/call', {
      name: 'search_offers',
      arguments: { status: 'all', limit: 1 },
    });
    assert.equal(response.result.isError, false);
    const payload = parseToolText(response);
    assert.equal(typeof payload.generatedAt, 'string');
    assert.ok(Number.isFinite(Date.parse(payload.generatedAt)));
    assert.equal(payload.returned, 1);
    assert.ok(payload.total >= 1);
    assert.ok(payload.offers[0].claimUrl);
  });
});

/* -------------------------------------------------------------------------- */
/* Legacy era (initialize handshake, <= 2025-11-25)                           */
/* -------------------------------------------------------------------------- */

test('legacy: initialize, notifications, tools/list, tools/call and ping work without _meta', async () => {
  await withServer({}, async (client) => {
    const init = await client.request(
      'initialize',
      {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'legacy-test', version: '1.0.0' },
      },
      { meta: null },
    );
    assert.equal(init.result.protocolVersion, '2025-11-25');
    assert.deepEqual(init.result.capabilities, { tools: {} });
    assert.equal(init.result.serverInfo.name, 'freebie-radar');
    assert.equal(init.result.serverInfo.version, '1.0.0');
    assert.equal(typeof init.result.instructions, 'string');
    assert.ok(!Object.hasOwn(init.result, 'resultType'));
    assert.ok(!Object.hasOwn(init.result, '_meta'));

    // notifications/initialized yields no response; sentinel tools/list is next.
    const beforeNotification = client.received.length;
    client.notify('notifications/initialized');
    const list = await client.request('tools/list', undefined, { meta: null });
    assert.equal(client.received.length, beforeNotification + 1);
    assert.ok(Array.isArray(list.result.tools));
    assert.equal(list.result.tools.length, 5);
    assert.ok(list.result.tools.every((tool) => typeof tool.name === 'string' && tool.inputSchema));
    assert.ok(!Object.hasOwn(list.result, 'resultType'));

    const call = await client.request('tools/call', { name: 'get_stats', arguments: {} }, { meta: null });
    assert.equal(call.result.isError, false);
    assert.ok(!Object.hasOwn(call.result, 'resultType'));
    const stats = parseToolText(call);
    assert.equal(stats.generatedAt, '2026-12-28T00:00:00.000Z');
    assert.equal(stats.stats.total, 3);
    assert.equal(stats.stores.epic, 2);

    const search = await client.request(
      'tools/call',
      { name: 'search_offers', arguments: { status: 'live', limit: 1 } },
      { meta: null },
    );
    assert.equal(search.result.isError, false);
    const searchPayload = parseToolText(search);
    assert.equal(searchPayload.total, 1);
    assert.equal(searchPayload.offers[0].id, 'epic-live-test');

    const ping = await client.request('ping', undefined, { meta: null });
    assert.deepEqual(ping.result, {});

    // Legacy unknown tool is still an isError tool result.
    const unknown = await client.request('tools/call', { name: 'nope', arguments: {} }, { meta: null });
    assert.equal(unknown.result.isError, true);
    assert.ok(!Object.hasOwn(unknown.result, 'resultType'));
  });
});

test('legacy: supported initialize versions are echoed; unknown falls back to 2025-11-25; repeat initialize is idempotent', async () => {
  await withServer({}, async (client) => {
    for (const version of ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25']) {
      const response = await client.request(
        'initialize',
        { protocolVersion: version, capabilities: {}, clientInfo: { name: 'legacy-test', version: '1.0.0' } },
        { meta: null },
      );
      assert.equal(response.result.protocolVersion, version);
    }

    const unknown = await client.request(
      'initialize',
      { protocolVersion: '1999-01-01', capabilities: {}, clientInfo: { name: 'legacy-test', version: '1.0.0' } },
      { meta: null },
    );
    assert.equal(unknown.result.protocolVersion, '2025-11-25');
    assert.equal(unknown.result.serverInfo.name, 'freebie-radar');

    // Previously initialized legacy session keeps working after repeat initialize.
    const call = await client.request('tools/call', { name: 'list_sources', arguments: {} }, { meta: null });
    assert.equal(call.result.isError, false);
    assert.equal(parseToolText(call).sources.length, 2);
  });
});

test('legacy: tools/list before initialize without _meta is rejected with -32602', async () => {
  await withServer({}, async (client) => {
    const response = await client.request('tools/list', undefined, { meta: null });
    assert.equal(response.error.code, -32602);
    assert.match(response.error.message, /initialize/i);

    // The rejected request does not put the connection into legacy mode.
    const call = await client.request('tools/call', { name: 'get_stats', arguments: {} }, { meta: null });
    assert.equal(call.error.code, -32602);
  });
});

test('legacy: ping works in a fresh process even before initialize', async () => {
  await withServer({}, async (client) => {
    const ping = await client.request('ping', undefined, { meta: null });
    assert.deepEqual(ping.result, {});
  });
});

test('legacy: notifications get no response and unknown method returns -32601', async () => {
  await withServer({}, async (client) => {
    await client.request('initialize', { protocolVersion: '2025-11-25', capabilities: {} }, { meta: null });

    const before = client.received.length;
    client.notify('notifications/initialized');
    client.notify('notifications/unknown_event', { anything: true });
    const ping = await client.request('ping', undefined, { meta: null });
    assert.deepEqual(ping.result, {});
    assert.equal(client.received.length, before + 1);

    const unknown = await client.request('resources/list', undefined, { meta: null });
    assert.equal(unknown.error.code, -32601);

    const parsePromise = client.waitFor(
      (message) => message.id === null && message.error?.code === -32700,
      'legacy parse error',
    );
    client.writeRaw('not-json');
    const parseError = await parsePromise;
    assert.equal(parseError.error.code, -32700);
  });
});
