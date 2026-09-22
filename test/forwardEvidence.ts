// test/forwardEvidence.ts
// GGMD-045: forward-evidence research. Verified-only input, honest
// insufficient-data states, research-only flags, and no execution call sites.
import assert from 'node:assert/strict';
import {
  buildForwardEvidenceReport,
  classifyTrendAlignment,
  computeExecutionQualityEvidence,
  computeStrategyDeterioration,
  FORWARD_EVIDENCE_VERSION
} from '../src/utils/forwardEvidence.js';
import type { EmpiricalTradeOutcome } from '../src/utils/probabilityCalibrator.js';

const BASE_MS = Date.now() - 60_000;

function makeOutcome(overrides: Partial<EmpiricalTradeOutcome> = {}): EmpiricalTradeOutcome {
  const merged: EmpiricalTradeOutcome = {
    id: 'o-' + Math.floor(Math.random() * 1_000_000_000),
    strategyVersion: 'ORB_BREAKOUT_V1',
    symbol: 'SPY',
    category: 'INDEX_FNO',
    marketRegime: 'BULLISH_TREND',
    timeBucket: 'OPENING_ORB',
    entryPrice: 100,
    exitPrice: 101,
    quantity: 75,
    grossPnlUSD: 75,
    netPnlUSD: 75,
    rMultiple: 1,
    costsUSD: 0,
    result: 'WIN',
    timestampMs: BASE_MS,
    tradingMode: 'SHADOW',
    isExecutionVerified: true,
    quoteSource: 'ALPACA_LIVE',
    executionQuality: 'VERIFIED_SHADOW',
    origin: 'AUTO',
    evidenceProof: {
      direction: 'BUY',
      openedAtMs: BASE_MS,
      instrumentToken: 'TOKEN',
      exitInstrumentToken: 'TOKEN',
      lotSizeAtEntry: 75,
      bidPriceAtEntry: 99.9,
      askPriceAtEntry: 100,
      executableDepthAtEntry: 75,
      bidPriceAtExit: 101,
      askPriceAtExit: 101.1,
      executableDepthAtExit: 75,
      entryQuoteTimestampMs: BASE_MS,
      exitQuoteTimestampMs: BASE_MS
    },
    ...overrides
  };
  const suppliedProof = (overrides.evidenceProof || {}) as NonNullable<EmpiricalTradeOutcome['evidenceProof']>;
  const ts = merged.timestampMs;
  merged.evidenceProof = {
    ...merged.evidenceProof!,
    ...suppliedProof,
    openedAtMs: suppliedProof.openedAtMs ?? ts,
    entryQuoteTimestampMs: suppliedProof.entryQuoteTimestampMs ?? ts,
    exitQuoteTimestampMs: suppliedProof.exitQuoteTimestampMs ?? ts
  };
  return merged;
}

// Trend alignment classification.
assert.equal(classifyTrendAlignment(makeOutcome({ marketRegime: 'BULLISH_TREND', evidenceProof: { direction: 'BUY' } as any })), 'ALIGNED');
assert.equal(classifyTrendAlignment(makeOutcome({ marketRegime: 'BULLISH_TREND', evidenceProof: { direction: 'SELL' } as any })), 'COUNTER_TREND');
assert.equal(classifyTrendAlignment(makeOutcome({ marketRegime: 'BEARISH_TREND', evidenceProof: { direction: 'SELL' } as any })), 'ALIGNED');
assert.equal(classifyTrendAlignment(makeOutcome({ marketRegime: 'CHOPPY_SIDEWAYS' })), 'NEUTRAL');
assert.equal(classifyTrendAlignment(makeOutcome({ marketRegime: 'UNKNOWN' })), 'UNKNOWN');

// Empty input: explicit empty states, never fabricated.
const empty = buildForwardEvidenceReport([]);
assert.equal(empty.trustedN, 0);
assert.equal(empty.trendAlignment.length, 0);
assert.equal(empty.executionQuality.hasEnoughData, false);
assert.equal(empty.executionQuality.avgSlippagePct, null);
assert.equal(empty.strategyDeterioration.length, 0);
assert.equal(empty.researchOnly, true);
assert.equal(empty.mayAlterTrading, false);
assert.equal(empty.version, FORWARD_EVIDENCE_VERSION);

// Execution quality derives slippage/spread only from real fills.
const execQuality = computeExecutionQualityEvidence([makeOutcome(), makeOutcome(), makeOutcome(), makeOutcome(), makeOutcome()]);
assert.equal(execQuality.sampledN, 5);
assert.equal(execQuality.hasEnoughData, true);
assert.ok((execQuality.avgSpreadPct || 0) > 0, 'spread is measured from bid/ask');

// Strategy deterioration splits older vs recent history.
const older = Array.from({ length: 10 }, (_, i) => makeOutcome({ rMultiple: 2, netPnlUSD: 150, result: 'WIN', timestampMs: BASE_MS - (20 - i) * 60_000 }));
const recent = Array.from({ length: 10 }, (_, i) => makeOutcome({ rMultiple: -1, netPnlUSD: -75, result: 'LOSS', timestampMs: BASE_MS - (10 - i) * 60_000 }));
const deterioration = computeStrategyDeterioration([...older, ...recent]);
assert.equal(deterioration.length, 1);
assert.equal(deterioration[0].olderN, 10);
assert.equal(deterioration[0].recentN, 10);
assert.ok((deterioration[0].olderExpectancy || 0) > 0);
assert.ok((deterioration[0].recentExpectancy || 0) < 0);
assert.equal(deterioration[0].deteriorated, true);

// Below the minimum sample, no deterioration row is produced.
const small = computeStrategyDeterioration([makeOutcome(), makeOutcome()]);
assert.equal(small.length, 0);

// Report consumes only trusted outcomes; untrusted ones are excluded.
const trusted = makeOutcome();
const untrusted = makeOutcome({ quoteSource: 'DEMO', isExecutionVerified: false });
const report = buildForwardEvidenceReport([trusted, untrusted]);
assert.equal(report.trustedN, 1);

console.log('forward evidence (GGMD-045) tests passed');
