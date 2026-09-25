import assert from 'node:assert';
import {
  AUTO_TRADER_DISPOSITIONS,
  buildDispositionFunnel,
  classifyAutoTraderDisposition,
  dispositionFunnelReconcile,
  emptyDispositionFunnel,
  formatDispositionFunnelLine,
  type DispositionEntry
} from '../src/utils/autoTraderDisposition';

// Phase 1: normalized terminal disposition vocabulary + funnel reconciliation.
// Every scanned candidate must end with exactly one disposition; nothing is hidden.

assert.ok(AUTO_TRADER_DISPOSITIONS.includes('OPENED'), 'OPENED vocabulary present');
assert.ok(AUTO_TRADER_DISPOSITIONS.includes('MARKET_SESSION_CLOSED'), 'session-closed vocabulary present');
assert.ok(AUTO_TRADER_DISPOSITIONS.includes('DUPLICATE_EXISTING_POSITION'), 'duplicate vocabulary present');
assert.ok(AUTO_TRADER_DISPOSITIONS.includes('NOT_SELECTED_RANKING'), 'ranking vocabulary present');
assert.ok(AUTO_TRADER_DISPOSITIONS.includes('REJECTED_UNCLASSIFIED'), 'catch-all present so nothing is hidden');

const cases: Array<[string, string]> = [
  ['Already open', 'DUPLICATE_EXISTING_POSITION'],
  ['Entry pending', 'REJECTED_EXECUTION'],
  ['Cooldown', 'REJECTED_COOLDOWN'],
  ['Expired', 'REJECTED_EXPIRED'],
  ['Signal lifecycle ineligible', 'REJECTED_LIFECYCLE'],
  ['Verified quote is missing, future-dated, or stale', 'REJECTED_STALE'],
  ['Executable depth 12 is below required quantity 75.', 'REJECTED_LIQUIDITY'],
  ['Bid-ask spread (9.2%) exceeds SHADOW limit of 8%.', 'REJECTED_LIQUIDITY'],
  ['Verified option open interest is missing or zero.', 'REJECTED_QUOTE'],
  ['Outside US regular trading hours (09:30–16:00 ET).', 'MARKET_SESSION_CLOSED'],
  ['Market open 15m discovery window (09:30–09:45 ET): waiting for opening range to form (non-ORB strategy restricted).', 'REJECTED_POLICY'],
  ['User-selected Shadow strategy filter mismatch.', 'REJECTED_POLICY'],
  ['Portfolio Risk Governor blocked entry; heat after trade 9.2%', 'REJECTED_RISK'],
  ['combined Shadow capacity reached', 'REJECTED_CAPACITY'],
  ['Brain lifecycle policy blocked entry', 'REJECTED_BRAIN'],
  ['Entry preparation failed', 'REJECTED_EXECUTION'],
  ['a brand new reason with no keyword', 'REJECTED_UNCLASSIFIED'],
  ['', 'REJECTED_UNCLASSIFIED']
];

for (const [reason, expected] of cases) {
  const got = classifyAutoTraderDisposition(reason);
  assert.strictEqual(got, expected, `"${reason}" should map to ${expected}, got ${got}`);
}

// Empty funnel reconciles and has every key present/zeroed.
const empty = emptyDispositionFunnel();
assert.strictEqual(dispositionFunnelReconcile(empty), true, 'empty funnel reconciles');
assert.strictEqual(Object.keys(empty.byDisposition).length, AUTO_TRADER_DISPOSITIONS.length, 'all disposition keys zero-defaulted');

const entries: DispositionEntry[] = [
  { symbol: 'SPY', disposition: 'OPENED', reason: 'opened', stage: 'execution' },
  { symbol: 'QQQ', disposition: 'REJECTED_STALE', reason: 'stale quote', stage: 'gate' },
  { symbol: 'IWM', disposition: 'REJECTED_COOLDOWN', reason: 'Cooldown', stage: 'gate' },
  { symbol: 'DIA', disposition: 'NOT_SELECTED_RANKING', reason: 'eligible but not ranked', stage: 'ranking' },
  { symbol: 'XLK', disposition: 'REJECTED_CAPACITY', reason: 'capacity reached', stage: 'capacity' },
  { symbol: 'XLF', disposition: 'REJECTED_RISK', reason: 'Portfolio Risk Governor blocked entry', stage: 'execution' }
];

const funnel = buildDispositionFunnel({ scanned: 6, eligible: 4, selected: 2, attempted: 2, entries });
assert.strictEqual(funnel.scanned, 6);
assert.strictEqual(funnel.eligible, 4);
assert.strictEqual(funnel.selected, 2);
assert.strictEqual(funnel.attempted, 2);
assert.strictEqual(funnel.opened, 1, 'one OPENED');
assert.strictEqual(funnel.byDisposition['OPENED'], 1);
assert.strictEqual(funnel.byDisposition['REJECTED_STALE'], 1);
assert.strictEqual(dispositionFunnelReconcile(funnel), true, 'funnel reconciles');
assert.strictEqual(funnel.rejections.length, 5, 'OPENED excluded from rejection list');

// Reconciliation must fail when a candidate goes missing (silent filtering).
const missing = buildDispositionFunnel({
  scanned: 6, eligible: 4, selected: 2, attempted: 2,
  entries: entries.slice(0, 5)
});
assert.strictEqual(dispositionFunnelReconcile(missing), false, 'a missing disposition fails reconcile');

// Stage monotonicity is enforced (opened cannot exceed attempted).
const bad = buildDispositionFunnel({
  scanned: 1, eligible: 1, selected: 1, attempted: 0,
  entries: [{ symbol: 'SPY', disposition: 'OPENED', reason: 'opened', stage: 'execution' }]
});
assert.strictEqual(dispositionFunnelReconcile(bad), false, 'opened > attempted fails reconcile');

const line = formatDispositionFunnelLine(funnel);
assert.ok(line.includes('scanned 6 → eligible 4 → selected 2 → attempted 2 → opened 1'), line);
assert.ok(line.includes('blocked:'), 'line lists aggregate blocks');

console.log('AutoTrader disposition (Phase 1) assertions passed.');
