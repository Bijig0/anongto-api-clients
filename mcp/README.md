# anongto-mcp

An [MCP](https://modelcontextprotocol.io) server for the [AnonGTO Solver API](https://anongto.com/api/). It lets Claude, or any other MCP client, solve No-Limit Hold'em spots and get GTO strategies and EVs, in big blinds.

It runs on stdio with `npx anongto-mcp` (Node 18+) and reads your key from `ANONGTO_API_KEY`. Get a key at https://anongto.com/api/.

## Tools

| Tool | What it does |
|---|---|
| `solve_spot` | One postflop decision with your own ranges: `board`, `pot_bb`, `stack_bb`, `oop_range`, `ip_range`, plus optional `bet_sizes`, `raise_sizes`, `line`, `detail`, `rake` and `focus_hands` |
| `solve_chart_spot` | One decision in a standard line, with both ranges taken from our preflop charts: `chart`, `preflop`, `board`, `flop`, `turn`, `river`, `detail`, `focus_hands` |
| `list_charts` | The charts, their seats, and the preflop lines with stored flops (needs no key) |
| `get_account` | The key's tier, limits and usage (the webhook secret is never shown to the model) |
| `create_batch` | Queues many solve bodies to be answered in the background |
| `get_batch` | Shows a batch's progress |
| `get_batch_results` | Reads a batch's answers, one page at a time |

Each tool returns a short text summary first, then the JSON. Solves default to `detail: "summary"` to keep the context small. Pass `focus_hands: ["AKs", "77"]` to get the strategy of just those hands.

The tool descriptions teach the model the notation:
- Ranges: `"AA, AKs, AQs:0.5, 22+, ATs+, 77-99, K9o-KQo, AhKh"`
- Cards: `"Jh9s4d"`
- Actions: `"check"`, `"bet 3.25"`, `"raise 11"` (a raise to 11 bb), `"call"`, `"fold"`, `"allin"`
- Preflop: `"BTN raise 2.5"`

## Claude Desktop

Add this to `claude_desktop_config.json` (Settings > Developer > Edit Config):

```json
{
  "mcpServers": {
    "anongto": {
      "command": "npx",
      "args": ["-y", "anongto-mcp"],
      "env": { "ANONGTO_API_KEY": "agto_your_key" }
    }
  }
}
```

On Windows, if `npx` is not found, use `"command": "cmd"` and `"args": ["/c", "npx", "-y", "anongto-mcp"]`.

## Claude Code

```bash
claude mcp add anongto --env ANONGTO_API_KEY=agto_your_key -- npx -y anongto-mcp
```

Or put this in a project's `.mcp.json`:

```json
{
  "mcpServers": {
    "anongto": { "command": "npx", "args": ["-y", "anongto-mcp"], "env": { "ANONGTO_API_KEY": "${ANONGTO_API_KEY}" } }
  }
}
```

Try asking: *"On Jh9s4d, BTN opened 2.5bb and BB called (100bb deep). What does BB do with KJs and 77 first to act?"* or *"Compare how often BTN c-bets on As7c2d, KhQh5s and 8c7c6d after a 2.5x open and a BB call."*

## Environment

| Variable | |
|---|---|
| `ANONGTO_API_KEY` | Your `agto_…` key. Required for everything but `list_charts` |
| `ANONGTO_BASE_URL` | Optional, defaults to `https://api.anongto.com` |

## Development

The server uses the `anongto` TypeScript client from `../typescript`, which is bundled into `dist` at build time, so the published package depends only on `@modelcontextprotocol/sdk` and `zod`. Build the client first:

```bash
(cd ../typescript && npm install && npm run build)
npm install
npm test            # vitest: the tools over an in-memory MCP transport, mocked fetch
npm run build       # dist/index.js (the bin) and dist/server.js (createServer for embedding)
npx @modelcontextprotocol/inspector node dist/index.js   # try the tools by hand
```

The API is for study and analysis tools, not for use during play.
