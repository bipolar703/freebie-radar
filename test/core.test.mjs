import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DAY_MS,
  FLASH_WINDOW_MS,
  HOUR_MS,
  SCHEMA_VERSION,
  coarseDuration,
  computeStats,
  computeStatus,
  detectSeason,
  isMobileOffer,
  isSafeUrl,
  isSeasonalText,
  platformGroupOf,
  platformGroupsOf,
  seasonKindForMonth,
  toIso,
  windowHours,
} from '../public/app/core.js';

const NOW = Date.parse('2026-12-28T00:00:00.000Z');
const H = HOUR_MS;
const iso = (ms) => new Date(ms).toISOString();

test('constants are sane', () => {
  assert.equal(SCHEMA_VERSION, 1);
  assert.equal(HOUR_MS, 3_600_000);
  assert.equal(DAY_MS, 86_400_000);
  assert.equal(FLASH_WINDOW_MS, 72 * HOUR_MS);
});

test('toIso normalizes dates and rejects junk', () => {
  assert.equal(toIso('2026-12-28T00:00:00.000Z'), '2026-12-28T00:00:00.000Z');
  assert.equal(toIso(new Date('2026-12-27T16:00:00Z')), '2026-12-27T16:00:00.000Z');
  assert.equal(toIso(null), null);
  assert.equal(toIso(''), null);
  assert.equal(toIso('not a date'), null);
});

test('isSafeUrl only allows https and local http', () => {
  assert.equal(isSafeUrl('https://store.epicgames.com/en-US/p/foo'), true);
  assert.equal(isSafeUrl('http://localhost:4173/'), true);
  assert.equal(isSafeUrl('http://127.0.0.1:4173/x'), true);
  assert.equal(isSafeUrl('http://example.com/x'), false);
  assert.equal(isSafeUrl('javascript:alert(1)'), false);
  assert.equal(isSafeUrl('data:text/html,hi'), false);
  assert.equal(isSafeUrl(''), false);
  assert.equal(isSafeUrl(null), false);
});

test('computeStatus handles windows, boundaries and null dates', () => {
  const start = NOW - 2 * H;
  const end = NOW + 2 * H;
  const offer = { status: 'live', startsAt: iso(start), endsAt: iso(end) };

  assert.equal(computeStatus(offer, NOW - 3 * H), 'upcoming');
  assert.equal(computeStatus(offer, start), 'live');
  assert.equal(computeStatus(offer, NOW), 'live');
  assert.equal(computeStatus(offer, end - 1), 'live');
  assert.equal(computeStatus(offer, end), 'expired');
  assert.equal(computeStatus(offer, end + 1), 'expired');

  // Date objects are accepted for `now`.
  assert.equal(computeStatus(offer, new Date(NOW)), 'live');
  // Missing startsAt with a future endsAt is already live.
  assert.equal(computeStatus({ startsAt: null, endsAt: iso(end) }, NOW), 'live');
  // Missing endsAt with a future startsAt is upcoming.
  assert.equal(computeStatus({ startsAt: iso(NOW + H), endsAt: null }, NOW), 'upcoming');
  // Started in past with no end is live.
  assert.equal(computeStatus({ startsAt: iso(NOW - H), endsAt: null }, NOW), 'live');
  // Both dates null: trust stored status, defaulting to live.
  assert.equal(computeStatus({ status: 'live', startsAt: null, endsAt: null }, NOW), 'live');
  assert.equal(computeStatus({ status: 'upcoming', startsAt: null, endsAt: null }, NOW), 'live');
  assert.equal(computeStatus({ status: 'expired', startsAt: null, endsAt: null }, NOW), 'expired');
  assert.equal(computeStatus({}, NOW), 'live');
  assert.equal(computeStatus(null, NOW), 'live');
  // Unparseable dates are treated like missing dates.
  assert.equal(computeStatus({ status: 'expired', startsAt: 'nope', endsAt: null }, NOW), 'expired');
});

test('windowHours computes positive durations and rejects invalid windows', () => {
  assert.equal(windowHours(iso(NOW), iso(NOW + 24 * H)), 24);
  assert.equal(windowHours(iso(NOW), iso(NOW + 1.5 * H)), 1.5);
  assert.equal(windowHours(iso(NOW), iso(NOW + 1000)), 0);
  assert.equal(windowHours(iso(NOW), iso(NOW)), null);
  assert.equal(windowHours(iso(NOW + H), iso(NOW)), null);
  assert.equal(windowHours(null, iso(NOW)), null);
  assert.equal(windowHours(iso(NOW), null), null);
  assert.equal(windowHours('bad', iso(NOW)), null);
});

test('platform groups classify pc, mobile, console, vr and other', () => {
  assert.equal(platformGroupOf('PC'), 'pc');
  assert.equal(platformGroupOf('Windows'), 'pc');
  assert.equal(platformGroupOf('Epic Games Store'), 'pc');
  assert.equal(platformGroupOf('Steam'), 'pc');
  assert.equal(platformGroupOf('Browser'), 'pc');
  assert.equal(platformGroupOf('Android'), 'mobile');
  assert.equal(platformGroupOf('iOS'), 'mobile');
  assert.equal(platformGroupOf('iPhone'), 'mobile');
  assert.equal(platformGroupOf('PlayStation 5'), 'console');
  assert.equal(platformGroupOf('Xbox Series X'), 'console');
  assert.equal(platformGroupOf('Nintendo Switch'), 'console');
  assert.equal(platformGroupOf('Oculus Quest'), 'vr');
  assert.equal(platformGroupOf('HTC Vive'), 'vr');
  assert.equal(platformGroupOf('PC VR'), 'vr'); // tested after mobile/console, matches \bvr\b
  assert.equal(platformGroupOf(''), 'other');
  assert.equal(platformGroupOf(null), 'other');
  assert.equal(platformGroupOf('Stadia'), 'other');

  assert.deepEqual(platformGroupsOf(['PC', 'Epic Games Store']), ['pc']);
  assert.deepEqual(platformGroupsOf(['PC', 'Android', 'PlayStation 5']), ['pc', 'mobile', 'console']);
  assert.deepEqual(platformGroupsOf([]), []);
  assert.deepEqual(platformGroupsOf(['PC', 'PC']), ['pc']);

  assert.equal(isMobileOffer(['Android', 'PC']), true);
  assert.equal(isMobileOffer(['PC']), false);
  assert.equal(isMobileOffer([]), false);
});

test('isSeasonalText detects seasonal vocabulary', () => {
  assert.equal(isSeasonalText('Holiday Sale 2026'), true);
  assert.equal(isSeasonalText('Christmas Freebie'), true);
  assert.equal(isSeasonalText('Xmas Drop'), true);
  assert.equal(isSeasonalText('Winter Update'), true);
  assert.equal(isSeasonalText('Mystery Game 13'), true);
  assert.equal(isSeasonalText('Advent Calendar'), true);
  assert.equal(isSeasonalText('Festive Pack'), true);
  assert.equal(isSeasonalText('New Year Bundle'), true);
  assert.equal(isSeasonalText('Noël Special'), true);
  assert.equal(isSeasonalText('Black Friday Deal'), true);
  assert.equal(isSeasonalText('Summer of Freebies'), true);
  assert.equal(isSeasonalText('Spring Refresh'), true);
  assert.equal(isSeasonalText('Autumn Drops'), true);
  assert.equal(isSeasonalText('Cozy Puzzle'), true);
  assert.equal(isSeasonalText('Monument Valley 3'), false);
  assert.equal(isSeasonalText('Ordinary Game', '', null), false);
  assert.equal(isSeasonalText(), false);
  // Any argument can carry the seasonal hint.
  assert.equal(isSeasonalText('Plain title', 'holiday bonus inside'), true);
});

test('seasonKindForMonth maps calendar months', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(seasonKindForMonth), [
    'winter',
    'spring',
    'spring',
    'spring',
    'spring',
    'summer',
    'summer',
    'summer',
    'autumn',
    'autumn',
    'winter',
    'winter',
  ]);
});

function offer(over = {}) {
  return {
    id: over.id || 'epic-test',
    title: 'Test Game',
    store: 'epic',
    storeLabel: 'Epic Games Store',
    isMystery: false,
    isSeasonal: false,
    worthUsd: null,
    status: 'live',
    startsAt: null,
    endsAt: null,
    dropWindowHours: null,
    ...over,
  };
}

test('detectSeason derives winter season, mystery cadence and next drop', () => {
  const offers = [
    offer({
      id: 'epic-live-mystery',
      title: 'Mystery Game 12',
      startsAt: iso(NOW - 8 * H),
      endsAt: iso(NOW + 16 * H),
      isMystery: true,
      isSeasonal: true,
      dropWindowHours: 24,
      status: 'live',
    }),
    offer({
      id: 'epic-upcoming-mystery',
      title: 'Mystery Game 13',
      startsAt: iso(NOW + 16 * H),
      endsAt: iso(NOW + 40 * H),
      isMystery: true,
      isSeasonal: true,
      dropWindowHours: 24,
      status: 'upcoming',
    }),
    offer({
      id: 'steam-holiday',
      title: 'Holiday Express',
      store: 'steam',
      startsAt: iso(NOW - 2 * DAY_MS),
      endsAt: iso(NOW + 5 * DAY_MS),
      isSeasonal: true,
      status: 'live',
    }),
    offer({
      id: 'gog-upcoming-later',
      title: 'Later Drop',
      store: 'gog',
      startsAt: iso(NOW + 30 * H),
      endsAt: iso(NOW + 60 * H),
      status: 'upcoming',
    }),
    offer({
      id: 'gog-upcoming-earlier',
      title: 'Earlier Drop',
      store: 'gog',
      startsAt: iso(NOW + 2 * H),
      endsAt: iso(NOW + 20 * H),
      status: 'upcoming',
    }),
    offer({
      id: 'expired-mystery',
      title: 'Expired Mystery Game',
      startsAt: iso(NOW - 48 * H),
      endsAt: iso(NOW - 24 * H),
      isMystery: true,
      isSeasonal: true,
      dropWindowHours: 24,
      status: 'expired',
    }),
  ];

  const season = detectSeason(offers, NOW);
  assert.equal(season.id, 'winter-2026');
  assert.equal(season.kind, 'winter');
  assert.equal(season.label, 'Holiday Drop Season 2026');
  assert.equal(season.shortLabel, 'Holiday drops');
  assert.equal(season.isHolidaySeason, true);
  assert.equal(season.generatedFor, '2026-12-28');
  assert.equal(season.seasonalCount, 3); // 2 mystery + holiday; expired excluded
  assert.equal(season.liveSeasonalCount, 2); // live mystery + holiday
  assert.equal(season.mysteryCount, 2); // live + upcoming; expired excluded
  assert.equal(season.liveMysteryCount, 1);
  assert.equal(season.upcomingMysteryCount, 1);
  assert.equal(season.cadenceHours, 24);
  assert.equal(season.rhythmLabel, '24-hour mystery drops');
  assert.equal(season.nextDrop.id, 'gog-upcoming-earlier');
  assert.equal(season.nextDrop.title, 'Earlier Drop');
  assert.equal(season.nextDrop.startsAt, iso(NOW + 2 * H));
  assert.equal(season.nextDrop.endsAt, iso(NOW + 20 * H));
  assert.equal(season.nextDrop.isMystery, false);
  assert.equal(season.nextDrop.store, 'gog');
});

test('detectSeason uses median mystery window for cadence', () => {
  const windows = [12, 24, 24, 24, 48, 72];
  const offers = windows.map((hours, index) =>
    offer({
      id: `m-${index}`,
      title: `Mystery Game ${index}`,
      startsAt: iso(NOW - H),
      endsAt: iso(NOW + hours * H),
      isMystery: true,
      dropWindowHours: hours,
    }),
  );
  const season = detectSeason(offers, NOW);
  assert.equal(season.cadenceHours, 24);
  assert.equal(season.rhythmLabel, '24-hour mystery drops');
});

test('detectSeason fallbacks when there are no offers or only seasonal offers', () => {
  const empty = detectSeason([], NOW);
  assert.equal(empty.id, 'winter-2026');
  assert.equal(empty.nextDrop, null);
  assert.equal(empty.cadenceHours, null);
  assert.equal(empty.rhythmLabel, 'Rolling store freebies');
  assert.equal(empty.seasonalCount, 0);
  assert.equal(empty.mysteryCount, 0);

  const seasonalOnly = detectSeason(
    [offer({ id: 'holiday', title: 'Holiday Sale Game', isSeasonal: true, startsAt: iso(NOW - H), endsAt: iso(NOW + H) })],
    NOW,
  );
  assert.equal(seasonalOnly.cadenceHours, null);
  assert.equal(seasonalOnly.rhythmLabel, 'Holiday drops are live');
  assert.equal(seasonalOnly.liveSeasonalCount, 1);
});

test('detectSeason picks the calendar season for other months', () => {
  const spring = detectSeason([], Date.parse('2026-04-10T12:00:00.000Z'));
  assert.equal(spring.id, 'spring-2026');
  assert.equal(spring.label, 'Spring Refresh 2026');
  assert.equal(spring.isHolidaySeason, false);
  const summer = detectSeason([], Date.parse('2026-07-01T00:00:00.000Z'));
  assert.equal(summer.id, 'summer-2026');
  assert.equal(summer.label, 'Summer of Freebies 2026');
  const autumn = detectSeason([], Date.parse('2026-10-01T00:00:00.000Z'));
  assert.equal(autumn.id, 'autumn-2026');
  assert.equal(autumn.label, 'Autumn Drops 2026');
});

test('detectSeason ignores upcoming items without startsAt and expired for next drop', () => {
  const offers = [
    offer({ id: 'no-start', startsAt: null, endsAt: iso(NOW + 5 * H), status: 'live' }),
    offer({ id: 'expired', startsAt: iso(NOW - 5 * H), endsAt: iso(NOW - H), status: 'expired' }),
  ];
  const season = detectSeason(offers, NOW);
  assert.equal(season.nextDrop, null);
  assert.equal(season.seasonalCount, 0);
});

test('computeStats aggregates live/upcoming/expired, endings, mystery, worth and stores', () => {
  const offers = [
    offer({
      id: 'a',
      store: 'epic',
      startsAt: iso(NOW - 5 * H),
      endsAt: iso(NOW + 10 * H),
      isMystery: true,
      worthUsd: 14.99,
      status: 'live',
    }),
    offer({
      id: 'b',
      store: 'steam',
      startsAt: iso(NOW - 5 * H),
      endsAt: iso(NOW + 24 * H), // exactly 24h -> endingSoon
      worthUsd: 9.99,
      status: 'live',
    }),
    offer({
      id: 'c',
      store: 'steam',
      startsAt: iso(NOW - 5 * H),
      endsAt: iso(NOW + 25 * H), // outside endingSoon
      worthUsd: 5.5,
      status: 'live',
    }),
    offer({
      id: 'd',
      store: 'epic',
      startsAt: iso(NOW - H),
      endsAt: null, // rolling live, no end
      worthUsd: null,
      status: 'live',
    }),
    offer({
      id: 'e',
      store: 'gog',
      startsAt: iso(NOW + 10 * H),
      endsAt: iso(NOW + 30 * H),
      worthUsd: 99, // upcoming worth not counted
      status: 'upcoming',
    }),
    offer({
      id: 'f',
      store: 'gog',
      startsAt: iso(NOW - 30 * H),
      endsAt: iso(NOW - 5 * H),
      isMystery: true,
      worthUsd: 50,
      status: 'expired',
    }),
    offer({
      id: 'g',
      title: 'No store field',
      store: undefined,
      startsAt: null,
      endsAt: null,
      worthUsd: 1.01,
      status: 'live',
    }),
  ];

  const stats = computeStats(offers, NOW);
  assert.equal(stats.total, 7);
  assert.equal(stats.live, 5);
  assert.equal(stats.upcoming, 1);
  assert.equal(stats.expired, 1);
  assert.equal(stats.endingSoon, 2); // a (10h), b (24h)
  assert.equal(stats.mysteryLive, 1); // expired mystery not counted
  assert.equal(stats.liveWorthUsd, 31.49); // 14.99 + 9.99 + 5.5 + 1.01
  assert.deepEqual(stats.stores, { epic: 2, steam: 2, gog: 2, other: 1 });
  assert.equal(Object.values(stats.stores).reduce((a, b) => a + b, 0), stats.total);
});

test('computeStats handles an empty list and Date now', () => {
  assert.deepEqual(computeStats([], NOW), {
    total: 0,
    live: 0,
    upcoming: 0,
    expired: 0,
    endingSoon: 0,
    mysteryLive: 0,
    liveWorthUsd: 0,
    stores: {},
  });
  const stats = computeStats([offer({ startsAt: iso(NOW - H), endsAt: iso(NOW + 2 * H) })], new Date(NOW));
  assert.equal(stats.live, 1);
});

test('coarseDuration rounds durations into readable buckets', () => {
  assert.equal(coarseDuration(30_000), 'under a minute');
  assert.equal(coarseDuration(-30_000), 'under a minute');
  assert.equal(coarseDuration(5 * 60_000), '5m');
  assert.equal(coarseDuration(HOUR_MS + 30 * 60_000), '1h 30m');
  assert.equal(coarseDuration(DAY_MS + 3 * HOUR_MS + 20 * 60_000), '1d 3h');
  assert.equal(coarseDuration(NaN), '');
});
