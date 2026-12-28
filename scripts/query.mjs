#!/usr/bin/env node
/**
 * Query the radar from the command line (local file or deployed JSON endpoint).
 *
 * Examples:
 *   node scripts/query.mjs --status live --type game --platform mobile
 *   node scripts/query.mjs --seasonal --mystery --json
 *   node scripts/query.mjs --search "holiday" --sort value --limit 5 --utc
 *   node scripts/query.mjs --url https://bipolar703.github.io/freebie-radar/data/offers.json --status upcoming
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { computeStatus, isSafeUrl, platformGroupOf, platformGroupsOf } from '../public/app/core.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_FILE = path.resolve(__dirname, '../public/data/offers.json');

const HELP = `Freebie Radar CLI query

Options:
  --file <path>        offers.json to read (default: public/data/offers.json)
  --url <https-url>    fetch a deployed offers.json instead (network required)
  --status <s>         live | upcoming | expired | active | all (default: live)
  --type <t>           game | dlc | loot | asset | playtest | other
  --store <s>          epic | steam | gog | amazon | itch | indiegala | fab | mobile | other …
  --platform <p>       pc | mobile | console | vr | other
  --seasonal           only seasonal offers
  --mystery            only mystery drops
  --ending <hours>     only active offers ending within N hours
  --search <text>      match title, store, genre, description
  --sort <s>           ending (default) | value | newest | az
  --limit <n>          maximum rows (default 20, 0 = all)
  --json               print raw JSON array instead of a table
  --utc                accepted for clarity; all timestamps are already UTC
  --help               show this help
`;

let parsed;
try {
  parsed = parseArgs({
    options: {
      file: { type: 'string' },
      url: { type: 'string' },
      status: { type: 'string', default: 'live' },
      type: { type: 'string' },
      store: { type: 'string' },
      platform: { type: 'string' },
      seasonal: { type: 'boolean', default: false },
      mystery: { type: 'boolean', default: false },
      ending: { type: 'string' },
      search: { type: 'string' },
      sort: { type: 'string', default: 'ending' },
      limit: { type: 'string', default: '20' },
      json: { type: 'boolean', default: false },
      utc: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
} catch (error) {
  console.error(`query: ${error.message}\n\n${HELP}`);
  process.exit(2);
}
const args = parsed.values;
if (args.help) {
  console.log(HELP);
  process.exit(0);
}

const now = Date.now();

async function load() {
  let raw;
  if (args.url) {
    if (!isSafeUrl(args.url)) {
      console.error('query: --url must be an https URL (or http://localhost)');
      process.exit(2);
    }
    const response = await fetch(args.url, {
      headers: { accept: 'application/json', 'user-agent': 'FreebieRadar-CLI/1.0' },
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status} from ${args.url}`);
    raw = await response.text();
  } else {
    raw = await readFile(path.resolve(args.file || DEFAULT_FILE), 'utf8');
  }
  const data = JSON.parse(raw);
  if (!data || !Array.isArray(data.offers)) throw new Error('dataset is missing an offers array');
  return data;
}

function matches(offer) {
  const status = computeStatus(offer, now);
  if (['live', 'upcoming', 'expired'].includes(args.status) && status !== args.status) return false;
  if (args.status === 'active' && !['live', 'upcoming'].includes(status)) return false;
  if (args.status !== 'all' && !['live', 'upcoming', 'expired', 'active'].includes(args.status)) {
    throw new Error(`unknown --status ${args.status}`);
  }
  if (args.type && offer.type !== args.type) return false;
  if (args.store && offer.store !== args.store) return false;
  if (args.platform && !(offer.platformGroups || platformGroupsOf(offer.platforms || [])).includes(args.platform)) {
    if (!(offer.platforms || []).some((p) => platformGroupOf(p) === args.platform)) return false;
  }
  if (args.seasonal && !offer.isSeasonal) return false;
  if (args.mystery && !offer.isMystery) return false;
  if (args.ending !== undefined) {
    const hours = Number(args.ending);
    if (!Number.isFinite(hours) || hours <= 0) throw new Error('--ending expects a positive number of hours');
    const ends = offer.endsAt ? Date.parse(offer.endsAt) : NaN;
    if (!Number.isFinite(ends) || ends <= now || ends - now > hours * 3_600_000) return false;
  }
  if (args.search) {
    const needle = args.search.toLowerCase();
    const haystack = [offer.title, offer.storeLabel, offer.description, offer.typeLabel, ...(offer.genres || [])]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    if (!haystack.includes(needle)) return false;
  }
  return true;
}

function sortOffers(offers) {
  const byEnd = (a, b) => (a.endsAt ? Date.parse(a.endsAt) : Number.POSITIVE_INFINITY) - (b.endsAt ? Date.parse(b.endsAt) : Number.POSITIVE_INFINITY);
  switch (args.sort) {
    case 'value':
      return offers.sort((a, b) => (b.worthUsd || 0) - (a.worthUsd || 0) || byEnd(a, b));
    case 'newest':
      return offers.sort((a, b) => (Date.parse(b.discoveredAt || 0) || 0) - (Date.parse(a.discoveredAt || 0) || 0));
    case 'az':
      return offers.sort((a, b) => a.title.localeCompare(b.title));
    case 'ending':
      return offers.sort((a, b) => {
        const aActive = ['live', 'upcoming'].includes(computeStatus(a, now));
        const bActive = ['live', 'upcoming'].includes(computeStatus(b, now));
        if (aActive !== bActive) return aActive ? -1 : 1;
        return byEnd(a, b);
      });
    default:
      throw new Error(`unknown --sort ${args.sort}`);
  }
}

function formatWhen(iso) {
  if (!iso) return '—';
  return iso.replace('T', ' ').replace(/:\d\d(?:\.\d+)?Z$/, ' UTC');
}

function formatCountdown(iso) {
  if (!iso) return 'rolling';
  const diff = Date.parse(iso) - now;
  if (!Number.isFinite(diff) || diff <= 0) return 'ended';
  const d = Math.floor(diff / 86_400_000);
  const h = Math.floor((diff % 86_400_000) / 3_600_000);
  const m = Math.floor((diff % 3_600_000) / 60_000);
  return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m`;
}

try {
  const data = await load();
  const limit = Number(args.limit);
  if (!Number.isInteger(limit) || limit < 0) throw new Error('--limit expects a non-negative integer');
  const matched = sortOffers(data.offers.filter(matches));
  const rows = limit === 0 ? matched : matched.slice(0, limit);

  if (args.json) {
    console.log(JSON.stringify(rows, null, 2));
    process.exit(0);
  }

  const stats = data.stats || {};
  console.log(`Freebie Radar · ${data.season?.label || 'season'} · ${data.season?.rhythmLabel || ''}`);
  console.log(`Data generated ${formatWhen(data.generatedAt)} · ${stats.live ?? '?'} live · ${stats.upcoming ?? '?'} upcoming · ${data.offers.length} total`);
  console.log(`Showing ${rows.length} of ${matched.length} matching offers (now ${new Date(now).toISOString().replace(/\.\d+Z$/, 'Z')})\n`);
  if (rows.length === 0) {
    console.log('No offers matched. Try --status all or clear a filter.');
  }
  for (const offer of rows) {
    const status = computeStatus(offer, now);
    const tags = [offer.type, offer.confidence, ...(offer.isMystery ? ['mystery'] : []), ...(offer.isSeasonal ? ['seasonal'] : [])].join(',');
    console.log(`▸ ${offer.title} — ${offer.storeLabel} [${status}]`);
    console.log(`  id: ${offer.id} · ${tags} · ${offer.platforms.join(', ')}${offer.worth?.label ? ` · worth ${offer.worth.label}` : ''}`);
    console.log(`  ends: ${formatWhen(offer.endsAt)}${status === 'live' ? ` (${formatCountdown(offer.endsAt)} left)` : ''}${offer.startsAt ? ` · starts: ${formatWhen(offer.startsAt)}` : ''}`);
    console.log(`  claim: ${offer.claimUrl}`);
    console.log(`  sources: ${(offer.sourceIds || []).join(', ')}\n`);
  }
} catch (error) {
  console.error(`query: ${error.message}`);
  process.exit(1);
}
