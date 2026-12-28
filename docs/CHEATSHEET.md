# Cheatsheet — Freebie Radar

Commands, feeds, MCP and troubleshooting reference.

## Commands

```bash
# Fetch the latest offers and regenerate all static outputs.
node scripts/collect.mjs
pnpm collect

# Serve the PWA locally at http://127.0.0.1:4173/
node scripts/dev-server.mjs
pnpm dev

# Validate the dataset, feeds, calendar and PWA assets.
node scripts/check-data.mjs
pnpm check

# Run the offline test suite (MCP + core + parse).
node --test test/*.test.mjs
pnpm test

# Query CLI (offline or against a remote dataset URL).
node scripts/query.mjs --status live --type game --limit 10
node scripts/query.mjs --seasonal --mystery --json
pnpm query -- --status live --type game

# Run the read-only MCP server over stdio.
node mcp/server.mjs
pnpm mcp

# Full local verification.
node scripts/check-data.mjs && node --test test/*.test.mjs
pnpm verify
```

## Static outputs (`public/`)

| File | Purpose |
| --- | --- |
| `index.html` | PWA shell |
| `data/offers.json` | Generated dataset (schemaVersion 1) |
| `feed.xml` | Atom feed |
| `freebies.ics` | iCalendar reminders |
| `manifest.webmanifest` | Web app manifest |
| `sw.js` | Service worker |
| `.nojekyll` | Disable Jekyll on GitHub Pages |

## MCP tools

`search_offers`, `get_offer`, `upcoming_drops`, `get_stats`, `list_sources`.

Modern (`2026-07-28`) uses `server/discover` + per-request `_meta` with `resultType: "complete"`.
Legacy (`<= 2025-11-25`) uses `initialize` + plain `{ content, isError }` results.

```bash
# Example: modern JSON-RPC over stdio
printf '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}}}\n' \
  | node mcp/server.mjs
```

## Data sources

- Epic Games Store — `freeGamesPromotions` API (`official`)
- LootScraper — 9 public Atom feeds (`curated`)
- GamerPower — public giveaways API (`aggregator`)

Confidence: `official` > `curated` > `aggregator`.

## Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| `refresh failed: Failed to fetch` | Offline / network | Expected when offline; the app shows the last snapshot |
| `refresh failed: Cannot set properties of null` | DOM ref race | Defensive null guard added; refresh the page |
| MCP `-32602` on `tools/list` | Missing `_meta` / not initialized | Modern: attach `_meta`; legacy: run `initialize` first |
| MCP tool result `isError` `/not found/i` | Offer id not in dataset | Use `search_offers` to discover current ids |
| Dataset not refreshing | Sources down | Previous offers are reused and marked stale in `health` |

## Links

- Live app: https://bipolar703.github.io/freebie-radar/
- Dataset: https://bipolar703.github.io/freebie-radar/data/offers.json
- MCP guide: docs/MCP.md
- Repository: https://github.com/bipolar703/freebie-radar
