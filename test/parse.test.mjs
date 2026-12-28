import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DAY_MS,
  EPIC_FREE_GAMES_URL,
  HOUR_MS,
  mergeOffers,
  makeOffer,
  parseAtomFeed,
  parseEpicPayload,
  parseGamerPower,
  parseGamerPowerDate,
  parseLootEntry,
  parseUtcMinute,
  epicProductUrl,
} from '../scripts/lib/parse.mjs';
import {
  cleanGamerPowerTitle,
  detectStore,
  normalizeTitle,
  parseWorth,
  slugify,
  stripHtml,
} from '../scripts/lib/stores.mjs';

const NOW = Date.parse('2026-12-28T00:00:00.000Z');
const FETCHED = '2026-12-28T00:00:05.000Z';
const H = HOUR_MS;
const DAY = DAY_MS;
const iso = (ms) => new Date(ms).toISOString();

/* ------------------------------------------------------------------ */
/* stores.mjs helpers                                                  */
/* ------------------------------------------------------------------ */

test('cleanGamerPowerTitle strips store tags and trailing noise', () => {
  assert.equal(cleanGamerPowerTitle('Monument Valley 3 (Epic Games) Giveaway'), 'Monument Valley 3');
  assert.equal(cleanGamerPowerTitle('Foo (Steam) Giveaway'), 'Foo');
  assert.equal(cleanGamerPowerTitle('Bar (GOG.com) Giveaway'), 'Bar');
  assert.equal(cleanGamerPowerTitle('Baz (itch.io) Giveaway'), 'Baz');
  assert.equal(cleanGamerPowerTitle('Mobile Perk (mobile) Giveaway'), 'Mobile Perk');
  assert.equal(cleanGamerPowerTitle('Game (PC) Key'), 'Game');
  assert.equal(cleanGamerPowerTitle('Train Sim World® 7 Metrolink Holiday Train Pack'), 'Train Sim World® 7 Metrolink Holiday Train Pack');
  assert.equal(cleanGamerPowerTitle('Something Key'), 'Something');
  assert.equal(cleanGamerPowerTitle('Something DLC'), 'Something');
  assert.equal(cleanGamerPowerTitle('Foo  : Bar'), 'Foo: Bar');
  assert.equal(cleanGamerPowerTitle(''), 'Untitled offer');
  assert.equal(cleanGamerPowerTitle('   '), 'Untitled offer');
  assert.equal(cleanGamerPowerTitle('Untouched Title'), 'Untouched Title');
});

test('normalizeTitle folds accents, punctuation and ampersands', () => {
  assert.equal(normalizeTitle('Café & Bar: Deluxe Edition!'), 'cafe and bar deluxe edition');
  assert.equal(normalizeTitle('  Multiple   Spaces  '), 'multiple spaces');
  assert.equal(normalizeTitle('Tom & Jerry'), 'tom and jerry');
  assert.equal(normalizeTitle('Déjà Vu — Édition'), 'deja vu edition');
  assert.equal(normalizeTitle(''), '');
  assert.equal(normalizeTitle(null), '');
});

test('parseWorth parses common price formats', () => {
  assert.deepEqual(parseWorth('$14.99'), { amount: 14.99, currency: 'USD', label: '$14.99' });
  assert.deepEqual(parseWorth('€ 5,99'), { amount: 5.99, currency: 'EUR', label: '€5.99' });
  assert.deepEqual(parseWorth('13.99 EUR'), { amount: 13.99, currency: 'EUR', label: '€13.99' });
  assert.deepEqual(parseWorth('£7.50'), { amount: 7.5, currency: 'GBP', label: '£7.50' });
  assert.deepEqual(parseWorth('USD 10'), { amount: 10, currency: 'USD', label: '$10' });
  assert.deepEqual(parseWorth('1,234.56 USD'), { amount: 1234.56, currency: 'USD', label: '$1,234.56' });
  assert.deepEqual(parseWorth('1.234,56 EUR'), { amount: 1234.56, currency: 'EUR', label: '€1,234.56' });
  assert.deepEqual(parseWorth('12,50 EUR'), { amount: 12.5, currency: 'EUR', label: '€12.50' });
  assert.deepEqual(parseWorth('1,234 USD'), { amount: 1234, currency: 'USD', label: '$1,234' });
  const empty = { amount: null, currency: null, label: null };
  assert.deepEqual(parseWorth('N/A'), empty);
  assert.deepEqual(parseWorth('n/a'), empty);
  assert.deepEqual(parseWorth(''), empty);
  assert.deepEqual(parseWorth(null), empty);
  assert.deepEqual(parseWorth('Free'), empty);
  assert.deepEqual(parseWorth('$'), empty);
});

test('detectStore uses title hints first, then platform tokens', () => {
  assert.equal(detectStore('Thing (Epic Games) Giveaway', ['PC']), 'epic');
  assert.equal(detectStore('Thing (Steam) Giveaway', ['Epic Games Store']), 'steam');
  assert.equal(detectStore('Thing (GOG) Giveaway', []), 'gog');
  assert.equal(detectStore('Thing (GOG.com) Giveaway', []), 'gog');
  assert.equal(detectStore('Thing (itch.io) Giveaway', []), 'itch');
  assert.equal(detectStore('Thing (IndieGala) Giveaway', []), 'indiegala');
  assert.equal(detectStore('Thing (Amazon) Giveaway', []), 'amazon');
  assert.equal(detectStore('Thing (Prime Gaming) Giveaway', []), 'amazon');
  assert.equal(detectStore('Thing (STOVE) Giveaway', []), 'stove');
  assert.equal(detectStore('Thing (Humble Bundle) Giveaway', []), 'humble');
  assert.equal(detectStore('Thing (Fab) Giveaway', []), 'fab');

  assert.equal(detectStore('Plain', ['PC', 'Epic Games Store']), 'epic');
  assert.equal(detectStore('Plain', ['PC', 'Steam']), 'steam');
  assert.equal(detectStore('Plain', ['GOG.com']), 'gog');
  assert.equal(detectStore('Plain', ['itch.io']), 'itch');
  assert.equal(detectStore('Plain', ['Prime Gaming']), 'amazon');
  assert.equal(detectStore('Plain', ['Amazon Games']), 'amazon');
  assert.equal(detectStore('Plain', ['IndieGala']), 'indiegala');

  assert.equal(detectStore('Plain', ['Android']), 'mobile');
  assert.equal(detectStore('Plain', ['iOS']), 'mobile');
  assert.equal(detectStore('Plain', ['iPhone', 'iPad']), 'mobile');
  assert.equal(detectStore('Plain', ['PC']), 'other');
  assert.equal(detectStore('Plain', ['PlayStation 5']), 'other');
  assert.equal(detectStore('Plain', []), 'other');
  assert.equal(detectStore('', []), 'other');
});

test('stripHtml removes markup, keeps structure and decodes entities', () => {
  assert.equal(
    stripHtml('<p>Hello <b>World</b></p><ul><li>One</li><li>Two<br/>Three</li></ul><script>x</script>'),
    'Hello World\n• One\n• Two\nThree',
  );
  assert.equal(stripHtml('<style>.x{}</style><p>A &amp; B &#039;q&#039; &#x27;x&#x27; &nbsp; end</p>'), "A & B 'q' 'x' end");
  assert.equal(stripHtml('<div>First</div><div>Second</div>'), 'First\nSecond');
  assert.equal(stripHtml('  <span>  spaced   out </span>  '), 'spaced out');
  assert.equal(stripHtml(''), '');
  assert.equal(stripHtml(null), '');
  assert.equal(stripHtml('Already plain'), 'Already plain');
  assert.equal(stripHtml('Line one<br>Line two'), 'Line one\nLine two');
});

test('slugify generates stable ids', () => {
  assert.equal(slugify('Monument Valley 3'), 'monument-valley-3');
  assert.equal(slugify('A & B'), 'a-and-b');
  assert.equal(slugify('Café Deluxe!'), 'cafe-deluxe');
  assert.equal(slugify('!!!'), 'offer');
  assert.equal(slugify(''), 'offer');
  assert.equal(slugify('word '.repeat(30), 20), 'word-word-word-word');
});

/* ------------------------------------------------------------------ */
/* parseAtomFeed / date parsing                                        */
/* ------------------------------------------------------------------ */

test('parseAtomFeed extracts feed metadata, entries, links and categories', () => {
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="en">
  <title>Free Epic Games Games (PC)</title>
  <updated>2026-12-27T16:05:06.253Z</updated>
  <entry>
    <id>https://feed.eikowagenknecht.com/lootscraper/11138</id>
    <title>Epic Games (Game, PC) - Monument Valley 3</title>
    <updated>2026-12-27T16:05:06.253Z</updated>
    <content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml"><img src="https://cdn.example/mv3.png" /><p>Body &amp; text</p></div></content>
    <link rel="self" href="https://feed.example/self"/>
    <link rel="alternate" href="https://store.epicgames.com/en-US/p/monument-valley-3-e8f642"/>
    <category term="source:EPIC" label="Epic Games"/>
    <category term="platform:PC" label="PC"/>
    <published>2026-12-27T16:05:06.253Z</published>
  </entry>
</feed>`;
  const feed = parseAtomFeed(xml);
  assert.equal(feed.title, 'Free Epic Games Games (PC)');
  assert.equal(feed.updatedAt, '2026-12-27T16:05:06.253Z');
  assert.equal(feed.entries.length, 1);
  const entry = feed.entries[0];
  assert.equal(entry.id, 'https://feed.eikowagenknecht.com/lootscraper/11138');
  assert.equal(entry.title, 'Epic Games (Game, PC) - Monument Valley 3');
  assert.equal(entry.link, 'https://store.epicgames.com/en-US/p/monument-valley-3-e8f642');
  assert.equal(entry.updatedAt, '2026-12-27T16:05:06.253Z');
  assert.equal(entry.publishedAt, '2026-12-27T16:05:06.253Z');
  assert.ok(entry.contentHtml.includes('<img src="https://cdn.example/mv3.png" />'));
  assert.ok(entry.contentHtml.includes('Body &amp; text'));
  assert.deepEqual(entry.categories[0], { term: 'source:EPIC', label: 'Epic Games' });
  assert.equal(entry.categories.length, 2);
});

test('parseAtomFeed tolerates an empty feed and rejects non-feeds', () => {
  const empty = parseAtomFeed('<feed xmlns="http://www.w3.org/2005/Atom"><title>Empty</title><updated>2026-12-27T00:00:00Z</updated></feed>');
  assert.equal(empty.entries.length, 0);
  assert.equal(empty.updatedAt, '2026-12-27T00:00:00.000Z');
  assert.throws(() => parseAtomFeed('<rss><channel></channel></rss>'), /Not an Atom feed/);
  assert.throws(() => parseAtomFeed(''), /Not an Atom feed/);
});

test('parseUtcMinute parses LootScraper UTC timestamps', () => {
  assert.equal(parseUtcMinute('2026-12-27 16:00'), '2026-12-27T16:00:00.000Z');
  assert.equal(parseUtcMinute('2026-12-27 16:00:30'), '2026-12-27T16:00:30.000Z');
  assert.equal(parseUtcMinute('2026-12-27T16:00'), '2026-12-27T16:00:00.000Z');
  assert.equal(parseUtcMinute('not a date'), null);
  assert.equal(parseUtcMinute(''), null);
  assert.equal(parseUtcMinute(null), null);
});

test('parseGamerPowerDate parses UTC timestamps and treats N/A as null', () => {
  assert.equal(parseGamerPowerDate('2026-12-28 23:59:00'), '2026-12-28T23:59:00.000Z');
  assert.equal(parseGamerPowerDate('2026-12-28T23:59:00.000Z'), '2026-12-28T23:59:00.000Z');
  assert.equal(parseGamerPowerDate('2026-12-28T23:59:00+02:00'), '2026-12-28T21:59:00.000Z');
  assert.equal(parseGamerPowerDate('N/A'), null);
  assert.equal(parseGamerPowerDate('n/a'), null);
  assert.equal(parseGamerPowerDate(''), null);
  assert.equal(parseGamerPowerDate(null), null);
  assert.equal(parseGamerPowerDate('garbage'), null);
});

/* ------------------------------------------------------------------ */
/* Source A — Epic official payload                                    */
/* ------------------------------------------------------------------ */

function epicElement(over = {}) {
  return {
    title: 'Test Game',
    id: 'test-id',
    namespace: 'ns',
    description: '',
    productSlug: 'test-game',
    urlSlug: 'test-game',
    keyImages: [],
    price: { totalPrice: { discountPrice: 0, originalPrice: 0, currencyCode: 'USD' } },
    promotions: { promotionalOffers: [], upcomingPromotionalOffers: [] },
    ...over,
  };
}

function activePromo(startIso, endIso) {
  return { promotionalOffers: [{ promotionalOffers: [{ startDate: startIso, endDate: endIso }] }] };
}

function upcomingPromo(startIso, endIso) {
  return { promotionalOffers: [], upcomingPromotionalOffers: [{ promotionalOffers: [{ startDate: startIso, endDate: endIso }] }] };
}

function epicPayloadFixture() {
  return {
    data: {
      Catalog: {
        searchStore: {
          elements: [
            epicElement({
              title: 'Monument Valley 3',
              id: 'c44e9c5a41fd409baca8acb28887ecd8',
              description: '<p>Puzzle <b>adventure</b> &amp; more</p>',
              productSlug: 'monument-valley-3-e8f642',
              urlSlug: 'monument-valley-3',
              keyImages: [
                { type: 'OfferImageTall', url: 'https://cdn1.epicgames.com/tall/mv3.png' },
                { type: 'DieselStoreFrontWide', url: 'https://cdn1.epicgames.com/diesel/mv3.png' },
                { type: 'OfferImageWide', url: 'https://cdn1.epicgames.com/wide/mv3.png' },
              ],
              price: { totalPrice: { discountPrice: 0, originalPrice: 1499, currencyCode: 'USD' } },
              promotions: activePromo('2026-12-27T16:00:00.000Z', '2026-12-28T16:00:00.000Z'),
            }),
            epicElement({
              title: 'Mystery Game 13 - Holiday Sale 2026',
              id: 'a531d855e14041518358f2d1f743adde',
              description: 'Mystery Game 13 - Holiday Sale 2026',
              productSlug: '[]',
              urlSlug: 'holidaysale-mysterygame13-2026',
              keyImages: [{ type: 'OfferImageWide', url: 'https://cdn1.epicgames.com/wide/mystery.png' }],
              price: { totalPrice: { originalPrice: 0, currencyCode: 'USD' } },
              promotions: upcomingPromo('2026-12-28T16:00:00.000Z', '2026-12-29T16:00:00.000Z'),
            }),
            epicElement({
              title: 'FSM Label Game',
              id: 'fsm-1',
              description: '',
              productSlug: 'fsm-label-game',
              urlSlug: 'fsm-label-game',
              keyImages: [{ type: 'OfferImageWide', url: 'javascript:alert(1)' }],
              promotions: activePromo(iso(NOW - 2 * H), iso(NOW + 10 * H)),
            }),
            epicElement({
              title: '<b>Clean</b> Title &amp; More',
              id: 'clean-1',
              description: '<p>Some description</p>',
              productSlug: 'not a slug []',
              urlSlug: null,
              promotions: activePromo(iso(NOW - H), iso(NOW + 5 * H)),
            }),
            epicElement({
              title: 'Ended Recently',
              id: 'ended-1',
              productSlug: 'ended-recently',
              urlSlug: 'ended-recently',
              promotions: activePromo('2026-12-26T12:00:00.000Z', '2026-12-27T12:00:00.000Z'),
            }),
            epicElement({
              title: 'No Promotion Game',
              id: 'no-promo-1',
              productSlug: 'no-promo',
              urlSlug: 'no-promo',
              price: { totalPrice: { originalPrice: 1999, currencyCode: 'USD' } },
            }),
            epicElement({
              title: 'Two Windows Game',
              id: 'two-windows',
              productSlug: 'two-windows',
              urlSlug: 'two-windows',
              promotions: {
                promotionalOffers: [
                  { promotionalOffers: [{ startDate: iso(NOW - H), endDate: iso(NOW + 6 * H) }] },
                ],
                upcomingPromotionalOffers: [
                  { promotionalOffers: [{ startDate: iso(NOW + 24 * H), endDate: iso(NOW + 48 * H) }] },
                ],
              },
            }),
            epicElement({
              title: 'Earliest Upcoming Game',
              id: 'earliest-upcoming',
              productSlug: 'earliest-upcoming',
              urlSlug: 'earliest-upcoming',
              promotions: {
                promotionalOffers: [],
                upcomingPromotionalOffers: [
                  { promotionalOffers: [{ startDate: iso(NOW + 24 * H), endDate: iso(NOW + 48 * H) }] },
                  { promotionalOffers: [{ startDate: iso(NOW + 12 * H), endDate: iso(NOW + 36 * H) }] },
                ],
              },
            }),
            epicElement({
              title: 'Bad Product Slug',
              id: 'bad-slug',
              productSlug: '../evil',
              urlSlug: 'safe-slug',
              promotions: activePromo(iso(NOW - H), iso(NOW + 5 * H)),
            }),
            null,
            { id: 'no-title', promotions: activePromo(iso(NOW - H), iso(NOW + 5 * H)) },
          ],
        },
      },
    },
  };
}

test('parseEpicPayload extracts live + upcoming offers with real-world quirks', () => {
  const offers = parseEpicPayload(epicPayloadFixture(), { now: NOW, fetchedAt: FETCHED });
  const byTitle = new Map(offers.map((offer) => [offer.title, offer]));

  // Skipped: expired window, no promotions, null element, element without title, and ended windows.
  assert.equal(offers.length, 8);
  assert.ok(!byTitle.has('Ended Recently'));
  assert.ok(!byTitle.has('No Promotion Game'));

  const active = byTitle.get('Monument Valley 3');
  assert.ok(active);
  assert.equal(active.store, 'epic');
  assert.equal(active.type, 'game');
  assert.deepEqual(active.platforms, ['PC']);
  assert.equal(active.status, 'live');
  assert.equal(active.startsAt, '2026-12-27T16:00:00.000Z');
  assert.equal(active.endsAt, '2026-12-28T16:00:00.000Z');
  assert.equal(active.claimUrl, 'https://store.epicgames.com/en-US/p/monument-valley-3-e8f642');
  assert.equal(active.claimVia, 'direct');
  assert.equal(active.detailsUrl, 'https://store.epicgames.com/en-US/p/monument-valley-3-e8f642');
  assert.equal(active.imageUrl, 'https://cdn1.epicgames.com/wide/mv3.png');
  assert.equal(active.description, 'Puzzle adventure & more');
  assert.deepEqual(active.worth, { amount: 14.99, currency: 'USD', label: '$14.99' });
  assert.equal(active.worthUsd, 14.99);
  assert.equal(active.confidence, 'official');
  assert.equal(active.isMystery, false);
  assert.equal(active.isSeasonal, false);
  assert.equal(active.discoveredAt, FETCHED);
  assert.equal(active.updatedAt, FETCHED);
  assert.equal(active.dropWindowHours, 24);
  assert.equal(active.isFlash, true);
  assert.equal(active.sourceRef, 'c44e9c5a41fd409baca8acb28887ecd8:2026-12-27T16:00:00.000Z');
  assert.deepEqual(active.sourceIds, ['epic-official']);
  assert.equal(active.sources[0].sourceId, 'epic-official');
  assert.equal(active.sources[0].url, active.detailsUrl);
  assert.equal(active.sources[0].ref, active.sourceRef);

  const mystery = byTitle.get('Mystery Game 13 - Holiday Sale 2026');
  assert.ok(mystery);
  assert.equal(mystery.status, 'upcoming');
  assert.equal(mystery.startsAt, '2026-12-28T16:00:00.000Z');
  assert.equal(mystery.endsAt, '2026-12-29T16:00:00.000Z');
  assert.equal(mystery.claimUrl, EPIC_FREE_GAMES_URL);
  assert.equal(mystery.claimVia, 'official-page');
  assert.equal(mystery.detailsUrl, 'https://store.epicgames.com/en-US/p/holidaysale-mysterygame13-2026');
  assert.equal(mystery.isMystery, true);
  assert.equal(mystery.isSeasonal, true);
  assert.equal(mystery.description, null); // description identical to title is omitted
  assert.deepEqual(mystery.worth, { amount: null, currency: null, label: null });
  assert.equal(mystery.worthUsd, null);
  assert.equal(mystery.dropWindowHours, 24);
  assert.equal(mystery.isFlash, true);
  assert.equal(mystery.imageUrl, 'https://cdn1.epicgames.com/wide/mystery.png');

  const fsm = byTitle.get('Label Game');
  assert.ok(fsm, 'FSM prefix stripped from title');
  assert.equal(fsm.claimUrl, 'https://store.epicgames.com/en-US/p/fsm-label-game');
  assert.equal(fsm.imageUrl, null); // unsafe key image URL rejected
  assert.equal(fsm.worth.amount, null);

  const clean = byTitle.get('Clean Title & More');
  assert.ok(clean);
  assert.equal(clean.claimUrl, EPIC_FREE_GAMES_URL);
  assert.equal(clean.claimVia, 'official-page');
  assert.equal(clean.detailsUrl, EPIC_FREE_GAMES_URL);
  assert.equal(clean.description, 'Some description');

  const twoWindows = byTitle.get('Two Windows Game');
  assert.ok(twoWindows);
  assert.equal(twoWindows.status, 'live');
  assert.equal(twoWindows.startsAt, iso(NOW - H));
  assert.equal(twoWindows.endsAt, iso(NOW + 6 * H));

  const earliest = byTitle.get('Earliest Upcoming Game');
  assert.ok(earliest);
  assert.equal(earliest.status, 'upcoming');
  assert.equal(earliest.startsAt, iso(NOW + 12 * H));
  assert.equal(earliest.endsAt, iso(NOW + 36 * H));

  const badSlug = byTitle.get('Bad Product Slug');
  assert.ok(badSlug);
  assert.equal(badSlug.productSlug, undefined);
  assert.equal(badSlug.claimUrl, EPIC_FREE_GAMES_URL);
  assert.equal(badSlug.detailsUrl, 'https://store.epicgames.com/en-US/p/safe-slug');
});

test('parseEpicPayload rejects payloads without catalog elements', () => {
  assert.throws(() => parseEpicPayload({}, { now: NOW }), /Unexpected Epic payload/);
  assert.throws(() => parseEpicPayload({ data: { Catalog: { searchStore: {} } } }, { now: NOW }), /Unexpected Epic payload/);
  assert.throws(() => parseEpicPayload(null, { now: NOW }), /Unexpected Epic payload/);
});

test('parseEpicPayload handles zero prices, mystery slug and missing images', () => {
  const payload = {
    data: {
      Catalog: {
        searchStore: {
          elements: [
            epicElement({
              title: 'Zero Price Game',
              productSlug: 'zero-price-game',
              urlSlug: 'zero-price-game',
              price: { totalPrice: { originalPrice: 0, currencyCode: 'USD' } },
              promotions: activePromo(iso(NOW - H), iso(NOW + 5 * H)),
            }),
            epicElement({
              title: 'Plain Title With Mystery Slug',
              productSlug: 'plain-title',
              urlSlug: 'holidaysale-mysterygame12-2026',
              price: { totalPrice: { originalPrice: 1999, currencyCode: 'EUR' } },
              promotions: activePromo(iso(NOW - H), iso(NOW + 5 * H)),
            }),
          ],
        },
      },
    },
  };
  const offers = parseEpicPayload(payload, { now: NOW, fetchedAt: FETCHED });
  assert.equal(offers.length, 2);
  assert.deepEqual(offers[0].worth, { amount: null, currency: null, label: null });
  assert.equal(offers[0].worthUsd, null);
  assert.equal(offers[0].imageUrl, null);
  assert.equal(offers[1].isMystery, true); // mystery slug from Epic also flags the drop
  assert.equal(offers[1].worthUsd, 19.99);
  assert.equal(offers[1].worth.currency, 'EUR');
});

test('epicProductUrl validates slugs', () => {
  assert.equal(epicProductUrl('monument-valley-3-e8f642'), 'https://store.epicgames.com/en-US/p/monument-valley-3-e8f642');
  assert.equal(epicProductUrl('foo/bar'), 'https://store.epicgames.com/en-US/p/foo/bar');
  assert.equal(epicProductUrl('[]'), null);
  assert.equal(epicProductUrl('has space'), null);
  assert.equal(epicProductUrl('../evil'), null);
  assert.equal(epicProductUrl(''), null);
  assert.equal(epicProductUrl(null), null);
  assert.equal(epicProductUrl(123), null);
});

/* ------------------------------------------------------------------ */
/* Source B — LootScraper entries                                      */
/* ------------------------------------------------------------------ */

function lootContent({ from, to, price, description, genres, rating, img } = {}) {
  const parts = [];
  if (img) parts.push(`<img src="${img}" />`);
  const items = [];
  if (from) items.push(`<li><b>Offer valid from:</b> ${from}</li>`);
  if (to) items.push(`<li><b>Offer valid to:</b> ${to}</li>`);
  if (rating) items.push(`<li><b>Ratings:</b> ${rating}</li>`);
  if (price) items.push(`<li><b>Recommended price (Steam):</b> ${price}</li>`);
  if (description) items.push(`<li><b>Description:</b> ${description}</li>`);
  if (genres) items.push(`<li><b>Genres:</b> ${genres}</li>`);
  parts.push(`<ul>${items.join('')}</ul>`);
  return `<div xmlns="http://www.w3.org/1999/xhtml">${parts.join('')}</div>`;
}

function lootEntryXml(contentHtml) {
  return `<div xmlns="http://www.w3.org/1999/xhtml">${contentHtml}</div>`;
}

function makeLootEntry(over = {}) {
  return {
    id: 'https://feed.eikowagenknecht.com/lootscraper/11138',
    title: 'Epic Games (Game, PC) - Monument Valley 3',
    updatedAt: '2026-12-27T16:05:06.253Z',
    publishedAt: '2026-12-27T16:05:06.253Z',
    link: 'https://store.epicgames.com/en-US/p/monument-valley-3-e8f642',
    categories: [
      { term: 'source:EPIC', label: 'Epic Games' },
      { term: 'platform:PC', label: 'PC' },
      { term: 'type:GAME', label: 'Game' },
      { term: 'Genre: Action', label: 'Action' },
    ],
    contentHtml: lootContent({
      from: '2026-12-27 16:00',
      to: '2026-12-28 16:00',
      rating: '<a href="https://www.igdb.com/games/monument-valley-iii">IGDB User 67% (6 sources)</a>',
      price: '13.99 EUR',
      description: 'Begin a voyage.\nSecond line here.',
      genres: 'Adventure, Casual',
      img: 'https://cdn1.epicgames.com/spt-assets/mv3.png',
    }),
    ...over,
  };
}

test('parseLootEntry parses a full Epic LootScraper entry', () => {
  const entry = makeLootEntry();
  const offer = parseLootEntry(entry, { feedName: 'epic_game', feedUrl: 'https://feed.example/epic_game.xml', fetchedAt: FETCHED, now: NOW });
  assert.ok(offer);
  assert.equal(offer.title, 'Monument Valley 3');
  assert.equal(offer.store, 'epic');
  assert.equal(offer.storeLabel, 'Epic Games Store');
  assert.equal(offer.type, 'game');
  assert.equal(offer.typeLabel, 'Game');
  assert.deepEqual(offer.platforms, ['PC']);
  assert.deepEqual(offer.platformGroups, ['pc']);
  assert.equal(offer.isMobile, false);
  assert.equal(offer.status, 'live');
  assert.equal(offer.startsAt, '2026-12-27T16:00:00.000Z');
  assert.equal(offer.endsAt, '2026-12-28T16:00:00.000Z');
  assert.equal(offer.dropWindowHours, 24);
  assert.equal(offer.isFlash, true);
  assert.equal(offer.claimUrl, 'https://store.epicgames.com/en-US/p/monument-valley-3-e8f642');
  assert.equal(offer.claimVia, 'direct');
  assert.equal(offer.detailsUrl, offer.claimUrl);
  assert.equal(offer.imageUrl, 'https://cdn1.epicgames.com/spt-assets/mv3.png');
  assert.equal(offer.description, 'Begin a voyage. Second line here.');
  assert.equal(offer.instructions, null);
  assert.deepEqual(offer.worth, { amount: 13.99, currency: 'EUR', label: '€13.99' });
  assert.deepEqual(offer.genres, ['Action', 'Adventure', 'Casual']);
  assert.equal(offer.rating, 'IGDB User 67% (6 sources)');
  assert.equal(offer.isMystery, false);
  assert.equal(offer.confidence, 'curated');
  assert.equal(offer.sourceRef, `lootscraper:${entry.id}`);
  assert.deepEqual(offer.sourceIds, ['lootscraper']);
  assert.deepEqual(offer.sources, [
    {
      sourceId: 'lootscraper',
      name: 'LootScraper',
      url: 'https://github.com/eikowagenknecht/lootscraper',
      ref: entry.id,
      feed: 'epic_game',
    },
  ]);
  assert.equal(offer.discoveredAt, '2026-12-27T16:05:06.253Z');
  assert.equal(offer.updatedAt, '2026-12-27T16:05:06.253Z');
});

test('parseLootEntry works end-to-end with parseAtomFeed output', () => {
  const content = lootContent({
    from: '2026-12-27 16:00',
    to: '2026-12-28 16:00',
    rating: 'IGDB User 67% (6 sources)',
    price: '13.99 EUR',
    description: 'Begin a voyage.',
    genres: 'Adventure, Casual',
    img: 'https://cdn1.epicgames.com/spt-assets/mv3.png',
  });
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Free Epic Games Games (PC)</title>
  <updated>2026-12-27T16:05:06.253Z</updated>
  <entry>
    <id>https://feed.eikowagenknecht.com/lootscraper/11138</id>
    <title>Epic Games (Game, PC) - Monument Valley 3</title>
    <updated>2026-12-27T16:05:06.253Z</updated>
    <content type="xhtml">${content}</content>
    <link href="https://store.epicgames.com/en-US/p/monument-valley-3-e8f642"/>
    <category term="source:EPIC" label="Epic Games"/>
    <category term="platform:PC" label="PC"/>
    <category term="type:GAME" label="Game"/>
    <category term="Genre: Action" label="Action"/>
    <published>2026-12-27T16:05:06.253Z</published>
  </entry>
</feed>`;
  const feed = parseAtomFeed(xml);
  const offer = parseLootEntry(feed.entries[0], { feedName: 'epic_game', feedUrl: 'https://feed.example/epic_game.xml', fetchedAt: FETCHED, now: NOW });
  assert.ok(offer);
  assert.equal(offer.title, 'Monument Valley 3');
  assert.equal(offer.type, 'game');
  assert.equal(offer.status, 'live');
  assert.equal(offer.worth.amount, 13.99);
  assert.equal(offer.rating, 'IGDB User 67% (6 sources)');
  assert.equal(offer.description, 'Begin a voyage.');
  assert.deepEqual(offer.genres, ['Action', 'Adventure', 'Casual']);
  assert.equal(offer.imageUrl, 'https://cdn1.epicgames.com/spt-assets/mv3.png');
});

test('parseLootEntry reads labelled platform from category label (Android)', () => {
  const entry = makeLootEntry({
    id: 'https://feed.eikowagenknecht.com/lootscraper/11131',
    title: 'Epic Games (Game, Android) - Calico',
    link: 'https://store.epicgames.com/en-US/p/calico-android-83faf9',
    categories: [
      { term: 'source:EPIC', label: 'Epic Games' },
      { term: 'platform:ANDROID', label: 'Android' },
      { term: 'type:GAME', label: 'Game' },
      { term: 'Genre: Casual', label: 'Casual' },
    ],
    contentHtml: lootContent({
      from: '2026-12-24 16:05',
      to: '2026-12-31 16:00',
      price: '9.99 EUR',
      description: 'A low stress community sim.',
      genres: 'Casual, Indie, RPG, Simulation',
      img: 'https://cdn1.epicgames.com/calico.jpg',
    }),
  });
  const offer = parseLootEntry(entry, { feedName: 'epic_game_android', fetchedAt: FETCHED, now: NOW });
  assert.ok(offer);
  assert.equal(offer.title, 'Calico');
  assert.equal(offer.store, 'epic');
  assert.deepEqual(offer.platforms, ['Android']);
  assert.deepEqual(offer.platformGroups, ['mobile']);
  assert.equal(offer.isMobile, true);
  assert.equal(offer.status, 'live');
  assert.equal(offer.endsAt, '2026-12-31T16:00:00.000Z');
  assert.equal(offer.claimVia, 'direct');
});

test('parseLootEntry parses Steams loot entries and Fab assets without end dates', () => {
  const steam = parseLootEntry(
    makeLootEntry({
      id: 'https://feed.eikowagenknecht.com/lootscraper/11109',
      title: 'Steam (Loot, PC) - The Holiday Express',
      link: 'https://store.steampowered.com/app/222621',
      categories: [
        { term: 'source:STEAM', label: 'Steam' },
        { term: 'platform:PC', label: 'PC' },
        { term: 'type:LOOT', label: 'Loot' },
        { term: 'Genre: Simulation', label: 'Simulation' },
      ],
      contentHtml: lootContent({
        from: '2026-12-17 19:02',
        to: '2027-01-04 18:00',
        price: '9.99 EUR',
        description: 'All Aboard the Holiday Express!',
        genres: 'Simulation',
        img: 'https://shared.fastly.steamstatic.com/holiday.jpg',
      }),
    }),
    { feedName: 'steam_loot', fetchedAt: FETCHED, now: NOW },
  );
  assert.ok(steam);
  assert.equal(steam.store, 'steam');
  assert.equal(steam.type, 'loot');
  assert.equal(steam.typeLabel, 'Loot');
  assert.equal(steam.isSeasonal, true); // "Holiday" in title
  assert.equal(steam.startsAt, '2026-12-17T19:02:00.000Z');
  assert.equal(steam.endsAt, '2027-01-04T18:00:00.000Z');
  assert.equal(steam.worth.amount, 9.99);
  assert.equal(steam.status, 'live');

  const fab = parseLootEntry(
    makeLootEntry({
      id: 'https://feed.eikowagenknecht.com/lootscraper/11101',
      title: 'Fab (Asset, PC) - Frostscape',
      updatedAt: '2026-12-15T15:15:10.946Z',
      publishedAt: '2026-12-15T15:15:10.946Z',
      link: 'https://www.fab.com/listings/frostscape',
      categories: [
        { term: 'source:FAB', label: 'Fab' },
        { term: 'platform:PC', label: 'PC' },
        { term: 'type:ASSET', label: 'Asset' },
      ],
      contentHtml: lootContent({ from: '2026-12-15 15:15', img: 'https://media.fab.com/frostscape.jpg' }),
    }),
    { feedName: 'fab_asset', fetchedAt: FETCHED, now: NOW },
  );
  assert.ok(fab);
  assert.equal(fab.store, 'fab');
  assert.equal(fab.type, 'asset');
  assert.equal(fab.startsAt, '2026-12-15T15:15:00.000Z');
  assert.equal(fab.endsAt, null);
  assert.equal(fab.status, 'live');
  assert.deepEqual(fab.worth, { amount: null, currency: null, label: null });
  assert.equal(fab.description, null);
  assert.deepEqual(fab.genres, []);
  assert.equal(fab.rating, null);
  assert.equal(fab.imageUrl, 'https://media.fab.com/frostscape.jpg');
});

test('parseLootEntry infers store, type and platform defaults', () => {
  const base = makeLootEntry({
    title: 'Plain Game Title',
    link: 'https://example.com/game',
    categories: [],
    contentHtml: '',
  });
  const gog = parseLootEntry(base, { feedName: 'gog_game', fetchedAt: FETCHED, now: NOW });
  assert.ok(gog);
  assert.equal(gog.title, 'Plain Game Title');
  assert.equal(gog.store, 'gog');
  assert.equal(gog.type, 'game');
  assert.deepEqual(gog.platforms, ['PC']);
  assert.equal(gog.startsAt, null);
  assert.equal(gog.endsAt, null);
  assert.equal(gog.status, 'live');
  assert.equal(gog.description, null);

  const amazon = parseLootEntry(base, { feedName: 'amazon_game', fetchedAt: FETCHED, now: NOW });
  assert.equal(amazon.store, 'amazon');
  const humble = parseLootEntry(base, { feedName: 'humble_game', fetchedAt: FETCHED, now: NOW });
  assert.equal(humble.store, 'humble');
  const steamDefault = parseLootEntry(base, { feedName: 'steam_game', fetchedAt: FETCHED, now: NOW });
  assert.equal(steamDefault.store, 'steam');

  // Category source overrides the feed-name inference; unknown source -> other.
  const overridden = parseLootEntry(
    makeLootEntry({ categories: [{ term: 'source:EPIC' }] }),
    { feedName: 'steam_game', fetchedAt: FETCHED, now: NOW },
  );
  assert.equal(overridden.store, 'epic');
  const unknown = parseLootEntry(
    makeLootEntry({ categories: [{ term: 'source:MYSTERY' }] }),
    { feedName: 'gog_game', fetchedAt: FETCHED, now: NOW },
  );
  assert.equal(unknown.store, 'other');

  // Type hint from the title when no type category exists; unknown type falls back to game.
  const titleLoot = parseLootEntry(
    makeLootEntry({ title: 'Steam (Loot, PC) - Pack', categories: [{ term: 'source:STEAM' }] }),
    { feedName: 'steam_loot', fetchedAt: FETCHED, now: NOW },
  );
  assert.equal(titleLoot.title, 'Pack');
  assert.equal(titleLoot.type, 'loot');
  const titleAsset = parseLootEntry(
    makeLootEntry({ title: 'Fab (Asset, PC) - Pack', categories: [{ term: 'source:FAB' }] }),
    { feedName: 'fab_asset', fetchedAt: FETCHED, now: NOW },
  );
  assert.equal(titleAsset.type, 'asset');
  const weirdType = parseLootEntry(
    makeLootEntry({ categories: [{ term: 'source:STEAM' }, { term: 'type:WEIRD' }] }),
    { feedName: 'steam_game', fetchedAt: FETCHED, now: NOW },
  );
  assert.equal(weirdType.type, 'game');

  // Platform category without label uses the value.
  const noLabelPlatform = parseLootEntry(
    makeLootEntry({ categories: [{ term: 'source:STEAM' }, { term: 'platform:PC' }] }),
    { feedName: 'steam_game', fetchedAt: FETCHED, now: NOW },
  );
  assert.deepEqual(noLabelPlatform.platforms, ['PC']);

  // Malformed category terms are ignored.
  const junkCategories = parseLootEntry(
    makeLootEntry({ categories: [{ term: 'nocolon' }, { term: ':emptyprefix' }, { term: 'source:EPIC' }] }),
    { feedName: 'gog_game', fetchedAt: FETCHED, now: NOW },
  );
  assert.equal(junkCategories.store, 'epic');
});

test('parseLootEntry rejects invalid entries and drops expired offers', () => {
  assert.equal(parseLootEntry(null, { now: NOW }), null);
  assert.equal(parseLootEntry({ title: 'Missing link' }, { now: NOW }), null);
  assert.equal(parseLootEntry(makeLootEntry({ link: 'javascript:alert(1)' }), { now: NOW }), null);
  assert.equal(parseLootEntry(makeLootEntry({ link: 'http://example.com/insecure' }), { now: NOW }), null);
  assert.equal(parseLootEntry(makeLootEntry({ title: '   ' }), { now: NOW }), null);
  assert.equal(parseLootEntry(makeLootEntry({ title: '<b></b>' }), { now: NOW }), null);

  const oldExpired = parseLootEntry(
    makeLootEntry({ contentHtml: lootContent({ from: '2026-12-01 00:00', to: '2026-12-13 23:59' }) }),
    { now: NOW, fetchedAt: FETCHED },
  );
  assert.equal(oldExpired, null, 'offers expired beyond the 14-day retention cutoff are dropped');

  const recentExpired = parseLootEntry(
    makeLootEntry({
      contentHtml: lootContent({
        from: '2026-12-19 00:00',
        to: '2026-12-20 00:00',
        description: 'Ended a week ago.',
        genres: 'Puzzle',
      }),
    }),
    { now: NOW, fetchedAt: FETCHED },
  );
  assert.ok(recentExpired);
  assert.equal(recentExpired.status, 'expired');
  assert.equal(recentExpired.endsAt, '2026-12-20T00:00:00.000Z');
});

/* ------------------------------------------------------------------ */
/* Source C — GamerPower                                               */
/* ------------------------------------------------------------------ */

function gpItem(over = {}) {
  return {
    id: 1,
    title: 'Test Game (Steam) Giveaway',
    worth: '$4.99',
    thumbnail: 'https://www.gamerpower.com/thumb.jpg',
    image: 'https://www.gamerpower.com/image.jpg',
    description: 'A nice game.',
    instructions: 'Click claim.',
    open_giveaway_url: 'https://www.gamerpower.com/open/test',
    published_date: '2026-12-27 10:00:00',
    type: 'Game',
    platforms: 'PC, Steam',
    end_date: '2027-01-05 10:00:00',
    status: 'Active',
    gamerpower_url: 'https://www.gamerpower.com/test',
    ...over,
  };
}

test('parseGamerPower builds a normalized offer with cleaned text and dates', () => {
  const offers = parseGamerPower([gpItem()], { now: NOW, fetchedAt: FETCHED });
  assert.equal(offers.length, 1);
  const offer = offers[0];
  assert.equal(offer.title, 'Test Game');
  assert.equal(offer.store, 'steam');
  assert.equal(offer.type, 'game');
  assert.equal(offer.status, 'live');
  assert.deepEqual(offer.platforms, ['PC', 'Steam']);
  assert.deepEqual(offer.platformGroups, ['pc']);
  assert.equal(offer.startsAt, null);
  assert.equal(offer.endsAt, '2027-01-05T10:00:00.000Z');
  assert.equal(offer.discoveredAt, '2026-12-27T10:00:00.000Z');
  assert.equal(offer.updatedAt, FETCHED);
  assert.equal(offer.claimUrl, 'https://www.gamerpower.com/open/test');
  assert.equal(offer.claimVia, 'aggregator');
  assert.equal(offer.detailsUrl, 'https://www.gamerpower.com/test');
  assert.equal(offer.imageUrl, 'https://www.gamerpower.com/image.jpg');
  assert.equal(offer.description, 'A nice game.');
  assert.equal(offer.instructions, 'Click claim.');
  assert.deepEqual(offer.worth, { amount: 4.99, currency: 'USD', label: '$4.99' });
  assert.equal(offer.worthUsd, 4.99);
  assert.equal(offer.isMystery, false);
  assert.equal(offer.isSeasonal, false);
  assert.equal(offer.confidence, 'aggregator');
  assert.equal(offer.sourceRef, 'gamerpower:1');
  assert.deepEqual(offer.sourceIds, ['gamerpower']);
  assert.deepEqual(offer.sources, [
    { sourceId: 'gamerpower', name: 'GamerPower', url: 'https://www.gamerpower.com/test', ref: '1', feed: null },
  ]);
});

test('parseGamerPower maps types (game, dlc, playtest) and drops Other', () => {
  const items = [
    gpItem({ id: 1, title: 'Cool Expansion (Steam) Giveaway', type: 'DLC' }),
    gpItem({ id: 2, title: 'My Game Playtest (Steam) Giveaway', type: 'DLC' }),
    gpItem({ id: 3, title: 'Beta Test (Steam) Giveaway', type: 'DLC' }),
    gpItem({ id: 4, title: 'Alpha Test (Steam) Giveaway', type: 'Early Access' }),
    gpItem({ id: 5, title: 'Paid App Listing', type: 'Other' }),
    gpItem({ id: 6, title: 'Plain Game (Steam) Giveaway', type: 'Game' }),
  ];
  const offers = parseGamerPower(items, { now: NOW, fetchedAt: FETCHED });
  const byId = new Map(offers.map((offer) => [offer.sourceRef, offer]));
  assert.equal(offers.length, 5);
  assert.equal(byId.get('gamerpower:1').type, 'dlc');
  assert.equal(byId.get('gamerpower:1').title, 'Cool Expansion');
  assert.equal(byId.get('gamerpower:2').type, 'playtest');
  assert.equal(byId.get('gamerpower:3').type, 'playtest');
  assert.equal(byId.get('gamerpower:4').type, 'playtest');
  assert.equal(byId.get('gamerpower:6').type, 'game');
  assert.equal(byId.has('gamerpower:5'), false);
});

test('parseGamerPower filters noise, inactive, ended and stale entries', () => {
  const items = [
    gpItem({ id: 1, status: 'Expired' }),
    gpItem({ id: 2, status: 'active' }), // case-insensitive active is accepted
    gpItem({ id: 3, status: undefined }),
    gpItem({ id: 4, title: 'GamerPower Anniversary Giveaway' }),
    gpItem({ id: 5, title: 'Giveaway Alerts Chrome Extension' }),
    gpItem({ id: 6, title: '' }),
    null,
    'garbage',
    gpItem({ id: 7, end_date: '2026-12-27 23:59:59' }),
    gpItem({ id: 8, end_date: '2026-12-28 00:00:00' }), // ends exactly now
    gpItem({ id: 9, end_date: 'N/A', published_date: '2026-12-20 10:00:00' }), // recent rolling drop kept
    gpItem({ id: 10, end_date: 'N/A', published_date: '2026-08-01 00:00:00' }), // stale rolling drop dropped
    gpItem({ id: 11, end_date: 'N/A', published_date: null }), // unknown publish date kept
  ];
  const offers = parseGamerPower(items, { now: NOW, fetchedAt: FETCHED });
  const ids = offers.map((offer) => offer.sourceRef).sort();
  assert.deepEqual(ids, ['gamerpower:11', 'gamerpower:2', 'gamerpower:3', 'gamerpower:9']);
  const rolling = offers.find((offer) => offer.sourceRef === 'gamerpower:9');
  assert.equal(rolling.endsAt, null);
  assert.equal(rolling.status, 'live');
  assert.equal(rolling.title, 'Test Game');
});

test('parseGamerPower rejects unsafe/missing URLs and accepts open_giveaway fallback', () => {
  const items = [
    gpItem({ id: 1, open_giveaway_url: 'javascript:alert(1)' }),
    gpItem({ id: 2, open_giveaway_url: '', open_giveaway: '' }),
    gpItem({ id: 3, open_giveaway_url: undefined, open_giveaway: 'https://www.gamerpower.com/open/fallback', gamerpower_url: undefined }),
    gpItem({ id: 4, open_giveaway_url: 'http://example.com/insecure' }),
  ];
  const offers = parseGamerPower(items, { now: NOW, fetchedAt: FETCHED });
  assert.equal(offers.length, 1);
  assert.equal(offers[0].claimUrl, 'https://www.gamerpower.com/open/fallback');
  assert.equal(offers[0].detailsUrl, null);
  assert.equal(offers[0].sources[0].url, 'https://www.gamerpower.com/open/fallback');
});

test('parseGamerPower handles worth, images, stripping, stores and title hints', () => {
  const items = [
    gpItem({ id: 1, worth: 'N/A', image: '', thumbnail: 'https://www.gamerpower.com/thumb-only.jpg' }),
    gpItem({ id: 2, worth: '€ 5,99', image: undefined, thumbnail: '' }),
    gpItem({
      id: 3,
      title: 'Monument Valley 3 (Epic Games) Giveaway',
      platforms: 'PC, Epic Games Store',
      description: '<p>Hello &amp; <b>welcome</b></p>',
      instructions: '',
    }),
    gpItem({ id: 4, title: 'Mystery Perk', platforms: 'Android, iOS' }),
    gpItem({ id: 5, title: 'Prime Loot (Prime Gaming) Giveaway', platforms: 'PC' }),
    gpItem({ id: 6, title: 'GOG Classic (GOG) Giveaway', platforms: 'PC' }),
    gpItem({ id: 7, title: 'No Store Clue', platforms: 'PC' }),
    gpItem({ id: 8, title: 'Humble Choice (Humble Bundle) Giveaway', platforms: 'PC' }),
    gpItem({ id: 9, title: 'Fab Thing (Fab) Giveaway', platforms: 'PC' }),
    gpItem({ id: 10, title: 'Itch Thing (itch.io) Giveaway', platforms: 'PC' }),
    gpItem({ id: 11, title: 'Indie Thing (IndieGala) Giveaway', platforms: 'PC' }),
  ];
  const offers = parseGamerPower(items, { now: NOW, fetchedAt: FETCHED });
  const byRef = new Map(offers.map((offer) => [offer.sourceRef, offer]));

  const noWorth = byRef.get('gamerpower:1');
  assert.deepEqual(noWorth.worth, { amount: null, currency: null, label: null });
  assert.equal(noWorth.imageUrl, 'https://www.gamerpower.com/thumb-only.jpg');

  const eur = byRef.get('gamerpower:2');
  assert.equal(eur.worth.amount, 5.99);
  assert.equal(eur.worth.currency, 'EUR');
  assert.equal(eur.imageUrl, null);

  const epic = byRef.get('gamerpower:3');
  assert.equal(epic.title, 'Monument Valley 3');
  assert.equal(epic.store, 'epic');
  assert.equal(epic.description, 'Hello & welcome');
  assert.equal(epic.instructions, null);
  assert.equal(epic.isSeasonal, false);

  const mobile = byRef.get('gamerpower:4');
  assert.equal(mobile.store, 'mobile');
  assert.equal(mobile.isMobile, true);
  assert.deepEqual(mobile.platformGroups, ['mobile']);
  assert.equal(mobile.typeLabel, 'Game');

  assert.equal(byRef.get('gamerpower:5').store, 'amazon');
  assert.equal(byRef.get('gamerpower:5').title, 'Prime Loot');
  assert.equal(byRef.get('gamerpower:6').store, 'gog');
  assert.equal(byRef.get('gamerpower:6').title, 'GOG Classic');
  assert.equal(byRef.get('gamerpower:7').store, 'other');
  assert.equal(byRef.get('gamerpower:8').store, 'humble');
  assert.equal(byRef.get('gamerpower:9').store, 'fab');
  assert.equal(byRef.get('gamerpower:10').store, 'itch');
  assert.equal(byRef.get('gamerpower:11').store, 'indiegala');
});

test('parseGamerPower rejects non-array payloads', () => {
  assert.throws(() => parseGamerPower(null, { now: NOW }), /expected an array/);
  assert.throws(() => parseGamerPower({ offers: [] }, { now: NOW }), /expected an array/);
  assert.throws(() => parseGamerPower('nope', { now: NOW }), /expected an array/);
});

test('parseGamerPower detects seasonal and mystery text only from fields it has', () => {
  const [seasonal] = parseGamerPower(
    [gpItem({ id: 1, title: 'Winter Wonderland (Steam) Giveaway', description: 'Cozy holiday game.' })],
    { now: NOW, fetchedAt: FETCHED },
  );
  assert.equal(seasonal.isSeasonal, true);
  assert.equal(seasonal.isMystery, false); // GamerPower rows are never marked mystery
});

/* ------------------------------------------------------------------ */
/* Merge + dedupe                                                      */
/* ------------------------------------------------------------------ */

const SOURCE_BY_CONFIDENCE = {
  official: { sourceId: 'epic-official', name: 'Epic Games Store' },
  curated: { sourceId: 'lootscraper', name: 'LootScraper' },
  aggregator: { sourceId: 'gamerpower', name: 'GamerPower' },
};

function mkOffer(over = {}) {
  const confidence = over.confidence || 'official';
  const source = SOURCE_BY_CONFIDENCE[confidence];
  const { sources, ...rest } = over;
  return makeOffer({
    id: undefined,
    title: 'Test Game',
    store: 'epic',
    type: 'game',
    platforms: ['PC'],
    startsAt: iso(NOW - 2 * H),
    endsAt: iso(NOW + 10 * H),
    discoveredAt: '2026-12-27T10:00:00.000Z',
    updatedAt: '2026-12-27T12:00:00.000Z',
    claimUrl: 'https://example.com/claim',
    description: 'Short description.',
    worth: { amount: null, currency: null, label: null },
    isMystery: false,
    isSeasonal: false,
    confidence,
    sources: sources || [{ ...source, url: 'https://example.com/source', ref: `${confidence}-ref`, feed: null }],
    now: NOW,
    ...rest,
  });
}

test('mergeOffers merges official + curated + aggregator on normalized title + store', () => {
  const official = mkOffer({
    title: 'Monument Valley 3',
    type: 'game',
    platforms: ['PC'],
    startsAt: iso(NOW - 8 * H),
    endsAt: iso(NOW + 16 * H),
    description: 'Official desc',
    worth: { amount: null, currency: null, label: null },
    discoveredAt: '2026-12-27T11:00:00.000Z',
  });
  const curated = mkOffer({
    title: 'Monument Valley 3',
    confidence: 'curated',
    type: 'loot',
    platforms: ['PC', 'Epic Games Store'],
    startsAt: iso(NOW - 7 * H),
    endsAt: iso(NOW + 12 * H),
    description: 'Curated description that is definitely the longest of all three sources.',
    worth: { amount: 13.99, currency: 'EUR', label: '€13.99' },
    worthUsd: null,
    isSeasonal: true,
    discoveredAt: '2026-12-27T09:00:00.000Z',
    sources: [{ sourceId: 'lootscraper', name: 'LootScraper', url: 'https://github.com/eikowagenknecht/lootscraper', ref: 'loot-1', feed: 'epic_game' }],
  });
  const aggregator = mkOffer({
    title: 'Monument Valley 3',
    confidence: 'aggregator',
    type: 'dlc',
    platforms: ['PC', 'Android'],
    startsAt: iso(NOW - 9 * H),
    endsAt: iso(NOW + 20 * H),
    description: 'Aggregator desc',
    worth: { amount: 14.99, currency: 'USD', label: '$14.99' },
    worthUsd: 14.99,
    isMystery: true,
    discoveredAt: '2026-12-27T08:00:00.000Z',
    sources: [{ sourceId: 'gamerpower', name: 'GamerPower', url: 'https://www.gamerpower.com/x', ref: 'gp-1', feed: null }],
  });

  // Deliberately put the aggregator ahead of official/curated: confidence rank must win.
  const merged = mergeOffers([[aggregator], [official, curated]], { now: NOW });
  assert.equal(merged.length, 1);
  const offer = merged[0];

  assert.equal(offer.id, 'epic-monument-valley-3');
  assert.equal(offer.title, 'Monument Valley 3');
  assert.equal(offer.store, 'epic');
  assert.equal(offer.storeLabel, 'Epic Games Store');
  assert.equal(offer.confidence, 'official');
  assert.equal('confidenceRank' in offer, false);
  assert.equal(offer.status, 'live');
  assert.equal(offer.type, 'game');
  assert.equal(offer.typeLabel, 'Game');
  assert.deepEqual(offer.platforms, ['PC', 'Epic Games Store', 'Android']);
  assert.deepEqual(offer.platformGroups, ['pc', 'mobile']);
  assert.equal(offer.isMobile, true);
  assert.deepEqual(offer.sources.map((source) => source.sourceId), ['epic-official', 'lootscraper', 'gamerpower']);
  assert.deepEqual(offer.sourceIds, ['epic-official', 'lootscraper', 'gamerpower']);
  assert.equal(offer.sources.length, 3);
  // Official wins its own fields.
  assert.equal(offer.claimUrl, 'https://example.com/claim');
  assert.equal(offer.startsAt, iso(NOW - 8 * H));
  assert.equal(offer.endsAt, iso(NOW + 16 * H));
  // Fallback worth from curated, worthUsd from aggregator.
  assert.equal(offer.worth.amount, 13.99);
  assert.equal(offer.worth.currency, 'EUR');
  assert.equal(offer.worth.label, '€13.99');
  assert.equal(offer.worthUsd, 14.99);
  // Longest description, OR flags, earliest discovery.
  assert.equal(offer.description, curated.description);
  assert.equal(offer.isMystery, true);
  assert.equal(offer.isSeasonal, true);
  assert.equal(offer.discoveredAt, '2026-12-27T08:00:00.000Z');
  assert.equal(offer.dropWindowHours, 24);
  assert.equal(offer.isFlash, true);
});

test('mergeOffers keeps primary worth, fills missing dates from lower ranks', () => {
  const official = mkOffer({
    title: 'Worth Game',
    worth: { amount: 19.99, currency: 'USD', label: '$19.99' },
    worthUsd: 19.99,
    startsAt: null,
    endsAt: iso(NOW + 10 * H),
  });
  const aggregator = mkOffer({
    title: 'Worth Game',
    confidence: 'aggregator',
    worth: { amount: 14.99, currency: 'USD', label: '$14.99' },
    worthUsd: 14.99,
    startsAt: iso(NOW - 2 * H),
    endsAt: null,
  });
  const [offer] = mergeOffers([[official, aggregator]], { now: NOW });
  assert.equal(offer.worth.amount, 19.99);
  assert.equal(offer.worthUsd, 19.99);
  assert.equal(offer.startsAt, iso(NOW - 2 * H));
  assert.equal(offer.endsAt, iso(NOW + 10 * H));
  assert.equal(offer.dropWindowHours, 12);
  assert.equal(offer.isFlash, true);
});

test('mergeOffers reconciles types and requires matching store to dedupe', () => {
  const lootCurated = mkOffer({ title: 'Reconcile Pack', store: 'steam', confidence: 'curated', type: 'loot' });
  const dlcAggregator = mkOffer({ title: 'Reconcile Pack', store: 'steam', confidence: 'aggregator', type: 'dlc' });
  const [reconciled] = mergeOffers([[lootCurated, dlcAggregator]], { now: NOW });
  assert.equal(reconciled.type, 'dlc');
  assert.equal(reconciled.typeLabel, 'DLC');
  assert.deepEqual(reconciled.sourceIds, ['lootscraper', 'gamerpower']);

  const otherOfficial = mkOffer({ title: 'Other Pack', type: 'other' });
  const gameCurated = mkOffer({ title: 'Other Pack', confidence: 'curated', type: 'game' });
  const [otherMerged] = mergeOffers([[otherOfficial, gameCurated]], { now: NOW });
  assert.equal(otherMerged.type, 'game');

  // Same title but different stores must stay separate.
  const epic = mkOffer({ title: 'Memoria', store: 'epic', claimUrl: 'https://store.epicgames.com/en-US/p/memoria' });
  const gog = mkOffer({ title: 'Memoria', store: 'gog', claimUrl: 'https://www.gog.com/game/memoria', sources: [{ sourceId: 'gamerpower', name: 'GamerPower', url: 'https://example.com/gp', ref: 'gp-memoria', feed: null }] });
  const separate = mergeOffers([[epic, gog]], { now: NOW });
  assert.equal(separate.length, 2);
  assert.deepEqual(separate.map((offer) => offer.id).sort(), ['epic-memoria', 'gog-memoria']);
});

test('mergeOffers dedupes punctuation differences and keeps the higher-confidence title', () => {
  const official = mkOffer({ title: 'Monument Valley 3', confidence: 'official' });
  const curated = mkOffer({ title: 'Monument Valley 3!', confidence: 'curated', store: 'gog', claimUrl: 'https://www.gog.com/game/mv3' });
  // Different store -> no merge; now same store with punctuation/lowercase differences.
  const sameStoreCurated = mkOffer({ title: 'monument  valley 3!', confidence: 'curated' });
  const merged = mergeOffers([[sameStoreCurated, official, curated]], { now: NOW });
  assert.equal(merged.length, 2);
  const epicOffer = merged.find((offer) => offer.store === 'epic');
  assert.equal(epicOffer.title, 'Monument Valley 3');
  assert.equal(epicOffer.sourceIds.length, 2);

  // Exact duplicate evidence entries are deduped.
  const dupA = mkOffer({ title: 'Dup Game', confidence: 'curated', sources: [{ sourceId: 'lootscraper', name: 'LootScraper', url: 'https://example.com/x', ref: 'same-ref', feed: 'steam_game' }] });
  const dupB = mkOffer({ title: 'Dup Game', confidence: 'curated', sources: [{ sourceId: 'lootscraper', name: 'LootScraper', url: 'https://example.com/x', ref: 'same-ref', feed: 'steam_game' }] });
  const [dup] = mergeOffers([[dupA, dupB]], { now: NOW });
  assert.equal(dup.sources.length, 1);
});

test('mergeOffers enforces the 14-day expiry cutoff and sorts live/upcoming/expired', () => {
  const offers = [
    mkOffer({ title: 'Live Far', store: 'steam', startsAt: iso(NOW - H), endsAt: iso(NOW + 5 * DAY) }),
    mkOffer({ title: 'Live Soon', store: 'steam', startsAt: iso(NOW - H), endsAt: iso(NOW + DAY) }),
    mkOffer({ title: 'Live Open', store: 'steam', startsAt: iso(NOW - H), endsAt: null }),
    mkOffer({ title: 'Upcoming Later', store: 'steam', startsAt: iso(NOW + 2 * DAY), endsAt: iso(NOW + 3 * DAY) }),
    mkOffer({ title: 'Upcoming Sooner', store: 'steam', startsAt: iso(NOW + 6 * H), endsAt: iso(NOW + 30 * H) }),
    mkOffer({ title: 'Expired Recent', store: 'steam', startsAt: iso(NOW - 2 * DAY), endsAt: iso(NOW - DAY) }),
    mkOffer({ title: 'Expired Older Recent', store: 'steam', startsAt: iso(NOW - 5 * DAY), endsAt: iso(NOW - 3 * DAY) }),
    mkOffer({ title: 'Expired Too Old', store: 'steam', startsAt: iso(NOW - 30 * DAY), endsAt: iso(NOW - 20 * DAY) }),
  ];
  const merged = mergeOffers([offers], { now: NOW });
  assert.deepEqual(merged.map((offer) => offer.id), [
    'steam-live-soon',
    'steam-live-far',
    'steam-live-open',
    'steam-upcoming-sooner',
    'steam-upcoming-later',
    'steam-expired-recent',
    'steam-expired-older-recent',
  ]);
  assert.deepEqual(merged.map((offer) => offer.status), [
    'live',
    'live',
    'live',
    'upcoming',
    'upcoming',
    'expired',
    'expired',
  ]);
  assert.ok(!merged.some((offer) => offer.title === 'Expired Too Old'));
});

test('mergeOffers assigns unique id suffixes on slug collisions', () => {
  const sharedPrefix = 'Long Title ' + 'a'.repeat(70);
  const offers = [
    mkOffer({ title: `${sharedPrefix} One`, store: 'steam' }),
    mkOffer({ title: `${sharedPrefix} Two`, store: 'steam' }),
    mkOffer({ title: `${sharedPrefix} Three`, store: 'steam' }),
  ];
  const merged = mergeOffers([offers], { now: NOW });
  assert.equal(merged.length, 3);
  const ids = merged.map((offer) => offer.id);
  assert.equal(new Set(ids).size, 3);
  assert.deepEqual(ids.slice().sort(), ['steam-long-title', 'steam-long-title-2', 'steam-long-title-3']);
  for (const id of ids) assert.match(id, /^steam-long-title(?:-\d+)?$/);
});

test('mergeOffers drops offers without safe claim URLs and handles empty input', () => {
  const unsafe = mkOffer({ title: 'Unsafe', claimUrl: 'javascript:alert(1)' });
  const missing = mkOffer({ title: 'Missing', claimUrl: '' });
  assert.equal(unsafe.claimUrl, null);
  assert.equal(missing.claimUrl, null);
  assert.deepEqual(mergeOffers([[unsafe, missing]], { now: NOW }), []);
  assert.deepEqual(mergeOffers([], { now: NOW }), []);
  assert.deepEqual(mergeOffers([[]], { now: NOW }), []);
});

test('mergeOffers recomputes seasonal flag from text and flags short windows as flash', () => {
  const offer = mkOffer({ title: 'Holiday Bonus', isSeasonal: false, startsAt: iso(NOW - H), endsAt: iso(NOW + 23 * H) });
  const raw = { ...offer, isSeasonal: false };
  const [merged] = mergeOffers([[raw]], { now: NOW });
  assert.equal(merged.isSeasonal, true);
  assert.equal(merged.dropWindowHours, 24);
  assert.equal(merged.isFlash, true);

  const long = mkOffer({ title: 'Long Game', startsAt: iso(NOW - H), endsAt: iso(NOW + 100 * H) });
  const [longMerged] = mergeOffers([[long]], { now: NOW });
  assert.equal(longMerged.isFlash, false);
  assert.equal(longMerged.dropWindowHours, 101);
});
