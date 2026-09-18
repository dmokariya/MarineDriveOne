import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isLegacySyntheticSeedOutcome } from '../server/tradeEvidenceStore';
import { deriveEvidenceDimensions } from '../src/utils/evidenceDimensions';
import { filterOutcomesByEvidenceContext, type EmpiricalTradeOutcome } from '../src/utils/probabilityCalibrator';
import { isVerifiedReplayQuote } from '../src/utils/opportunityReplay';

const evidenceStore = fs.readFileSync('server/tradeEvidenceStore.ts', 'utf8');
const memorySnapshot = fs.readFileSync('server/quantMemorySnapshot.ts', 'utf8');
const quantMemory = fs.readFileSync('src/utils/quantMemory.ts', 'utf8');
const positionManager = fs.readFileSync('src/hooks/usePositionManager.ts', 'utf8');

assert.deepEqual(
  deriveEvidenceDimensions({ symbol: 'SPY260827C00512000', exchange: 'CBOE', direction: 'BUY', expiryDate: '2026-08-27' }),
  { underlying: 'SPY', instrumentType: 'OPTION', optionType: 'CE', positionSide: 'LONG', expiryClass: 'MONTHLY' },
  'Option evidence dimensions must remain independently identifiable.'
);
assert.deepEqual(
  deriveEvidenceDimensions({ symbol: 'AAPL', exchange: 'NASDAQ', direction: 'SELL' }),
  { underlying: 'AAPL', instrumentType: 'EQUITY', optionType: 'NA', positionSide: 'SHORT', expiryClass: 'NA' },
  'Equity evidence dimensions must remain independently identifiable.'
);
for (const column of ['underlying', 'instrument_type', 'option_type', 'position_side', 'expiry_class']) {
  assert.ok(evidenceStore.includes(`${column} TEXT DEFAULT 'UNKNOWN'`), `Missing SQLite evidence dimension: ${column}`);
}

const baseOutcome = {
  id: 'dimension-test', strategyVersion: 'OPTION_MOMENTUM_V1', symbol: 'SPY260827C00512000', category: 'INDEX_FNO',
  marketRegime: 'BULLISH_TREND', timeBucket: 'OPENING_ORB', entryPrice: 100, exitPrice: 110, quantity: 15,
  grossPnlINR: 150, netPnlINR: 120, rMultiple: 1, costsINR: 30, result: 'WIN', timestampMs: Date.now(),
  underlying: 'SPY', instrumentType: 'OPTION', positionSide: 'LONG', expiryClass: 'WEEKLY'
} as EmpiricalTradeOutcome;
const dimensionPool = [
  { ...baseOutcome, id: 'pe-weekly', optionType: 'PE' as const },
  { ...baseOutcome, id: 'ce-weekly', optionType: 'CE' as const },
  { ...baseOutcome, id: 'pe-monthly', optionType: 'PE' as const, expiryClass: 'MONTHLY' as const }
];
assert.deepEqual(
  filterOutcomesByEvidenceContext(dimensionPool, { underlying: 'SPY', optionType: 'PE', positionSide: 'LONG', expiryClass: 'WEEKLY' }).map(o => o.id),
  ['pe-weekly'],
  'Calibration must not mix CE/PE or weekly/monthly evidence.'
);

assert.match(
  evidenceStore,
  /DELETE FROM empirical_trade_outcomes[\s\S]*id LIKE 'HIST-%'[\s\S]*broker_order_id LIKE 'HIST_%'/,
  'Known built-in synthetic evidence must be removed from existing databases.'
);
assert.equal(
  isLegacySyntheticSeedOutcome({ id: 'HIST-BULL-BRK-W-1', brokerOrderId: 'HIST_BRK_1' }),
  true,
  'The known built-in synthetic baseline must be rejected behaviorally.'
);
assert.equal(
  isLegacySyntheticSeedOutcome({ id: 'journal-shadow-real-1', brokerOrderId: 'SHADOW-REAL-1' }),
  false,
  'A genuine non-baseline outcome must not be caught by the narrow cleanup rule.'
);
assert.doesNotMatch(
  evidenceStore,
  /Prepopulating baseline empirical regime research records/,
  'Startup must not insert fabricated verified evidence.'
);
assert.match(
  evidenceStore,
  /Legacy synthetic baseline cannot enter empirical learning/,
  'Durable hydration must not reinsert the legacy synthetic baseline.'
);
assert.match(
  memorySnapshot,
  /let calibratedWinRateAvg = 0;/,
  'No-evidence memory status must report zero rather than an invented win rate.'
);
assert.doesNotMatch(
  quantMemory,
  /marketDepthTop5Ratio:\s*1\.25|executionLatencyMs:\s*95|entryPrice \* 0\.998|entryPrice \* 1\.002/,
  'Closed-trade processing must not invent microstructure evidence.'
);
assert.doesNotMatch(
  positionManager,
  /winProbabilityPct:\s*signal\.winProbabilityPct\s*\|\|\s*(80|88)/,
  'Position creation must not invent an optimistic win probability when the signal has none.'
);

const replayNow = Date.now();
assert.equal(
  isVerifiedReplayQuote(
    { lastPrice: 125, timestampMs: replayNow - 1_000, isLtpAvailable: true },
    { source: 'ALPACA_LIVE', receivedAtMs: replayNow }
  ),
  true,
  'Fresh Zerodha quotes must remain eligible for replay observation.'
);
assert.equal(
  isVerifiedReplayQuote(
    { lastPrice: 125, timestampMs: replayNow - 1_000, isLtpAvailable: true },
    { source: 'FALLBACK', receivedAtMs: replayNow }
  ),
  false,
  'Fallback quotes must not update counterfactual learning.'
);
assert.equal(
  isVerifiedReplayQuote(
    { lastPrice: 125, timestampMs: replayNow - 20_000, isLtpAvailable: true },
    { source: 'ALPACA_LIVE', receivedAtMs: replayNow }
  ),
  false,
  'Stale Zerodha quotes must not update counterfactual learning.'
);
assert.ok(
  positionManager.includes('signalId: signal.id') &&
    positionManager.includes('const decisionId = `DEC_${Date.now()}`') &&
    positionManager.includes('decisionId,') &&
    quantMemory.includes('signalId: pos.signalId') &&
    quantMemory.includes('decisionId: pos.decisionId'),
  'Signal and decision identifiers must remain linked from execution through the empirical outcome.'
);

console.log('Evidence integrity: 20 tests passed, 0 failed, 0 skipped.');
