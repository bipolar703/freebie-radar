# MCP guide — Freebie Radar

`mcp/server.mjs` is a zero-dependency, read-only MCP server over stdio. It reads a local dataset snapshot
(`public/data/offers.json` by default) and never calls the network, claims offers, or handles credentials.

## Quick start

```bash
# Run the server (stdio JSON-RPC); it reads public/data/offers.json by default.
node mcp/server.mjs

# Override the dataset file.
node mcp/server.mjs --data /path/to/offers.json
FREEBIE_RADAR_DATA=/path/to/offers.json node mcp/server.mjs

# See usage (exits 0 without waiting on stdin).
node mcp/server.mjs --help
```

## Protocol support

Two eras are supported on the same stdio connection:

| Era | Trigger | Handshake | Result shape |
| --- | --- | --- | --- |
| **Modern** (`2026-07-28`) | `params._meta` with `protocolVersion` + `clientCapabilities` | `server/discover` | `resultType: "complete"`, `_meta.serverInfo` |
| **Legacy** (`<= 2025-11-25`) | `initialize` request | `initialize` handshake | plain `{ content, isError }`, no `resultType`/`_meta` |

Modern clients open with `server/discover` and attach `_meta` to every request. Legacy clients run `initialize`
first (supported protocol versions are echoed; anything else falls back to `2025-11-25`), then issue plain
`tools/list` / `tools/call` without `_meta`.

## Tools

Five tools are exposed, in this exact order in `tools/list`:

1. **`search_offers`** — search and filter free offers (default: live, ending soonest).
   - Args: `status` (`live\|upcoming\|expired\|all`, default `live`), `limit` (1–50, default 10),
     `platform` (`pc\|mobile\|console\|vr`), `store`, `type`, `seasonal`, `mystery`, `query`,
     `endingSoonHours`, `sort` (`ending\|value\|newest\|az`).
   - Returns: `{ generatedAt, total, returned, filters, offers[], season: { label, nextDrop: { id } } }`.
   - Unknown/invalid arguments return an `isError` tool result whose `error` matches `/Invalid arguments/i`
     and whose `details` array mentions the offending key(s). `'active'` is not a valid status.

2. **`get_offer`** — full record for one offer.
   - Args: `id` (required).
   - Returns: `{ id, description, instructions, sources: [{ sourceId }], status, ... }`.
   - Missing/not-found id returns an `isError` result matching `/not found/i`. Extra arguments return `isError`.

3. **`upcoming_drops`** — scheduled upcoming drops.
   - Args: `limit?`, `store?`.
   - Returns: `{ total, returned, drops: [{ id, startsAt }], season: { nextDrop: { id } } }`.

4. **`get_stats`** — freshness and counts, computed from the offer records (not cached stats).
   - Args: none (any argument → `isError` matching `/Invalid arguments/i`).
   - Returns: `{ generatedAt, checkedAt, ageSeconds, health: { status }, stats: { total, live, upcoming, expired },
     stores, season: { nextDrop } }`.

5. **`list_sources`** — data sources in file order, with health and attribution.
   - Args: none.
   - Returns: `{ sources: [{ id, url }], health: { status }, attribution }`.

## Errors

- Unknown tool → `isError` tool result matching `/Unknown tool/i` (modern: also `resultType: "complete"`).
- `tools/call` without `name`, or `arguments` that is an array → `-32602`.
- `tools/list` / `tools/call` before legacy `initialize` → `-32602` mentioning `initialize`.
- Unknown method (e.g. `resources/read`, `prompts/list`) → `-32601` matching `/Method not found/i`.
- Malformed JSON line → `-32700` with `id: null`.
- Notifications (`notifications/*`) receive no response.
- Missing/malformed dataset file → `isError` result (`/not found/i`, `/not valid JSON/i`, `/malformed/i`);
  the server stays alive.

## Data freshness

The dataset file is re-stat'ed before every tool call, so edits are picked up without restarting the server.
`get_stats` reports `ageSeconds` and `health.status`; agents should check freshness before presenting an offer
as current.

## Safety boundary

Freebie Radar is read-only and never auto-claims. Every offer links to the official store page via `claimUrl`;
agents should open `claimUrl` and let the user confirm, never claim on the user's behalf, and never handle
store credentials.
