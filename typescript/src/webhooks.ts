/**
 * Batch webhooks: check the AnonGTO-Signature header before trusting a delivery. Uses Web Crypto, so it runs in Node 18+,
 * Deno, Bun, Cloudflare Workers, Vercel Edge and browsers.
 *
 * Header: `t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>`; the secret is the key's `webhook_secret`
 * (`client.account()`). Verify the raw body exactly as received, before parsing it.
 */
import type { WebhookEvent } from './types.js';

export const SIGNATURE_HEADER = 'AnonGTO-Signature';

export class WebhookVerificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WebhookVerificationError';
  }
}

type Payload = string | Uint8Array | ArrayBuffer;

const enc = new TextEncoder();
const bytesOf = (p: Payload): Uint8Array => (typeof p === 'string' ? enc.encode(p) : p instanceof Uint8Array ? p : new Uint8Array(p));

async function subtle(): Promise<SubtleCrypto> {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.subtle) return c.subtle;
  // Node 18 without the global: node:crypto's webcrypto (the specifier is hidden from bundlers targeting the edge)
  const mod = 'node:crypto';
  const nodeCrypto = (await import(/* @vite-ignore */ /* webpackIgnore: true */ mod)) as { webcrypto?: Crypto };
  if (nodeCrypto.webcrypto?.subtle) return nodeCrypto.webcrypto.subtle;
  throw new WebhookVerificationError('no Web Crypto (crypto.subtle) in this runtime');
}

async function hmacHex(secret: string, t: number, body: Uint8Array): Promise<string> {
  const s = await subtle();
  const key = await s.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const prefix = enc.encode(`${t}.`);
  const msg = new Uint8Array(prefix.length + body.length);
  msg.set(prefix, 0);
  msg.set(body, prefix.length);
  const mac = new Uint8Array(await s.sign('HMAC', key, msg));
  let hex = '';
  for (const b of mac) hex += b.toString(16).padStart(2, '0');
  return hex;
}

/** constant time for equal lengths */
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

function parseHeader(header: string): { t: number; sigs: string[] } {
  let t: number | null = null;
  const sigs: string[] = [];
  for (const part of header.split(',')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k === 't') {
      if (!/^\d+$/.test(v)) throw new WebhookVerificationError('signature header: t is not a number');
      t = Number(v);
    } else if (k === 'v1') sigs.push(v.toLowerCase());
  }
  if (t === null || !sigs.length) throw new WebhookVerificationError('signature header: expected t=<unix seconds>,v1=<hex>');
  return { t, sigs };
}

/** The header value AnonGTO would send for this body (for tests of your receiver). */
export async function signWebhook(payload: Payload, secret: string, timestamp = Math.floor(Date.now() / 1000)): Promise<string> {
  return `t=${timestamp},v1=${await hmacHex(secret, timestamp, bytesOf(payload))}`;
}

/**
 * Check a webhook delivery and return the parsed event; throws WebhookVerificationError when the signature does not
 * match, the header is malformed, or the timestamp is more than `toleranceSec` away from now (0 skips that check).
 */
export async function verifyWebhook(
  payload: Payload,
  header: string | null | undefined,
  secret: string,
  toleranceSec = 300,
): Promise<WebhookEvent> {
  if (!secret) throw new WebhookVerificationError('no webhook secret');
  if (!header) throw new WebhookVerificationError(`no ${SIGNATURE_HEADER} header`);
  const { t, sigs } = parseHeader(header);
  if (toleranceSec > 0 && Math.abs(Date.now() / 1000 - t) > toleranceSec)
    throw new WebhookVerificationError(`signature timestamp outside the tolerance of ${toleranceSec}s`);
  const body = bytesOf(payload);
  const want = await hmacHex(secret, t, body);
  if (!sigs.some((s) => safeEqual(want, s))) throw new WebhookVerificationError('signature does not match');
  let event: unknown;
  try {
    event = JSON.parse(new TextDecoder().decode(body));
  } catch {
    throw new WebhookVerificationError('the body is not JSON');
  }
  if (!event || typeof event !== 'object' || !('type' in event)) throw new WebhookVerificationError('the body is not a webhook event');
  return event as WebhookEvent;
}
