#!/usr/bin/env node
/**
 * Thin stdio -> Streamable HTTP MCP bridge for Antigravity / T3 Code / Claude Desktop / Cursor.
 * Forwards JSON-RPC 2.0 lines on stdin to a hosted Remote MCP endpoint (default: https://testing.rangebet.app/mcp)
 * with Bearer authentication. ZERO local solves — all solver workloads run in the cloud.
 */
import { createInterface } from 'node:readline';

const URL = (process.env.RANGEBET_MCP_URL || 'https://testing.rangebet.app/mcp').trim();
const TOKEN = (process.env.RANGEBET_MCP_TOKEN || process.env.ANONGTO_API_KEY || '').trim();

if (!TOKEN) {
  console.error('[rangebet-mcp-bridge] Set RANGEBET_MCP_TOKEN (or ANONGTO_API_KEY) in env.');
  process.exit(1);
}

async function forwardLine(line) {
  const trimmed = line.trim();
  if (!trimmed) return;

  let msgId = null;
  let isNotification = false;
  try {
    const parsed = JSON.parse(trimmed);
    msgId = parsed.id ?? null;
    isNotification = parsed.id === undefined;
  } catch {
    return;
  }

  try {
    const res = await fetch(URL, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${TOKEN}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: trimmed,
      signal: AbortSignal.timeout(45_000),
    });

    if (res.status === 202 || isNotification) return;

    const text = await res.text();
    if (!res.ok) {
      process.stdout.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id: msgId,
          error: { code: -32000, message: `Upstream HTTP ${res.status}: ${text.slice(0, 300)}` },
        }) + '\n',
      );
      return;
    }

    if (text.trim()) {
      process.stdout.write(text.trim() + '\n');
    }
  } catch (err) {
    if (isNotification) return;
    process.stdout.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id: msgId,
        error: { code: -32000, message: err instanceof Error ? err.message : String(err) },
      }) + '\n',
    );
  }
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
const pending = new Set();

rl.on('line', (line) => {
  const p = forwardLine(line).finally(() => pending.delete(p));
  pending.add(p);
});

rl.on('close', async () => {
  await Promise.allSettled(pending);
});
