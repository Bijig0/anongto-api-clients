/**
 * A preflop trainer question: deal a random hand in a random spot from our 6-max chart, ask what to do, and grade the
 * answer against the chart's strategy and EVs.
 *
 *   npm install anongto
 *   ANONGTO_API_KEY=agto_... npx tsx preflop-trainer.ts       (or: node preflop-trainer.ts on Node 22.18+)
 */
import { createInterface } from 'node:readline/promises';
import { AnonGTO, AnonGTOError, type ChartSolveResponse } from 'anongto';

const CHART = '6m-nl500-o2_5-d100';
// spots as preflop lines: [] is UTG first in; naming a seat folds every seat before it
const SPOTS: Array<{ line: string[]; say: string }> = [
  { line: [], say: 'You are UTG, first to act.' },
  { line: ['CO fold'], say: 'It folds to you on the BTN.' },
  { line: ['BTN fold'], say: 'It folds to you in the SB.' },
  { line: ['BTN raise 2.5', 'SB fold'], say: 'The BTN opens to 2.5 bb and the SB folds. You are in the BB.' },
  { line: ['CO raise 2.5'], say: 'The CO opens to 2.5 bb. You are on the BTN.' },
  { line: ['BTN raise 2.5', 'SB fold', 'BB raise 11'], say: 'You open the BTN to 2.5 bb and the BB 3-bets to 11 bb.' },
];
const RANKS = 'AKQJT98765432';

/** a random hand class, roughly weighted like real deals (offsuit 3x as often as suited) */
function randomClass(): string {
  const a = Math.floor(Math.random() * 13);
  const b = Math.floor(Math.random() * 13);
  if (a === b) return RANKS[a]! + RANKS[a]!;
  const [hi, lo] = a < b ? [a, b] : [b, a];
  return RANKS[hi]! + RANKS[lo]! + (Math.random() < 0.25 ? 's' : 'o');
}

const client = new AnonGTO();
const rl = createInterface({ input: process.stdin, output: process.stdout });

try {
  const spot = SPOTS[Math.floor(Math.random() * SPOTS.length)]!;
  const answer: ChartSolveResponse = await client.solve({ chart: CHART, preflop: spot.line, detail: 'classes' });

  // deal a hand that is in this player's range here
  let hand = randomClass();
  for (let i = 0; i < 200 && !(answer.hands?.[hand]?.weight ?? 0); i++) hand = randomClass();
  const info = answer.hands?.[hand];
  if (!info) throw new Error('no hand classes in the answer');

  const options = answer.actions.map((a) => a.action);
  console.log(`\n${spot.say}\nYou hold ${hand}. ${answer.pot_bb} bb in the pot, ${answer.to_call_bb} bb to call.`);
  options.forEach((o, i) => console.log(`  ${i + 1}. ${o}`));
  const chosen = options[Number(await rl.question('Your play (number): ')) - 1];
  if (!chosen) throw new Error('not one of the options');

  const freq = info.strategy[chosen] ?? 0;
  const [bestAction] = Object.entries(info.strategy).sort((x, y) => y[1] - x[1])[0]!;
  console.log(`\nThe chart plays ${hand} here:`);
  for (const [a, f] of Object.entries(info.strategy)) if (f > 0.005) console.log(`  ${a.padEnd(14)} ${(f * 100).toFixed(0)}%`);
  console.log(`  hand EV ${info.ev_bb ?? 'n/a'} bb`);
  if (freq >= 0.5) console.log(`Correct: ${chosen} is the main play.`);
  else if (freq > 0.05) console.log(`Fine: ${chosen} is a mixed play (${(freq * 100).toFixed(0)}%); the main one is ${bestAction}.`);
  else console.log(`Mistake: the chart almost never plays ${chosen} here; it plays ${bestAction}.`);
} catch (e) {
  if (e instanceof AnonGTOError) console.error(`API error ${e.status ?? ''} ${e.code}: ${e.message}`);
  else console.error(e);
  process.exitCode = 1;
} finally {
  rl.close();
}
