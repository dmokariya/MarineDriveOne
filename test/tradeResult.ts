import test from 'node:test';
import assert from 'node:assert/strict';

import { classifyTradeResult, BREAKEVEN_R_BAND } from '../src/utils/tradeResult.js';

// WIN/LOSS/BREAKEVEN is risk-relative (R), not an absolute dollar band.

test('classifyTradeResult uses the R band', () => {
  assert.equal(classifyTradeResult({ rMultiple: BREAKEVEN_R_BAND }), 'BREAKEVEN', 'at the band edge is breakeven');
  assert.equal(classifyTradeResult({ rMultiple: -BREAKEVEN_R_BAND }), 'BREAKEVEN');
  assert.equal(classifyTradeResult({ rMultiple: 0.5 }), 'WIN');
  assert.equal(classifyTradeResult({ rMultiple: -0.5 }), 'LOSS');
  assert.equal(classifyTradeResult({ rMultiple: 0 }), 'BREAKEVEN');
});

test('classifyTradeResult falls back to notional-relative when R is unavailable', () => {
  assert.equal(classifyTradeResult({ netPnl: 0.2, notional: 1000 }), 'BREAKEVEN', '0.02% of notional is breakeven');
  assert.equal(classifyTradeResult({ netPnl: 5, notional: 1000 }), 'WIN', '0.5% of notional is a win');
  assert.equal(classifyTradeResult({ netPnl: -5, notional: 1000 }), 'LOSS');
  assert.equal(classifyTradeResult({}), 'BREAKEVEN', 'no basis => breakeven');
});

console.log('✓ Trade result classification (risk-relative) verified.');
