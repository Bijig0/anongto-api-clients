/** Compact text summaries of API answers, for a model to read before (or instead of) the JSON. */
import type { AccountResponse, Batch, BatchResult, Chart, QuotaInfo, SolveResponse } from 'anongto';

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const bb = (x: number | null | undefined) => (x === null || x === undefined ? 'n/a' : `${Math.round(x * 100) / 100}`);

function strategyLine(s: Record<string, number>): string {
  return Object.entries(s)
    .filter(([, f]) => f >= 0.005)
    .sort((a, b) => b[1] - a[1])
    .map(([a, f]) => `${a} ${pct(f)}`)
    .join(', ');
}

export function solveSummary(a: SolveResponse, quota: QuotaInfo | null, focus?: string[]): string {
  const lines: string[] = [];
  if (a.mode === 'chart') {
    lines.push(`chart ${a.chart} · preflop: ${a.preflop.join(', ') || '(first decision)'}${a.positions ? ` · OOP ${a.positions.oop}, IP ${a.positions.ip}` : ''} · source ${a.source}`);
  }
  lines.push(
    `${a.street}${a.board ? ` ${a.board}` : ''} · ${a.to_act} to act · pot ${bb(a.pot_bb)} bb · to call ${bb(a.to_call_bb)} bb · range EV ${bb(a.ev_bb)} bb`,
  );
  const w = Math.max(...a.actions.map((x) => x.action.length), 6);
  for (const x of a.actions) lines.push(`  ${x.action.padEnd(w)}  ${pct(x.frequency).padStart(6)}  EV ${bb(x.ev_bb)}`);
  if (a.hands) {
    const names = focus?.length ? focus : [];
    for (const h of names) {
      const s = a.hands[h];
      lines.push(s ? `  ${h}: weight ${bb(s.weight)}, EV ${bb(s.ev_bb)} bb · ${strategyLine(s.strategy)}` : `  ${h}: not in the range here (or not a key of this detail level)`);
    }
    if (!names.length) lines.push(`  (${Object.keys(a.hands).length} hands with per-hand strategy in the JSON)`);
  }
  const tail: string[] = [];
  if (a.accuracy_pct_pot !== undefined && a.accuracy_pct_pot !== null) tail.push(`accuracy ${a.accuracy_pct_pot}% of pot`);
  if (a.stopped_by) tail.push(`stopped by ${a.stopped_by}`);
  if (a.timing) tail.push(`server ${a.timing.server_ms} ms`);
  if (quota?.limit != null) tail.push(`quota ${quota.remaining} of ${quota.limit} left today`);
  if (tail.length) lines.push(tail.join(' · '));
  if (a.mode === 'chart' && a.notes?.length) lines.push(`notes: ${a.notes.join('; ')}`);
  return lines.join('\n');
}

export function chartsSummary(charts: Chart[]): string {
  if (!charts.length) return 'No charts are listed right now.';
  return charts
    .map((c) => `${c.id}: ${c.table}, ${c.depth_bb} bb, ${c.rake} rake, ${c.open} opens · seats ${c.seats.join(' ')} · ${c.flop_lines?.length ?? 0} preflop lines with stored flops`)
    .join('\n');
}

export function accountSummary(a: AccountResponse): string {
  const l = a.limits;
  return [
    `key ${a.key.prefix}… (${a.key.name}) · ${a.key.tier_label} tier${a.key.expires_at ? ` · expires ${a.key.expires_at}` : ''}`,
    `today: ${a.usage.today.used} of ${a.usage.today.limit} used (resets ${a.usage.today.resets_at})${a.usage.total ? ` · lifetime ${a.usage.total.used} of ${a.usage.total.limit}` : ''}`,
    `limits: ${l.per_day}/day, ${l.per_min}/min, ${l.concurrency} at a time, batches up to ${l.batch_max_items} items, webhooks ${l.webhooks ? 'yes' : 'no'}`,
  ].join('\n');
}

export function batchSummary(b: Batch): string {
  return [
    `batch ${b.id} · ${b.status} · ${b.done} done, ${b.failed} failed, ${b.pending} pending of ${b.total}`,
    `created ${b.created_at}${b.started_at ? ` · started ${b.started_at}` : ''}${b.finished_at ? ` · finished ${b.finished_at}` : ''}`,
    ...(b.webhook_url ? [`webhook ${b.webhook_url}: ${b.webhook_status ?? 'not sent yet'}`] : []),
    ...(b.metadata ? [`metadata ${JSON.stringify(b.metadata)}`] : []),
  ].join('\n');
}

export function resultLine(r: BatchResult): string {
  if (r.status === 'done') {
    const a = r.response;
    return `#${r.index} done: ${a.street}${a.board ? ` ${a.board}` : ''}, ${a.to_act} to act, EV ${bb(a.ev_bb)} · ${a.actions.map((x) => `${x.action} ${pct(x.frequency)}`).join(', ')}`;
  }
  if (r.status === 'failed') return `#${r.index} failed (${r.http_status}) ${r.error?.code}: ${r.error?.message}`;
  return `#${r.index} ${r.status}`;
}
