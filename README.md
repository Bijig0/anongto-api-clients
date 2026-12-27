# AnonGTO API clients

Client libraries and an MCP server for the [AnonGTO Solver API](https://developers.anongto.com/). The API returns NLHE GTO strategies and EVs from preflop to river, in under a second. Docs: https://developers.anongto.com/docs/ (Markdown: https://developers.anongto.com/docs.md, LLMs: https://developers.anongto.com/llms-full.txt). OpenAPI: https://developers.anongto.com/openapi.json.

| Folder | Package | What |
|---|---|---|
| [`python/`](python/) | `anongto` on PyPI | Python 3.9+ client, `httpx` only. Typed errors, retries, batches, webhook verification |
| [`typescript/`](typescript/) | `anongto` on npm | TypeScript/JavaScript client with zero dependencies (ESM + CJS). Node 18+, Bun, Deno, edge runtimes, browsers |
| [`mcp/`](mcp/) | `anongto-mcp` on npm | MCP server (stdio) so Claude and other MCP clients can solve spots: `npx anongto-mcp` |
| [`examples/`](examples/) | none | Example scripts (listed below) |

All three read the key from `ANONGTO_API_KEY`, and the optional base URL from `ANONGTO_BASE_URL`.

Use a server-side environment with `ANONGTO_API_KEY` configured. Each example sends a real request when executed and can use quota. The new typed entry points cover the common table and text-range cases on strict v1. See the [public contract](https://developers.anongto.com/openapi.json) for field constraints. The server selects the chart from the table. Include all preflop actions in order, including folds.

```python
from anongto import Client

with Client() as client:
    answer = client.solve_strict({
        "board": ["Jh", "9s", "4d"],
        "pot_bb": 5.5,
        "players": [
          {"seat": "BB", "stack_bb": 97.5, "range": {"text": "22-99, A2s+"}},
          {"seat": "BTN", "stack_bb": 97.5, "range": {"text": "22+, A2s+, KTo+"}}
        ]
      })
    for action in answer["actions"]:
        print(action["label"], action["frequency"])
```

```ts
import { AnonGTO } from 'anongto';

const client = new AnonGTO();
const answer = await client.solveStrict({
    "table": {"seats": 2, "stack_bb": 40, "rake": null},
    "streets": {"preflop": [{"seat": "SB", "type": "raise", "to_bb": 2}]}
  });
for (const action of answer.actions) console.log(action.label, action.frequency);
```

**Migration.** The old `solve` types and `charts()` method remain available for legacy servers. Strict v1 rejects the old chart and custom-range bodies. Never infer missing seats, action order or folds. Read action names from `label` and pass board cards as an array. The batch helpers and live smoke scripts still target the legacy contract. Keep them out of strict v1 release checks until migrated.

## Historical examples for older servers

- [`examples/python/analyse_spot.py`](examples/python/analyse_spot.py): the BB against a BTN open on Jh9s4d, first to act and then facing a c-bet, hand by hand.
- [`examples/typescript/preflop-trainer.ts`](examples/typescript/preflop-trainer.ts): a quiz. It deals a random hand in a random 6-max spot (chart mode), asks for your play, and grades it against the chart.
- [`examples/python/batch_webhook.py`](examples/python/batch_webhook.py): queues a board study as a batch with a `webhook_url`, and runs a Flask receiver. The receiver checks the `AnonGTO-Signature` header and then reads the results.

## Build and test

```bash
# Python
cd python
python -m venv .venv && .venv/Scripts/pip install -e ".[test]"     # macOS/Linux: .venv/bin/pip
.venv/Scripts/pytest                                               # unit tests (respx, no network)
.venv/Scripts/python -m build                                      # dist/*.whl, dist/*.tar.gz (pip install build)

# TypeScript
cd typescript
npm install && npm test && npm run typecheck && npm run build      # vitest (mocked fetch), tsup → dist/

# MCP server (bundles ../typescript, so build that first)
cd mcp
npm install && npm test && npm run typecheck && npm run build      # vitest over an in-memory MCP transport
```

Legacy smoke tests are for a matching legacy service only. They consume quota.

```bash
export ANONGTO_BASE_URL=http://127.0.0.1:28001 ANONGTO_API_KEY=agto_...
python/.venv/Scripts/python python/scripts/smoke_live.py
node typescript/scripts/smoke-live.mjs
node mcp/scripts/smoke-live.mjs
```

## Publishing

Bump the version in `python/pyproject.toml` + `python/src/anongto/_version.py`, `typescript/package.json` + `typescript/src/version.ts`, and `mcp/package.json` + `SERVER_VERSION` in `mcp/src/server.ts`.

```bash
# PyPI
cd python && rm -rf dist && .venv/Scripts/python -m build && .venv/Scripts/python -m twine upload dist/*

# npm: the client first, then the MCP server (it bundles the client at build time)
cd typescript && npm publish --access public
cd mcp && npm publish --access public
```

The API is for study and analysis tools, not for use during play.
