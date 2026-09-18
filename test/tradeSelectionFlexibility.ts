// Shadow/research selection flexibility: the selection floors are loosened by
// exactly 10% (mirroring GoldenGate) while execution/risk gates stay untouched.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SELECTION_FLEX,
  selectionFlexibilityThresholds
} from '../src/utils/quant/contractEvaluator.js';
import { evaluateExecutionQuoteEligibility } from '../src/utils/executionEligibility.js';

test('trade selection flexibility (10%)', async (t) => {
  await t.test('flex factor is 10% and floors are loosened accordingly', () => {
    assert.equal(SELECTION_FLEX, 0.10);
    const th = selectionFlexibilityThresholds();
    assert.equal(th.winProbFloorEquity, 40, '45 -> 40');
    assert.equal(th.mustTakeWinProb, 64, '72 -> 64');
    assert.equal(th.winProbFloorOption, 31, '35 -> 31');
    assert.equal(th.optionScoreFloor, 31, '35 -> 31');
    assert.equal(th.optionScoreConfirm, 61, '68 -> 61');
    assert.equal(th.optionEvTolerance, -550, '-500 -> -550 (10% more tolerance)');
  });

  await t.test('execution gate is NOT loosened: missing depth still rejects', () => {
    // A quote with no two-sided depth must still be rejected regardless of the
    // selection flexibility. This proves flexibility never touches execution.
    const verdict = evaluateExecutionQuoteEligibility({
      quote: {
        lastPrice: 500,
        source: 'ALPACA_LIVE',
        instrumentToken: 'SPY',
        lotSize: 1,
        timestampMs: Date.now(),
        volume: 1000,
        depth: { buy: [], sell: [] }
      } as any,
      direction: 'BUY',
      quantity: 1,
      requireOpenInterest: false,
      tradingMode: 'SHADOW'
    });
    assert.equal(verdict.approved, false, 'no depth => not executable');
    assert.equal(verdict.verificationStatus, 'UNVERIFIED_NO_TRADE');
  });
});
