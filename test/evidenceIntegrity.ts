import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isLegacySyntheticSeedOutcome } from '../server/tradeEvidenceStore';
import { deriveEvidenceDimensions } from '../src/utils/evidenceDimensions';
import { filterOutcomesByEvidenceContext, type EmpiricalTradeOutcome } from '../src/utils/probabilityCalibrator';
import { isVerifiedReplayQuote } from '../src/utils/opportunityReplay';
import { nonForwardProvenanceReason, isForwardLearningEligible, evidenceBookOf, isLiteBookEvidence } from '../src/utils/forwardEvidenceGuard';

const evidenceStore = fs.readFileSync('server/tradeEvidenceStore.ts', 'utf8');
const memorySnapshot = fs.readFileSync('server/quantMemorySnapshot.ts', 'utf8');
const quantMemory = fs.readFileSync('src/utils/quantMemory.ts', 'utf8');
const positionManager = fs.readFileSync('src/hooks/usePositionManager.ts', 'utf8');
const backtestGenerator = fs.readFileSync('scripts/generateRealHistoricalEvidence.ts', 'utf8');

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
  grossPnlUSD: 150, netPnlUSD: 120, rMultiple: 1, costsUSD: 30, result: 'WIN', timestampMs: Date.now(),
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

// ---------------------------------------------------------------------------
// BACKTEST / REPLAY hard boundary: explicit non-forward provenance must be
// detectable and must never be eligible for forward learning, even when the
// record otherwise carries complete, fresh, depth-backed proof.
// ---------------------------------------------------------------------------
const T = Date.now();
const forwardOutcome: EmpiricalTradeOutcome = {
  id: 'forward-1', strategyVersion: 'ORB_BREAKOUT_V1', symbol: 'SPY', category: 'EQUITY_INTRADAY',
  marketRegime: 'BULLISH_TREND', timeBucket: 'OPENING_ORB',
  entryPrice: 100, exitPrice: 101, quantity: 10, grossPnlUSD: 10, netPnlUSD: 9, rMultiple: 1, costsUSD: 1,
  result: 'WIN', timestampMs: T,
  tradingMode: 'SHADOW', isExecutionVerified: 1, quoteSource: 'ALPACA_LIVE', depthAvailable: 1,
  executionQuality: 'VERIFIED_SHADOW', origin: 'AUTO',
  evidenceProof: {
    direction: 'BUY', openedAtMs: T - 1000, instrumentToken: 123, exitInstrumentToken: 123, lotSizeAtEntry: 1,
    bidPriceAtEntry: 99.9, askPriceAtEntry: 100, executableDepthAtEntry: 10,
    bidPriceAtExit: 101, askPriceAtExit: 101.1, executableDepthAtExit: 10,
    entryQuoteTimestampMs: T - 1500, exitQuoteTimestampMs: T - 500
  }
} as EmpiricalTradeOutcome;

assert.equal(isForwardLearningEligible(forwardOutcome), true, 'a genuine forward AUTO Shadow outcome stays eligible');
assert.equal(isForwardLearningEligible({ ...forwardOutcome, origin: 'BACKTEST_WALKFORWARD_LTP' as any }), false, 'a backtest origin is never forward-learning eligible');
assert.equal(isForwardLearningEligible({ ...forwardOutcome, quoteSource: 'ZERODHA_KITE_LIVE' }), false, 'a legacy non-live quote source is never forward-learning eligible');
assert.equal(isForwardLearningEligible({ ...forwardOutcome, datasetTier: 'DATASET_SYNTHETIC_RESEARCH' } as any), false, 'synthetic dataset tiers are never forward-learning eligible');
assert.equal(isForwardLearningEligible({ ...forwardOutcome, executionMode: 'BACKTEST' } as any), false, 'BACKTEST execution mode is never forward-learning eligible');
assert.ok(nonForwardProvenanceReason({ provenance: 'HISTORICAL' }), 'explicit HISTORICAL provenance is detected');
assert.ok(nonForwardProvenanceReason({ id: 'real-bt-SETUP-1' }), 'generator backtest ids are detected');
assert.equal(nonForwardProvenanceReason({ origin: 'AUTO', quoteSource: 'ALPACA_LIVE', id: 'normal' }), null, 'a plain forward record is not flagged');

// Evidence BOOK tag: FULL vs LITE must be explicit and must never conflate.
assert.equal(evidenceBookOf({ book: 'LITE' }), 'LITE', 'an explicit LITE book tag is LITE');
assert.equal(evidenceBookOf({ decisionPolicy: 'LITE_V1' }), 'LITE', 'a LITE decision policy implies the LITE book');
assert.equal(evidenceBookOf({}), 'FULL', 'unmarked evidence defaults to the FULL book');
assert.equal(isLiteBookEvidence({ book: 'LITE' }), true, 'LITE book evidence is identifiable');
assert.equal(isLiteBookEvidence({ book: 'FULL' }), false, 'FULL book evidence is not LITE');
assert.match(evidenceStore, /book TEXT DEFAULT 'FULL'/, 'the empirical store must persist a FULL/LITE book tag');
assert.match(evidenceStore, /LITE-book evidence stored as research only/, 'LITE-book rows must be forced untrusted for FULL learning');

assert.ok(evidenceStore.includes('nonForwardProvenanceReason'), 'the empirical store must reject explicit non-forward provenance at ingest');
assert.ok(memorySnapshot.includes('nonForwardProvenanceReason'), 'seed hydration must reject explicit non-forward provenance');
assert.doesNotMatch(backtestGenerator, /path\.join\(dataDir,\s*'trade_evidence\.sqlite'\)/, 'the backtest generator must never target the trusted empirical DB');
assert.doesNotMatch(backtestGenerator, /path\.join\(dataDir,\s*'seed_empirical_memory\.json'\)/, 'the backtest generator must never target the trusted seed file');
assert.match(backtestGenerator, /backtest_research\.sqlite/, 'the backtest generator writes to a research-only DB');
assert.match(backtestGenerator, /backtest_research_outcomes\.json/, 'the backtest generator writes to a research-only outcomes file');

console.log('Evidence integrity: forward-learning boundary + dimensions verified.');
