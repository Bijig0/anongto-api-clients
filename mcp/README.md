# anongto-mcp

MCP (Model Context Protocol) server for the **AnonGTO strict v1 Poker Solver API** (`https://api.anongto.com`).

> **Hosted Remote MCP (for ChatGPT & claude.ai web/mobile):** Instead of running a local stdio server, you can also connect directly over Streamable HTTP + OAuth 2.1 at `https://testing.rangebet.app/mcp` (staging) or `https://mcp.rangebet.app/mcp` / `https://mcp.anongto.com/mcp` (once promoted to production).

## Quick Start (Local stdio — Claude Desktop / Claude Code / Cursor)

```json
{
  "mcpServers": {
    "anongto": {
      "command": "npx",
      "args": ["-y", "anongto-mcp"],
      "env": {
        "ANONGTO_API_KEY": "agto_your_key_here"
      }
    }
  }
}
```

Get a free API key at [anongto.com/api/](https://anongto.com/api/).

## Tools (v0.2.0 — Strict Table-Only `/v1` Contract)

- `solve_hand` — Solve NLH preflop (2–9 seats, unequal stacks, antes, 2bb straddles, rake), HU postflop (flop/turn/river), and 3-way flop from the deal.
- `solve_ranges` — Solve custom postflop ranges for 2 or 3 players.
- `get_solve_trace` — Retrieve the 24h decision trace for a `solve_id` (free).
- `inspect_node` — Inspect `hand_classes` and `player_ranges` at a trace node index (free).
- `warm_spot` — Pre-warm a `/v1/solve` spot in background cache (free).
- `get_account` — Check API key tier, daily/minute limits, and usage (redacts `webhook_secret`).
- `get_demo_spot` — Fetch cached demo presets or solved demo spots (no key required).
- `get_status` — Check `api.anongto.com` operational status (no key required).
