import assert from 'node:assert';
import {
  buildAutoTraderDiagnostics,
  classifyAutoTraderBlock,
  diagnosticsReconcile,
  publishAutoTraderDiagnostics,
  getAutoTraderDiagnostics
} from '../src/utils/autoTraderDiagnostics';

// Phase 1 prove: diagnostics counts reconcile (observed = eligible + blocked reasons)
// and each deterministic block reason maps to the intended category.

function allCategoriesPresent(): string[] {
  return [
    'missing_quote', 'missing_token', 'stale_quote', 'missing_ltp',
    'missing_bid_ask_depth', 'insufficient_executable_depth', 'missing_volume', 'missing_oi',
    'invalid_quantity', 'missing_lot_size', 'expired_discarded', 'quota',
    'capacity_open_position', 'portfolio_risk_governor', 'live_only_risk_gate',
    'strategy_filter', 'already_open', 'entry_in_flight', 'cooldown', 'other'
  ];
}

assert(allCategoriesPresent().length >= 20, 'all block categories enumerated');

function sampleReasonsFor(cat: string): string[] {
  switch (cat) {
    case 'missing_quote': return ['Verified Zerodha quote source is required.'];
    case 'missing_token': return ['Verified instrument token is missing.'];
    case 'stale_quote': return ['Verified quote is missing, future-dated, or stale.'];
    case 'missing_ltp': return ['Verified last price is missing or zero.'];
    case 'missing_bid_ask_depth': return ['Verified two-sided bid/ask depth is missing or malformed.'];
    case 'insufficient_executable_depth': return ['Executable depth 12 is below required quantity 75.', 'No full-quantity fill in verified depth.'];
    case 'missing_volume': return ['Verified market volume is missing or zero.'];
    case 'missing_oi': return ['Verified option open interest is missing or zero.'];
    case 'invalid_quantity': return ['Order quantity is not a positive whole-lot multiple.'];
    case 'missing_lot_size': return ['Verified instrument lot size is missing.'];
    case 'expired_discarded': return ['Expired'];
    case 'quota': return ['session quota of 5 trades reached'];
    case 'capacity_open_position': return ['combined Shadow capacity reached'];
    case 'portfolio_risk_governor': return ['Portfolio Risk Governor blocked entry; heat after trade 9.2%'];
    case 'strategy_filter': return ['User-selected Shadow strategy filter mismatch.'];
    case 'already_open': return ['Already open'];
    case 'entry_in_flight': return ['Entry pending'];
    case 'cooldown': return ['Cooldown'];
    case 'other': return ['A brand new unclassified message'];
    default: return [];
  }
}

for (const cat of allCategoriesPresent()) {
  for (const reason of sampleReasonsFor(cat)) {
    const got = classifyAutoTraderBlock(reason, 'SHADOW');
    assert.strictEqual(got, cat, `expected "${reason}" -> ${cat}, got ${got}`);
  }
}

// Live-only quality gate classification must only trigger in LIVE mode.
assert.strictEqual(
  classifyAutoTraderBlock('Live delta is below 0.20.', 'SHADOW'),
  'other',
  'delta gate is not a SHADOW block category'
);
assert.strictEqual(
  classifyAutoTraderBlock('Live delta is below 0.20.', 'LIVE'),
  'live_only_risk_gate',
  'delta gate is a Live-only block category in LIVE mode'
);

// Reconcile: observed == eligible + blocked, blocked == sum(blockedBy), executed <= eligible.
const blockedDefs = [
  { reason: 'Verified instrument token is missing.' },
  { reason: 'Verified option open interest is missing or zero.' },
  { reason: 'Verified last price is missing or zero.' },
  { reason: 'Expired' },
  { reason: 'Portfolio Risk Governor blocked entry; heat after trade 9.2%' },
  { reason: 'A brand new unclassified reason' }
];
const summary = buildAutoTraderDiagnostics({ mode: 'SHADOW', blocked: blockedDefs, eligibleCount: 4, executedCount: 2 });

assert.strictEqual(summary.observed, 10, 'observed = blocked(6) + eligible(4)');
assert.strictEqual(summary.blocked, 6, 'blocked = 6');
assert.strictEqual(summary.eligible, 4, 'eligible = 4');
assert.strictEqual(summary.executed, 2, 'executed = 2');
assert.strictEqual(diagnosticsReconcile(summary), true, 'summary reconciles');
assert.strictEqual(summary.blockedBy['missing_token'], 1);
assert.strictEqual(summary.blockedBy['missing_oi'], 1);
assert.strictEqual(summary.blockedBy['missing_ltp'], 1);
assert.strictEqual(summary.blockedBy['expired_discarded'], 1);
assert.strictEqual(summary.blockedBy['portfolio_risk_governor'], 1);
assert.strictEqual(summary.blockedBy['other'], 1);

// Single blocked candidate with zero eligible still reconciles.
const single = buildAutoTraderDiagnostics({ mode: 'SHADOW', blocked: [{ reason: 'Expired' }], eligibleCount: 0, executedCount: 0 });
assert.strictEqual(single.observed, 1);
assert.strictEqual(diagnosticsReconcile(single), true, 'single-blocked summary reconciles');

// Zero observations reconciles.
const empty = buildAutoTraderDiagnostics({ mode: 'SHADOW', blocked: [], eligibleCount: 0, executedCount: 0 });
assert.strictEqual(empty.observed, 0);
assert.strictEqual(diagnosticsReconcile(empty), true);

// Bounded single-slot publisher behaves like a scalar store (no unbounded growth).
publishAutoTraderDiagnostics(summary);
const readBack = getAutoTraderDiagnostics();
assert.ok(readBack, 'published summary is readable');
assert.strictEqual(readBack.observed, 10, 'read-back summary matches');

console.log('AutoTrader diagnostics (Phase 1) assertions passed.');
