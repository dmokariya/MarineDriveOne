// The LEARNING gate (`hasCompleteShadowEvidenceProof` / `isTrustedLearningOutcome`)
// must use the same option depth units as the execution gate: Alpaca option depth
// is in CONTRACTS while `quantity` is canonical SHARES (100 per contract). A
// genuinely-filled 1-contract (100-share) order on a thin book must be trusted,
// while a genuinely under-filled order must still be rejected.

import assert from 'node:assert/strict';
import { hasCompleteShadowEvidenceProof, isTrustedLearningOutcome } from '../src/utils/shadowEvidence.js';
import type { EmpiricalTradeOutcome } from '../src/utils/probabilityCalibrator.js';

const T = Date.parse('2026-10-02T14:00:00.000Z');

function optionOutcome(overrides: Partial<EmpiricalTradeOutcome> = {}, proofOverrides: Record<string, unknown> = {}): EmpiricalTradeOutcome {
  const base: EmpiricalTradeOutcome = {
    id: 'learn-opt-1',
    tradingMode: 'SHADOW',
    isExecutionVerified: true,
    quoteSource: 'ALPACA_LIVE',
    depthAvailable: true,
    executionQuality: 'VERIFIED_SHADOW',
    strategyVersion: 'SHADOW_EXPLORATION_V1',
    symbol: 'QQQ261030P00749000',
    category: 'STOCK_FNO',
    marketRegime: 'BULLISH_TREND',
    timeBucket: 'MIDDAY_CONSOLIDATION',
    origin: 'AUTO',
    entryPrice: 15.01,
    exitPrice: 14.0,
    quantity: 100,
    grossPnlUSD: -100,
    netPnlUSD: -105,
    rMultiple: -1,
    costsUSD: 5,
    result: 'LOSS',
    timestampMs: T,
    evidenceProof: {
      direction: 'BUY',
      openedAtMs: T - 60_000,
      instrumentToken: 'QQQ261030P00749000',
      exitInstrumentToken: 'QQQ261030P00749000',
      lotSizeAtEntry: 100,
      bidPriceAtEntry: 14.99,
      askPriceAtEntry: 15.01,
      bidPriceAtExit: 14.0,
      askPriceAtExit: 14.02,
      executableDepthAtEntry: 1900,
      executableDepthAtExit: 1900,
      entryQuoteTimestampMs: T - 60_000,
      exitQuoteTimestampMs: T,
      entryDepth: [{ price: 15.01, quantity: 19 }], // 19 contracts = 1900 shares
      exitDepth: [{ price: 14.0, quantity: 19 }],
      ...proofOverrides
    }
  } as EmpiricalTradeOutcome;
  return { ...base, ...overrides, evidenceProof: { ...(base.evidenceProof as object), ...proofOverrides } } as EmpiricalTradeOutcome;
}

// 1. A 1-contract (100-share) order on a 19-contract book is a genuine fill and
//    must be trusted for learning.
const thin = optionOutcome();
assert.equal(hasCompleteShadowEvidenceProof(thin), true, '19-contract option depth must satisfy a 100-share order');
assert.equal(isTrustedLearningOutcome(thin), true, 'genuine thin-depth option fill must be trusted');

// 2. Genuine insufficiency still fails: a 200-share order cannot fill on 1
//    contract (100 shares) of depth.
const tooBig = optionOutcome(
  { quantity: 200, entryPrice: 15.01, exitPrice: 14.0 },
  { entryDepth: [{ price: 15.01, quantity: 1 }], exitDepth: [{ price: 14.0, quantity: 1 }], executableDepthAtEntry: 100, executableDepthAtExit: 100 }
);
assert.equal(hasCompleteShadowEvidenceProof(tooBig), false, '200-share order must not fill on 1 contract of depth');

// 3. Equities (lot 1) are unchanged: depth is shares, no scaling.
const equity: EmpiricalTradeOutcome = {
  ...(optionOutcome() as object),
  id: 'learn-eq-1',
  symbol: 'AAPL',
  category: 'EQUITY_INTRADAY',
  entryPrice: 10,
  exitPrice: 11,
  quantity: 50,
  evidenceProof: {
    direction: 'BUY',
    openedAtMs: T - 60_000,
    instrumentToken: 'AAPL',
    exitInstrumentToken: 'AAPL',
    lotSizeAtEntry: 1,
    bidPriceAtEntry: 9.99,
    askPriceAtEntry: 10,
    bidPriceAtExit: 11,
    askPriceAtExit: 11.01,
    executableDepthAtEntry: 50,
    executableDepthAtExit: 50,
    entryQuoteTimestampMs: T - 60_000,
    exitQuoteTimestampMs: T,
    entryDepth: [{ price: 10, quantity: 50 }],
    exitDepth: [{ price: 11, quantity: 50 }]
  }
} as EmpiricalTradeOutcome;
assert.equal(hasCompleteShadowEvidenceProof(equity), true, 'equity depth unchanged (50 shares fills 50)');
const equityShort: EmpiricalTradeOutcome = { ...equity, quantity: 60 } as EmpiricalTradeOutcome;
assert.equal(hasCompleteShadowEvidenceProof(equityShort), false, 'equity with insufficient depth still fails');

console.log('✓ Option learning-gate depth units verified (contracts→shares; equity unchanged).');
