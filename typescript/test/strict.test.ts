import { describe, expect, it } from 'vitest';
import { AnonGTO, type StrictSolveRequest } from '../src/index.js';

const shapes: StrictSolveRequest[] = [
  { table: { seats: 2, stack_bb: 40, rake: null }, streets: { preflop: [{ seat: 'SB', type: 'raise', to_bb: 2 }] } },
  {
    board: ['Jh', '9s', '4d'], pot_bb: 5.5,
    players: [
      { seat: 'BB', stack_bb: 97.5, range: { text: '22-99, A2s+' } },
      { seat: 'BTN', stack_bb: 97.5, range: { text: '22+, A2s+, KTo+' } },
    ],
  },
];

// This assertion must keep failing compilation if the strict type is widened.
// @ts-expect-error The legacy chart shape is not a strict request.
const rejected: StrictSolveRequest = { chart: 'old', board: 'Jh9s4d' };
void rejected;

describe('strict v1', () => {
  it.each(shapes)('preserves the request and typed response', async body => {
    const client = new AnonGTO({
      baseURL: 'https://fixture.invalid', apiKey: 'test',
      fetch: async (url, init) => {
        expect(url).toBe('https://fixture.invalid/v1/solve');
        expect(init.method).toBe('POST');
        expect(JSON.parse(String(init.body))).toEqual(body);
        return Response.json({
          id: 'slv_00000000000000000000', street: 'flop', to_act: 'BB', pot_bb: 5.5, to_call_bb: 0,
          actions: [{ type: 'check', label: 'Check', frequency: 1 }],
        });
      },
    });
    const answer = await client.solveStrict(body);
    expect(answer.actions[0]?.label).toBe('Check');
  });
});
