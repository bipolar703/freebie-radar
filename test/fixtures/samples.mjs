/**
 * Self-contained source fixtures for tests. Everything is derived from a
 * caller-supplied `now` so tests never touch the network or the wall clock.
 */
export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;

export const gpDate = (ms) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
export const lootMinute = (ms) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ');

/** Realistic Epic freeGamesPromotions payload with one live game + one upcoming mystery. */
export function epicPayload(now) {
  const activeStart = new Date(now - 8 * HOUR_MS).toISOString();
  const activeEnd = new Date(now + 16 * HOUR_MS).toISOString();
  const upcomingStart = new Date(now + 16 * HOUR_MS).toISOString();
  const upcomingEnd = new Date(now + 40 * HOUR_MS).toISOString();
  return {
    data: {
      Catalog: {
        searchStore: {
          elements: [
            {
              title: 'Monument Valley 3',
              id: 'c44e9c5a41fd409baca8acb28887ecd8',
              namespace: 'd5241c76f178492ea1540fce45616757',
              description: 'Puzzle adventure',
              productSlug: 'monument-valley-3-e8f642',
              urlSlug: 'monument-valley-3',
              keyImages: [
                { type: 'OfferImageWide', url: 'https://cdn1.epicgames.com/mv3-wide.jpg' },
                { type: 'OfferImageTall', url: 'https://cdn1.epicgames.com/mv3-tall.jpg' },
              ],
              price: { totalPrice: { originalPrice: 0, currencyCode: 'USD' } },
              promotions: {
                promotionalOffers: [
                  { promotionalOffers: [{ startDate: activeStart, endDate: activeEnd, discountSetting: { discountPercentage: 0 } }] },
                ],
                upcomingPromotionalOffers: [],
              },
            },
            {
              title: 'Mystery Game 13 - Holiday Sale 2026',
              id: 'a531d855e14041518358f2d1f743adde',
              namespace: 'd5241c76f178492ea1540fce45616757',
              description: 'Mystery Game 13 - Holiday Sale 2026',
              productSlug: '[]',
              urlSlug: 'holidaysale-mysterygame13-2026',
              keyImages: [{ type: 'OfferImageWide', url: 'https://cdn1.epicgames.com/mystery-wide.jpg' }],
              price: { totalPrice: { originalPrice: 0, currencyCode: 'USD' } },
              promotions: {
                promotionalOffers: [],
                upcomingPromotionalOffers: [
                  { promotionalOffers: [{ startDate: upcomingStart, endDate: upcomingEnd, discountSetting: { discountPercentage: 0 } }] },
                ],
              },
            },
          ],
        },
      },
    },
  };
}

/** GamerPower giveaways: one merges with the Epic game, one is a Steam-only bonus, plus noise. */
export function gamerPowerItems(now) {
  return [
    {
      id: 3918,
      title: 'Monument Valley 3 (Epic Games) Giveaway',
      worth: '$14.99',
      thumbnail: 'https://www.gamerpower.com/offers/1/mv3-thumb.jpg',
      image: 'https://www.gamerpower.com/offers/1/mv3.jpg',
      description: 'Monument Valley 3 is free on the Epic Games Store for 24 hours.',
      instructions: '1. Open the store page.\r\n2. Claim it.',
      open_giveaway_url: 'https://www.gamerpower.com/open/monument-valley-3-epic-games-giveaway',
      published_date: gpDate(now - 13 * HOUR_MS),
      type: 'Game',
      platforms: 'PC, Epic Games Store',
      end_date: gpDate(now + 23 * HOUR_MS),
      status: 'Active',
      gamerpower_url: 'https://www.gamerpower.com/monument-valley-3-epic-games-giveaway',
    },
    {
      id: 5001,
      title: 'Some GP Game (Steam) Giveaway',
      worth: 'N/A',
      thumbnail: 'https://www.gamerpower.com/offers/1/gp-thumb.jpg',
      image: 'https://www.gamerpower.com/offers/1/gp.jpg',
      description: 'A rolling Steam key giveaway.',
      instructions: '',
      open_giveaway_url: 'https://www.gamerpower.com/open/some-gp-game',
      published_date: gpDate(now - 2 * HOUR_MS),
      type: 'Game',
      platforms: 'PC',
      end_date: 'N/A',
      status: 'Active',
      gamerpower_url: 'https://www.gamerpower.com/some-gp-game',
    },
    {
      id: 5002,
      title: 'GamerPower Giveaway Alerts Chrome Extension',
      worth: 'N/A',
      image: 'https://www.gamerpower.com/offers/1/ad.jpg',
      description: 'Ad noise that must never become an offer.',
      open_giveaway_url: 'https://www.gamerpower.com/open/ad',
      published_date: gpDate(now - 30 * 60_000),
      type: 'Other',
      platforms: 'PC',
      end_date: 'N/A',
      status: 'Active',
      gamerpower_url: 'https://www.gamerpower.com/ad',
    },
    {
      id: 5003,
      title: 'Old Game (Steam) Giveaway',
      worth: '$4.99',
      image: 'https://www.gamerpower.com/offers/1/old.jpg',
      description: 'Already expired upstream.',
      open_giveaway_url: 'https://www.gamerpower.com/open/old-game',
      published_date: gpDate(now - 72 * HOUR_MS),
      type: 'Game',
      platforms: 'PC',
      end_date: gpDate(now - 24 * HOUR_MS),
      status: 'Expired',
      gamerpower_url: 'https://www.gamerpower.com/old-game',
    },
  ];
}

const XML_ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const xml = (value) => String(value ?? '').replace(/[&<>"]/g, (ch) => XML_ENTITIES[ch]);

function atomEntry({ id, title, updated, contentHtml, link, categories, published }) {
  const categoryLines = categories
    .map((term) => `  <category term="${xml(term)}" label="${xml(term.split(':')[1] || term)}"/>`)
    .join('\n');
  return `  <entry>
    <id>${xml(id)}</id>
    <title>${xml(title)}</title>
    <updated>${updated}</updated>
    <content type="xhtml">${contentHtml}</content>
    <link href="${xml(link)}"/>
${categoryLines}
    <published>${published || updated}</published>
  </entry>`;
}

function atomFeed(title, updated, entries) {
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="en">
  <id>https://feed.eikowagenknecht.com/lootscraper/test</id>
  <title>${xml(title)}</title>
  <updated>${updated}</updated>
${entries.join('\n')}
</feed>
`;
}

/** Atom XML for a single LootScraper feed name, reproducing the real entry shape. */
export function lootFeedXml(feedName, now) {
  const updated = new Date(now - HOUR_MS).toISOString();
  const entries = [];

  if (feedName === 'epic_game') {
    const id = 'https://feed.eikowagenknecht.com/lootscraper/11138';
    const content =
      `<div xmlns="http://www.w3.org/1999/xhtml">` +
      `<img src="https://cdn1.epicgames.com/mv3.png"/>` +
      `<ul><li><b>Offer valid from:</b> ${lootMinute(now - 8 * HOUR_MS)}</li>` +
      `<li><b>Offer valid to:</b> ${lootMinute(now + 16 * HOUR_MS)}</li>` +
      `<p>About the game (<b>Monument Valley III</b>*):</p>` +
      `<ul><li><b>Ratings:</b> IGDB User 67% (6 sources)</li>` +
      `<li><b>Recommended price (Steam):</b> 13.99 EUR</li>` +
      `<li><b>Description:</b> Guide Noor through impossible architecture and optical-illusion puzzles.</li>` +
      `<li><b>Genres:</b> Adventure, Casual, Indie, Strategy</li></ul></ul>` +
      `<p>Claim it now for free on <a href="https://store.epicgames.com/en-US/p/monument-valley-3-e8f642">Epic Games</a>.</p></div>`;
    entries.push(
      atomEntry({
        id,
        title: 'Epic Games (Game, PC) - Monument Valley 3',
        updated,
        published: updated,
        contentHtml: content,
        link: 'https://store.epicgames.com/en-US/p/monument-valley-3-e8f642',
        categories: ['source:EPIC', 'platform:PC', 'type:GAME', 'Genre: Action'],
      }),
    );
  }

  if (feedName === 'steam_loot') {
    const id = 'https://feed.eikowagenknecht.com/lootscraper/11109';
    const content =
      `<div xmlns="http://www.w3.org/1999/xhtml">` +
      `<img src="https://shared.fastly.steamstatic.com/holiday-express.jpg"/>` +
      `<ul><li><b>Offer valid from:</b> ${lootMinute(now - 11 * HOUR_MS)}</li>` +
      `<li><b>Offer valid to:</b> ${lootMinute(now + 5 * DAY_MS)}</li>` +
      `<ul><li><b>Recommended price (Steam):</b> 28.99 EUR</li>` +
      `<li><b>Description:</b> All aboard the Holiday Express!</li>` +
      `<li><b>Genres:</b> Simulation</li></ul></ul></div>`;
    entries.push(
      atomEntry({
        id,
        title: 'Steam (Loot, PC) - Holiday Express',
        updated,
        published: updated,
        contentHtml: content,
        link: 'https://store.steampowered.com/app/222621',
        categories: ['source:STEAM', 'platform:PC', 'type:LOOT', 'Genre: Simulation'],
      }),
    );
  }

  if (feedName === 'fab_asset') {
    const id = 'https://feed.eikowagenknecht.com/lootscraper/11100';
    const content =
      `<div xmlns="http://www.w3.org/1999/xhtml">` +
      `<img src="https://media.fab.com/frostscape.jpg"/>` +
      `<ul><li><b>Offer valid from:</b> ${lootMinute(now - 2 * DAY_MS)}</li></ul></div>`;
    entries.push(
      atomEntry({
        id,
        title: 'Fab (Asset, PC) - Frostscape',
        updated,
        published: updated,
        contentHtml: content,
        link: 'https://www.fab.com/listings/frostscape',
        categories: ['source:FAB', 'platform:PC', 'type:ASSET'],
      }),
    );
  }

  return atomFeed(`Free ${feedName}`, updated, entries);
}
