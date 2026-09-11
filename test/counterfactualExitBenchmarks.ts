// test/counterfactualExitBenchmarks.ts
// GG-070: pure evaluator for the 3 fixed canonical exit benchmarks
// (FIXED_1R, FIXED_2R, TRAILING_ATR) over a post-exit tick stream.
//
// Proves:
//  - FIXED_1R triggers at the first tick crossing entry ± 1R (direction-aware).
//  - FIXED_2R triggers at the first tick crossing entry ± 2R.
//  - TRAILING_ATR chandelier-trails from the best favorable excursion.
//  - Missing/zero stop => safe-fail reached:false (no fabricated R).
//  - Missing ATR => TRAILING_ATR safe-fails (reached:false).
//  - Empty tick stream => all benchmarks reached:false (never throws).
//  - R-multiple math is direction-correct (BUY and SELL).
//
// Pure + strictly observational: NEVER feeds live/SL/Risk-Guardian behavior.

import assert from 'node:assert/strict';
import {
  evaluateCounterfactualExitBenchmarks,
  riskPerUnit,
  TRAILING_ATR_MULTIPLIER
} from '../src/utils/counterfactualExitBenchmarks';

// ---- 1. R basis ------------------------------------------------------
{
  assert.equal(riskPerUnit({ entryPrice: 100, initialStopLossPrice: 90 }), 10, 'R = |100 − 90| = 10');
  assert.equal(riskPerUnit({ entryPrice: 100, initialStopLossPrice: 110 }), 10, 'R is absolute for a SELL basis too');
  assert.equal(riskPerUnit({ entryPrice: 100, initialStopLossPrice: 0 }), null, 'Zero stop is an invalid R basis');
  assert.equal(riskPerUnit({ entryPrice: 100 }), null, 'Missing stop is an invalid R basis');
}

// ---- 2. FIXED_1R (BUY) reaches only after crossing entry + 1R ---------
{
  const partial = [
    { timestampMs: 1000, price: 105 },
    { timestampMs: 2000, price: 108 },
    { timestampMs: 3000, price: 112 } // entry 100 + 1R(10) = 110 crossed here
  ];
  const r = evaluateCounterfactualExitBenchmarks({ entryPrice: 100, direction: 'BUY', initialStopLossPrice: 90 }, partial);
  assert.equal(r.fixed1R.reached, true, '1R target reached');
  assert.equal(r.fixed1R.simulatedExitPrice, 112, '1R exit is the first tick ≥ 110');
  assert.equal(r.fixed1R.exitTimestampMs, 3000, 'Exit timestamp is the reaching tick');
  assert.equal(r.fixed1R.simulatedR, 1, 'Simulated R = +1.0');
}

// ---- 3. FIXED_2R requires entry + 2R (BUY) ---------------------------
{
  const ticks = [
    { timestampMs: 1000, price: 110 }, // 1R exactly, but NOT 2R
    { timestampMs: 2000, price: 119 }, // < 120
    { timestampMs: 3000, price: 121 }  // ≥ 120
  ];
  const r = evaluateCounterfactualExitBenchmarks({ entryPrice: 100, direction: 'BUY', initialStopLossPrice: 90, atr: 5 }, ticks);
  assert.equal(r.fixed1R.simulatedR, 1, '1R reached at first crossing');
  assert.equal(r.fixed2R.reached, true, '2R reached');
  assert.equal(r.fixed2R.simulatedExitPrice, 121, '2R exit is first tick ≥ 120');
  assert.equal(r.fixed2R.simulatedR, 2, 'Simulated R = +2.0');
}

// ---- 4. FIXED_1R (SELL) is direction-aware ----------------------------
{
  const ticks = [
    { timestampMs: 1000, price: 95 },  // entry 100, 1R=10 => target 90 (95 not yet ≤ 90)
    { timestampMs: 2000, price: 88 }   // ≤ 90 -> 1R target reached
  ];
  const r = evaluateCounterfactualExitBenchmarks({ entryPrice: 100, direction: 'SELL', initialStopLossPrice: 110 }, ticks);
  assert.equal(r.fixed1R.reached, true, 'SELL 1R reached');
  assert.equal(r.fixed1R.simulatedExitPrice, 88, 'SELL 1R first triggers when price ≤ entry − 1R');
  assert.equal(r.fixed1R.exitTimestampMs, 2000, 'Exit at the reaching tick');
  assert.equal(r.fixed1R.simulatedR, 1, 'SELL 1R R-multiple is +1 (favorable sell move counted positive)');
}

// ---- 5. TRAILING_ATR chandelier trails from best excursion -------------
{
  // entry 100, atr 5, multiplier 3 => trail distance 15.
  // Ticks climb to 125 then "fill back" to 111 -> below trail (125 − 15 = 110).
  // So it should exit at the first tick that breaks below the raisable 110 stop.
  const ticks = [
    { timestampMs: 1000, price: 104 },
    { timestampMs: 2000, price: 110 }, // extreme 110, trail = 110 − 15 = 95
    { timestampMs: 3000, price: 125 }, // extreme 125, trail = 110
    { timestampMs: 4000, price: 124 }, // extreme stays 125, trail 110; 124 > 110 hold
    { timestampMs: 5000, price: 111 }, // still > 110 hold
    { timestampMs: 6000, price: 109 }  // ≤ 110 -> exit
  ];
  const r = evaluateCounterfactualExitBenchmarks({ entryPrice: 100, direction: 'BUY', initialStopLossPrice: 90, atr: 5 }, ticks);
  assert.equal(r.trailingAtr.reached, true, 'Trailing ATR exit reached');
  assert.equal(r.trailingAtr.exitTimestampMs, 6000, 'Exit at first tick breaking the chandelier trail');
  assert.equal(r.trailingAtr.simulatedR, (109 - 100) / 10, 'Trailing exit R = 0.9 above entry (simulated at fill price)');
}

// ---- 6. Safe-fail: missing ATR => TRAILING_ATR reached:false ----------
{
  const ticks = [
    { timestampMs: 1000, price: 104 },
    { timestampMs: 2000, price: 112 }
  ];
  const r = evaluateCounterfactualExitBenchmarks({ entryPrice: 100, direction: 'BUY', initialStopLossPrice: 90 }, ticks);
  assert.equal(r.fixed1R.reached, true, 'Fixed targets still work without ATR');
  assert.equal(r.trailingAtr.reached, false, 'No ATR basis => trailing cannot compute (safe-fail)');
  assert.equal(r.trailingAtr.simulatedExitPrice, null, 'No fabricated trailing exit price');
}

// ---- 7. Safe-fail: missing/zero stop => entire set reached:false -------
{
  const ticks = [{ timestampMs: 1000, price: 200 }];
  const r = evaluateCounterfactualExitBenchmarks({ entryPrice: 100, direction: 'BUY' }, ticks);
  assert.equal(r.fixed1R.reached, false, 'No R basis => 1R safe-fails');
  assert.equal(r.fixed2R.reached, false, 'No R basis => 2R safe-fails');
  assert.equal(r.trailingAtr.reached, false, 'No R basis => trailing safe-fails');
}

// ---- 8. Empty tick stream never throws --------------------------------
{
  const r = evaluateCounterfactualExitBenchmarks({ entryPrice: 100, direction: 'BUY', initialStopLossPrice: 90, atr: 5 }, []);
  assert.equal(r.fixed1R.reached, false, 'No ticks => 1R not reached');
  assert.ok('fixed2R' in r && 'trailingAtr' in r, 'Undefined/empty input yields a full result set');
}

// ---- 9. Multiplier constant is the documented chandelier distance ------
{
  assert.equal(TRAILING_ATR_MULTIPLIER, 3.0, 'Documented trailing ATR chandelier multiplier');
}

console.log('counterfactualExitBenchmarks: all GG-070 benchmark tests passed');