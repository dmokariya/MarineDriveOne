// Phase 6: net-edge-after-cost. Proves the round-trip friction model is honest
// (no invented cost without a real book) and that LIVE admission rejects a trade
// whose expected move does not clear spread + fees, while SHADOW stays broad.

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  roundTripSpreadCostUSD,
  estimateRoundTripFrictionUSD,
  isEconomicallyUnattractive
} from '../src/utils/entryFriction.js';
import { evaluateAutoTraderCandidatePolicy } from '../src/utils/autoTraderCandidatePolicy.js';

test('spread cost is zero without a usable book and correct with one', () => {
  assert.equal(roundTripSpreadCostUSD(0, 0, 100), 0, 'no book => no invented cost');
  assert.equal(roundTripSpreadCostUSD(5.0, 5.0, 100), 0, 'zero spread');
  assert.equal(roundTripSpreadCostUSD(5.2, 5.0, 100), 0, 'crossed book rejected');
  assert.equal(roundTripSpreadCostUSD(5.0, 5.02, 100), 2, 'one full spread per unit');
});

test('round-trip friction = statutory + spread', () => {
  const f = estimateRoundTripFrictionUSD({
    entryPrice: 100, exitPrice: 101, quantity: 100,
    segment: 'EQUITY_INTRADAY', exchange: 'NASDAQ',
    bestBid: 100.0, bestAsk: 100.02
  });
  assert.ok(f.statutoryUSD >= 0);
  assert.equal(f.spreadUSD, 2);
  assert.equal(f.totalUSD, +(f.statutoryUSD + f.spreadUSD).toFixed(4));
});

test('economically unattractive when the expected move does not clear friction', () => {
  assert.equal(isEconomicallyUnattractive(1, 5), true, 'tiny move vs friction');
  assert.equal(isEconomicallyUnattractive(50, 5), false, 'move clears friction');
  assert.equal(isEconomicallyUnattractive(NaN, 5), false, 'missing estimate fails open');
});

test('LIVE rejects economically unattractive; SHADOW stays broad', () => {
  const base = {
    executionQuoteApproved: true,
    signalExecutionApproved: true,
    strategyMatched: true,
    strategyQualified: true,
    isMustTakeTrade: false,
    isBadTradeWarning: false,
    isCounterTrend: false,
    netExpectedValueUSD: 25,
    delta: 0.5,
    goldenGateScore: 70,
    winProbabilityPct: 60
  };
  const shadow = evaluateAutoTraderCandidatePolicy({ ...base, mode: 'SHADOW', economicallyUnattractive: true });
  assert.equal(shadow.qualified, true, 'SHADOW exploration is never narrowed by economics');

  const live = evaluateAutoTraderCandidatePolicy({ ...base, mode: 'LIVE', economicallyUnattractive: true });
  assert.equal(live.qualified, false, 'LIVE rejects net-edge-below-friction');
  assert.match(live.reason || '', /friction/i);

  const liveOk = evaluateAutoTraderCandidatePolicy({ ...base, mode: 'LIVE', economicallyUnattractive: false });
  assert.equal(liveOk.qualified, true, 'LIVE unaffected when the move clears friction');
});
