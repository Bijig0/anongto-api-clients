import { expect, it, vi } from 'vitest';
import { AnonGTO } from '../src/index.js';

for (const [name, invoke] of [
  ['batch creation', (c: AnonGTO) => c.batches.create({requests:[{chart:'offline'}]})],
  ['key rotation', (c: AnonGTO) => c.rotateKey()],
  ['webhook rotation', (c: AnonGTO) => c.rollWebhookSecret()],
] as const) {
  it(name + ' does not replay a write after a 504', async () => {
    const fetch = vi.fn(async () => Response.json({error:{code:'timeout'}},{status:504}));
    const c = new AnonGTO({apiKey:'fixture', baseURL:'https://fixture.invalid', fetch});
    c.sleep = vi.fn(async () => {});
    await expect(invoke(c)).rejects.toMatchObject({status:504});
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(c.sleep).not.toHaveBeenCalled();
  });
}

it('retains retries for safe reads', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({error:{code:'timeout'}},{status:504}))
    .mockResolvedValueOnce(Response.json({batches:[]}));
  const c = new AnonGTO({apiKey:'fixture', baseURL:'https://fixture.invalid', fetch});
  c.sleep = async () => {};
  expect(await c.batches.list()).toEqual([]);
  expect(fetch).toHaveBeenCalledTimes(2);
});
