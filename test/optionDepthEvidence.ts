// Option evidence-depth units: Alpaca US option depth (`bs`/`as`) is in CONTRACTS
// while `quantity` is canonical SHARES (100 per contract). The trusted-evidence
// verifier must scale option depth into shares before depthFill, or a genuinely
// filled 1-contract (100-share) order on a thin book is silently excluded from
// learning. Equities (lot 1) must be unchanged.

import assert from 'node:assert/strict';
import { validateShadowEvidenceProof, type DbEmpiricalOutcome } from '../server/tradeEvidenceStore.js';

const T = Date.parse('2026-10-02T14:00:00.000Z');

function optionOutcome(overrides: Partial<DbEmpiricalOutcome> = {}, proofOverrides: Record<string, unknown> = {}): DbEmpiricalOutcome {
  const base: DbEmpiricalOutcome = {
    id: 'srv-opt-1',
    tradingMode: 'SHADOW',
    isExecutionVerified: true,
    quoteSource: 'ALPACA_LIVE',
    depthAvailable: true,
    executionQuality: 'VERIFIED_SHADOW',
    strategyVersion: 'SHADOW_EXPLORATION_V1',
    symbol: 'SPY261002C00750000',
    category: 'STOCK_FNO',
    entryPrice: 2,
    exitPrice: 3,
    quantity: 100,
    rMultiple: 1,
    result: 'WIN',
    timestampMs: T,
    evidenceProof: {
      direction: 'BUY',
      openedAtMs: T - 60_000,
      instrumentToken: 'SPY261002C00750000',
      exitInstrumentToken: 'SPY261002C00750000',
      lotSizeAtEntry: 100,
      bidPriceAtEntry: 1.98,
      askPriceAtEntry: 2,
      bidPriceAtExit: 3,
      askPriceAtExit: 3.02,
      executableDepthAtEntry: 100,
      executableDepthAtExit: 100,
      entryQuoteTimestampMs: T - 60_000,
      exitQuoteTimestampMs: T,
      entryDepth: [{ price: 2, quantity: 1 }], // 1 contract = 100 shares at entry
      exitDepth: [{ price: 3, quantity: 1 }],
      ...proofOverrides
    }
  } as DbEmpiricalOutcome;
  return { ...base, ...overrides, evidenceProof: { ...(base.evidenceProof as object), ...proofOverrides } } as DbEmpiricalOutcome;
}

function equityOutcome(quantity: number, depthQty: number): DbEmpiricalOutcome {
  return {
    id: 'srv-eq-1',
    tradingMode: 'SHADOW',
    isExecutionVerified: true,
    quoteSource: 'ALPACA_LIVE',
    depthAvailable: true,
    executionQuality: 'VERIFIED_SHADOW',
    strategyVersion: 'ORB_BREAKOUT_V1',
    symbol: 'AAPL',
    category: 'EQUITY_INTRADAY',
    entryPrice: 10,
    exitPrice: 11,
    quantity,
    rMultiple: 1,
    result: 'WIN',
    timestampMs: T,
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
      executableDepthAtEntry: depthQty,
      executableDepthAtExit: depthQty,
      entryQuoteTimestampMs: T - 60_000,
      exitQuoteTimestampMs: T,
      entryDepth: [{ price: 10, quantity: depthQty }],
      exitDepth: [{ price: 11, quantity: depthQty }]
    }
  } as DbEmpiricalOutcome;
}

// 1. One contract of option depth (1 × 100 shares) fills a 100-share order.
assert.equal(validateShadowEvidenceProof(optionOutcome()), true, '1-contract option depth must verify a 100-share order');

// 2. Genuine insufficiency still fails: a 2-contract (200-share) order cannot
//    fill on 1 contract of depth.
const tooBig = optionOutcome(
  { quantity: 200, entryPrice: 2, exitPrice: 3 },
  { executableDepthAtEntry: 200, executableDepthAtExit: 200 }
);
assert.equal(validateShadowEvidenceProof(tooBig), false, '2-contract order must not fill on 1-contract depth');

// 3. Option depth reported in contracts where the executable-depth field is
//    missing must not be able to slip through with a huge quantity.
const noExecDepth = optionOutcome({ quantity: 200 }, { executableDepthAtEntry: undefined, executableDepthAtExit: undefined });
assert.equal(validateShadowEvidenceProof(noExecDepth), false, 'insufficient raw option depth cannot fill a large order');

// 4. Equities (lot 1) are unchanged: depth is shares, no scaling.
assert.equal(validateShadowEvidenceProof(equityOutcome(50, 50)), true, 'equity depth unchanged (50 shares fills 50)');
assert.equal(validateShadowEvidenceProof(equityOutcome(60, 50)), false, 'equity with insufficient depth still fails');

console.log('✓ Option evidence-depth units verified (contracts→shares in proof; equity unchanged).');
