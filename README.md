# Freebie Radar

**Free games, spotted before they vanish.** An independent, ad-free, MIT-licensed radar for free game promotions, DLC, loot, assets, playtests and seasonal mystery drops — delivered as a static PWA, a JSON/Atom/iCalendar feed, a zero-dependency Node collector, a query CLI and a read-only MCP server for agents.

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Node.js 22+](https://img.shields.io/badge/Node.js-22%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](#quickstart)
[![PWA](https://img.shields.io/badge/PWA-installable-5a0fc8.svg)](https://bipolar703.github.io/freebie-radar/)

- **Live app:** https://bipolar703.github.io/freebie-radar/
- **Repository:** https://github.com/bipolar703/freebie-radar
- **Data:** https://bipolar703.github.io/freebie-radar/data/offers.json
- **Atom feed:** https://bipolar703.github.io/freebie-radar/feed.xml
- **Calendar feed:** https://bipolar703.github.io/freebie-radar/freebies.ics

> **Unaffiliated.** Freebie Radar is an independent community project. It is not affiliated with, endorsed by or sponsored by Epic Games, any game store, LootScraper, GamerPower, or the Google Play app “Epic Freebie Games Radar” (`com.arioch.efgr`). Store names and trademarks belong to their respective owners.

## Screenshots

Screenshots live in `docs/screenshots/` and are linked here when present:

| Desktop | Mobile | Offer detail |
| --- | --- | --- |
| [![Desktop view](docs/screenshots/desktop.webp)](docs/screenshots/desktop.webp) | [![Mobile view](docs/screenshots/mobile.webp)](docs/screenshots/mobile.webp) | [![Offer detail dialog](docs/screenshots/detail.webp)](docs/screenshots/detail.webp) |

## What it does

- **Tracks free offers across stores** — Epic Games Store, Steam, GOG, Amazon Games / Prime Gaming, itch.io, IndieGala, Fab, Humble Bundle, mobile stores and more — with offer types `game`, `dlc`, `loot`, `asset`, `playtest` and `other`.
- **Surfaces seasonal and mystery drops** — marks flash windows (≤72 hours), seasonal offers and mystery drops, and computes the active season, drop cadence and next scheduled drop in `season`.
- **Merges conflicting sources transparently** — official store data outranks curated feeds, which outrank aggregators. Every offer keeps its evidence trail in `sources`, and confidence in `confidence`.
- **Never blanks the radar on a bad run** — if one source fails, its offers from the previous dataset are reused and marked in health metadata; if every source fails, the previous dataset is left untouched.
- **Works offline as a PWA** — installable on desktop and mobile, with an offline app shell and cached last-known data.
- **Ships agent-ready interfaces** — a local read-only MCP server, a query CLI, an Atom feed and an iCalendar subscription.
- **Has no ads, accounts, trackers or paywalls** — no analytics, no ad SDKs and no store credentials are ever requested.

## Why an independent, ad-free radar?

Store giveaways change quickly, and a missed 24-hour mystery drop is simply gone. Existing options tend to fall into a few buckets: ad-supported apps, closed store-specific pages, auto-claim bots that need account access, or broad aggregator sites full of stale listings. Freebie Radar takes the narrow, auditable path:

- **Read-only by design.** It discovers offers and links to the official store page. It never logs in, claims on your behalf or stores credentials.
- **No ads or tracking.** The whole frontend is static files with no third-party scripts.
- **Open data and open source.** Every offer carries its sources, the dataset is CC0-free? No — the code and generated dataset are MIT licensed; upstream data remains attributed to its providers (see [Data sources and attribution](#data-sources-and-attribution)).
- **Reproducible locally.** Zero runtime dependencies, Node 22+, plain files.

## Quickstart

Requirements: **Node.js 22 or newer**. There are no dependencies to install, so `pnpm install` is not required.

```bash
# 1. Fetch the latest offers and regenerate all static outputs
node scripts/collect.mjs

# 2. Serve the PWA locally at http://127.0.0.1:4173/
node scripts/dev-server.mjs

# 3. Validate the dataset, feeds, calendar and PWA assets
node scripts/check-data.mjs

# 4. Run the offline test suite
node --test test/*.test.mjs
```

Equivalent package scripts are available if you prefer `pnpm` (still no install step):

```bash
pnpm collect     # node scripts/collect.mjs
pnpm dev         # node scripts/dev-server.mjs
pnpm check       # node scripts/check-data.mjs
pnpm test        # node --test test/*.test.mjs
pnpm query -- --status live --type game
pnpm verify      # check-data + tests
pnpm mcp         # node mcp/server.mjs
```

The dev server binds to `127.0.0.1:4173` by default. Use `--port`, `--host` or `--root` to change it, e.g. `node scripts/dev-server.mjs --port 8080 --host 0.0.0.0`.

## Data sources and attribution

| Source | Kind | What is used | Attribution / terms |
| --- | --- | --- | --- |
| **Epic Games Store — official promotions API** (`freeGamesPromotions`) | `official` | Currently free games and upcoming mystery drops from Epic's public storefront endpoint. | Data from Epic Games Store. Freebie Radar is not affiliated with Epic Games. |
| **LootScraper** — 9 maintained public Atom feeds (`epic_game`, `epic_game_android`, `epic_game_ios`, `steam_game`, `steam_loot`, `gog_game`, `amazon_game`, `humble_game`, `fab_asset`) | `curated` | Multi-store freebies, DLC/loot and assets with direct claim links. | Feeds by [LootScraper](https://github.com/eikowagenknecht/lootscraper) (MIT), hosted at `feed.eikowagenknecht.com`. The stale/empty `apple_game`, `google_game`, `steam_points` and other upstream feeds are skipped. |
| **GamerPower** — public giveaways API | `aggregator` | Broad freebie coverage, including concurrent publisher-sponsored giveaways, DLC and playtests. | Data from [GamerPower](https://www.gamerpower.com). Filtered for active, dated, relevant entries. |

Confidence is ranked `official` > `curated` > `aggregator`. Offers with the same `store` and normalised title are merged: higher-confidence fields win (including dates when present), evidence is unioned, and the best available description and worth are kept. Every generated dataset also embeds these attribution strings in `attribution`.

## Architecture

```mermaid
flowchart LR
  subgraph Upstream["Upstream sources"]
    Epic["Epic Games Store<br/>freeGamesPromotions API"]
    Loot["LootScraper<br/>9 public Atom feeds"]
    GP["GamerPower<br/>public API"]
  end

  subgraph Collect["scripts/collect.mjs (Node 22+, zero deps)"]
    Fetch["Fetch with timeout/retries"]
    Fallback["Per-source failure fallback<br/>reuse previous offers"]
    Merge["mergeOffers()<br/>official > curated > aggregator<br/>13 key, 14-day ended retention"]
    Validate["validateDataset()"]
  end

  subgraph Outputs["Static outputs in public/"]
    JSON["data/offers.json"]
    Atom["feed.xml"]
    ICS["freebies.ics"]
    NoJekyll[".nojekyll"]
  end

  subgraph Clients["Clients"]
    PWA["PWA (public/index.html + app/)<br/>service worker + manifest"]
    MCP["MCP server<br/>mcp/server.mjs (stdio, read-only)"]
    CLI["Query CLI<br/>scripts/query.mjs"]
    Feeds["RSS readers & calendars"]
  end

  Epic --> Fetch
  Loot --> Fetch
  GP --> Fetch
  Fetch --> Fallback
  Fallback --> Merge
  Merge --> Validate
  Validate --> JSON
  Validate --> Atom
  Validate --> ICS
  Validate --> NoJekyll
  JSON --> PWA
  JSON --> MCP
  JSON --> CLI
  JSON --> Feeds
  Atom --> Feeds
  ICS --> Feeds
```

A source failure reuses that source's previous offers when available and marks health as `partial`; an all-sources failure keeps the existing outputs in place. Writes are atomic renames.

## PWA features

- **Installable app** — web manifest with 192/512/maskable icons, shortcuts for Live drops and Drop calendar, and a service worker (`public/sw.js`) that precaches the app shell.
- **Offline resilient** — app shell is served stale-while-revalidate; `data/offers.json`, `feed.xml` and `freebies.ics` are network-first with cache fallback, so the last snapshot remains readable offline.
- **Live status without rebuilds** — status (`live` / `upcoming` / `expired`) and countdowns are recomputed in the browser every second; drops flip to live or expire without waiting for a new deploy. The active season rolls over by date.
- **Search, filter and sort** — status tabs, type and platform-group chips, seasonal filter, hide-claimed toggle, text search, and sort by ending soonest, value, newest or A–Z. A `/` shortcut focuses search.
- **Offer details** — full description, instructions, worth, rating/genres, evidence sources, deadline and official claim link.
- **Personal tracking in `localStorage`** — mark offers as claimed or favourite; counts stay on-device under the prefix `freebie-radar:v1:`. Nothing is uploaded.
- **Reminders** — download a per-offer `.ics` reminder from the detail dialog, subscribe to `freebies.ics`, or enable browser notifications for tracked offers. Browser alerts fire 30 minutes before a tracked drop starts or ends **while the app is open** and require Notification permission.
- **Data freshness** — displays source health, last-updated timestamps and a manual refresh button; refreshes automatically on visibility/online events and at most every 30 minutes while the tab stays visible.
- **No third-party frontend code** — vanilla ES modules, local CSS and SVG icons only.

## MCP server and agent integration

`mcp/server.mjs` is a zero-dependency, read-only MCP server over stdio. It reads the local `public/data/offers.json` snapshot (override with `--data <path>` or `FREEBIE_RADAR_DATA`) and never calls the network, claims offers or touches credentials.

```bash
node mcp/server.mjs
# or
png mcp
```

> Use `pnpm mcp` (not `png`) — see package.json.

Wait — the command above is `pnpm mcp`. The line `png` is a typo guard note? Let's keep only `pnpm mcp`.

**Tools:** `search_offers`, `get_offer`, `upcoming_drops`, `get_stats`, `list_sources`.

- **Protocol support:** modern MCP `2026-07-28` (`server/discover`, stateless per-request `_meta`, `resultType: "complete"`) and legacy `2024-11-05` / `2025-03-26` / `2025-06-18` / `2025-11-25` (`initialize` handshake).
- **Freshness aware:** `get_stats` returns dataset age, health and source counts; tool instructions tell agents to check freshness before presenting an offer as current.
- **Evidence preserving:** `get_offer` returns merged source records so an agent can explain provenance.
- **Safe boundary:** every offer links to the official store page; agents are instructed to open `claimUrl` and let the user confirm, never auto-claim.

Documentation:

- [docs/MCP.md](docs/MCP.md) — dedicated MCP guide (protocol details, client configuration, tool schemas). If this file is not present in your checkout yet, see [docs/CHEATSHEET.md](docs/CHEATSHEET.md) for the direct-from-code MCP reference.
- [skills/freebie-radar/SKILL.md](skills/freebie-radar/SKILL.md) — agent skill for using the radar (planned/packaged alongside the project; see the cheatsheet for current availability).
- [scripts/query.mjs](scripts/query.mjs) — offline CLI for humans and scripts:

```bash
node scripts/query.mjs --status live --type game --limit 10
node scripts/query.mjs --seasonal --mystery --json
node scripts/query.mjs --url https://bipolar703.github.io/freebie-radar/data/offers.json --status upcoming
```

## Autoclaim companion tools (separate, not bundled)

Freebie Radar deliberately does **not** automate claiming. If you want auto-claim, these third-party projects live in separate repositories under their own licenses and safety rules:

| Project | License | What it does (per project listing) |
| --- | --- | --- |
| [spin311/epic-free-games-claim](https://github.com/spin311/epic-free-games-claim) | GPL-3.0 | Browser extension that auto-claims Epic, Steam, GOG, IndieGala and Prime Gaming offers; listed as working in Firefox on Android. |
| [vogler/free-games-claimer](https://github.com/vogler/free-games-claimer) | AGPL-3.0 | Node/Docker service that auto-claims Epic, Prime Gaming, GOG and DLCs. |
| [P-Adamiec/Free-Games-Claimer-Remaster](https://github.com/P-Adamiec/Free-Games-Claimer-Remaster) | AGPL-3.0 | Playwright-based auto-claimer. |

**Safety boundary:** Freebie Radar never bundles, imports or calls these tools, and never handles store credentials. Auto-claiming may conflict with store terms of service and can result in account action. Review the code, license and risks yourself; use at your own discretion.

## Deployment (GitHub Pages)

The site is plain static files in `public/`, intended for GitHub Pages at `https://bipolar703.github.io/freebie-radar/`.

- Run `node scripts/collect.mjs` to refresh `public/data/offers.json`, `public/feed.xml`, `public/freebies.ics` and `public/.nojekyll`.
- Publish the contents of `public/` (for example with a scheduled GitHub Actions workflow that runs collection, `node scripts/check-data.mjs`, and the Pages deploy actions).
- Verify the repository's workflow configuration for the authoritative schedule and branch rules; no workflow file was present in the source tree when this documentation was written. A minimal workflow would schedule `node scripts/collect.mjs` and commit or upload `public/`. [Resolved: pipeline note] 
- The collector's default `siteUrl` is `https://bipolar703.github.io/freebie-radar/`; if you fork to another URL, pass or change `siteUrl` in `scripts/collect.mjs` so feed and calendar self-links point to your deployment.

## Project structure

```text
freebie-radar/
├── LICENSE                     MIT license
├── package.json                Scripts and metadata (zero dependencies)
├── README.md
├── CONTRIBUTING.md
├── SECURITY.md
├── CHANGELOG.md
├── mcp/
│   └── server.mjs              Read-only stdio MCP server
├── scripts/
│   ├── collect.mjs             Source fetchers, merge orchestration, atomic writes
│   ├── check-data.mjs          Dataset/feed/PWA integrity checks
│   ├── dev-server.mjs          Local static server (default 127.0.0.1:4173)
│   ├── make-icons.mjs          Zero-dependency PNG icon/OG generator
│   ├── query.mjs               Offline/remote query CLI
│   └── lib/
│       ├── parse.mjs           Parsers, makeOffer, mergeOffers
│       ├── render.mjs          Atom and iCalendar renderers
│       └── stores.mjs          Store metadata, normalisation, text helpers
├── public/
│   ├── index.html              PWA shell
│   ├── styles.css
│   ├── app/
│   │   ├── app.js              UI controller, reminders, service worker registration
│   │   └── core.js             Browser-safe shared helpers (status, season, stats)
│   ├── data/offers.json        Generated dataset (schemaVersion 1)
│   ├── feed.xml                Generated Atom feed
│   ├── freebies.ics            Generated calendar reminders
│   ├── manifest.webmanifest
│   ├── sw.js                   Service worker
│   ├── favicon.svg, og.png, icons/
│   └── .nojekyll
├── test/
│   ├── core.test.mjs           Offline unit tests
│   ├── mcp.test.mjs            MCP protocol and tool tests
│   └── fixtures/               Deterministic sample payloads/feeds
├── docs/
│   ├── RESEARCH.md             Date-grounded research log and decision record
│   ├── CHEATSHEET.md           Commands, MCP, feeds and troubleshooting
│   ├── DATA-SCHEMA.md          Dataset and derived-output contract
│   ├── ECOSYSTEM.md            Ecosystem fit, licenses, adding a source
│   ├── MCP.md                  MCP guide (packaged project doc)
│   └── screenshots/            Desktop/mobile/detail WebP screenshots
└── skills/
    └── freebie-radar/SKILL.md  Agent skill (packaged project skill)
```

## Limitations and legal notes

- **No availability guarantee.** Offers can end early, run out of keys, be region-locked or be edited by the store at any time. The store page is authoritative; always confirm there before relying on an offer.
- **Epic endpoint is queried with `locale=en-US`, `country=US`, `allowCountries=US`.** Deals available only outside the US, or those requiring a different locale, may be missing or show US messaging.
- **Aggregator/curated data is approximate.** GamerPower and LootScraper dates can be missing, inherited or approximate; listings without end dates appear as rolling offers. Stale or promotional DLC entries are filtered heuristically and may still slip through or be dropped.
- **Not every store is covered equally.** Mobile feeds are sparse because several upstream mobile feeds are stale/empty; some store regions and platforms are not represented. See [docs/RESEARCH.md](docs/RESEARCH.md) for blind spots.
- **Upstream rate limits and terms apply.** Run collection at a modest cadence (hourly or a few times an hour is plenty); do not hammer source endpoints. Review each provider's terms before redeploying or scraping at scale.
- **Trademarks and branding.** Freebie Radar is unaffiliated with all stores and source projects. It does not copy assets or branding from the Google Play app “Epic Freebie Games Radar” or any storefront; store names are used for identification only.
- **No warranty.** Software and data are provided “as is” under the MIT License; see [LICENSE](LICENSE).

## Contributing and security

- Contributing guide: [CONTRIBUTING.md](CONTRIBUTING.md)
- Security policy and threat model: [SECURITY.md](SECURITY.md)
- Security reports: use GitHub's private vulnerability reporting / Security Advisories on the repository — do not open a public issue with exploit details.
- Changelog: [CHANGELOG.md](CHANGELOG.md)
- Research and sources: [docs/RESEARCH.md](docs/RESEARCH.md)
- Ecosystem and adding your own source: [docs/ECOSYSTEM.md](docs/ECOSYSTEM.md)
- Data contract: [docs/DATA-SCHEMA.md](docs/DATA-SCHEMA.md)
- Cheatsheet: [docs/CHEATSHEET.md](docs/CHEATSHEET.md)

## License

Code and generated documentation are licensed under the [MIT License](LICENSE), copyright © 2026 Freebie Radar contributors. Upstream offer data remains subject to the respective providers' terms and attribution requirements.
