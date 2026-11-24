import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { signWebhook, verifyWebhook, WebhookVerificationError } from '../src/index.js';

const SECRET = 'whsec_test_0123456789';
const BODY = JSON.stringify({
  type: 'batch.completed',
  created_at: '2026-11-24T00:00:00.000Z',
  data: { batch: { id: 'bat_0123456789abcdef0123', object: 'batch', status: 'completed', total: 2 } },
});
const now = () => Math.floor(Date.now() / 1000);
// as the server signs (commercial.ts signWebhook), independent of the code under test
const header = (body = BODY, secret = SECRET, t = now()) => `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;

describe('verifyWebhook', () => {
  it('accepts a valid signature (string, bytes, ArrayBuffer)', async () => {
    expect((await verifyWebhook(BODY, header(), SECRET)).data.batch.id).toMatch(/^bat_/);
    const bytes = new TextEncoder().encode(BODY);
    expect((await verifyWebhook(bytes, header(), SECRET)).type).toBe('batch.completed');
    expect((await verifyWebhook(bytes.buffer.slice(0), header(), SECRET)).type).toBe('batch.completed');
  });

  it('signWebhook matches the server', async () => {
    expect(await signWebhook(BODY, SECRET, 1_700_000_000)).toBe(header(BODY, SECRET, 1_700_000_000));
  });

  it('rejects a wrong secret or tampered body', async () => {
    await expect(verifyWebhook(BODY, header(BODY, 'other'), SECRET)).rejects.toThrow(/does not match/);
    await expect(verifyWebhook(BODY.replace('completed', 'cancelled'), header(), SECRET)).rejects.toBeInstanceOf(WebhookVerificationError);
  });

  it('enforces the tolerance', async () => {
    const old = header(BODY, SECRET, now() - 301);
    await expect(verifyWebhook(BODY, old, SECRET)).rejects.toThrow(/tolerance/);
    await expect(verifyWebhook(BODY, header(BODY, SECRET, now() + 3600), SECRET)).rejects.toThrow(/tolerance/);
    expect((await verifyWebhook(BODY, old, SECRET, 600)).type).toBe('batch.completed');
    expect((await verifyWebhook(BODY, old, SECRET, 0)).type).toBe('batch.completed');
  });

  it.each(['', 'garbage', 't=abc,v1=00', 't=1700000000', 'v1=deadbeef'])('rejects the header %j', async (h) => {
    await expect(verifyWebhook(BODY, h, SECRET, 0)).rejects.toBeInstanceOf(WebhookVerificationError);
  });

  it('accepts when one of several v1 values matches', async () => {
    const [t, v1] = header().split(',');
    expect((await verifyWebhook(BODY, `${t},v1=${'0'.repeat(64)},${v1}`, SECRET)).type).toBe('batch.completed');
  });

  it('rejects a body that is not JSON, and an empty secret', async () => {
    await expect(verifyWebhook('nope', header('nope'), SECRET)).rejects.toThrow(/JSON/);
    await expect(verifyWebhook(BODY, header(), '')).rejects.toBeInstanceOf(WebhookVerificationError);
  });
});
