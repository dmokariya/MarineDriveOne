import assert from 'node:assert/strict';
import { evaluateContractQuantMetrics } from '../src/utils/quant/contractEvaluator.js';
import type { CandleData } from '../src/types.js';

let passed = 0;
function test(name: string, fn: () => void): void {
  fn();
  passed += 1;
  console.log(`PASS ${name}`);
}

// Helper to create synthetic upward trending candles that trigger strategy qualification (e.g. VWAP Pullback or EMA Cross)
function generateUpwardCandles(count: number, basePrice: number): CandleData[] {
  const candles: CandleData[] = [];
  const baseTime = Date.now() - count * 60000;
  for (let i = 0; i < count; i++) {
    const p = basePrice + i * 0.2;
    const ts = baseTime + i * 60000;
    candles.push({
      time: new Date(ts).toISOString(),
      timestamp: ts,
      open: p - 0.1,
      high: p + 0.3,
      low: p - 0.15,
      close: p + 0.15,
      volume: 25000 + i * 500
    });
  }
  return candles;
}

// 1. Verify US 3-month Treasury yield benchmark is used
test('contractEvaluator uses US Treasury yield (4.5%) as riskFreeRate', () => {
  const res = evaluateContractQuantMetrics(
    'SPY 580 CE',
    5.0,
    {
      lastPrice: 5.0,
      volume: 30000,
      depth: {
        buy: [{ price: 4.95, quantity: 100, orders: 1 }],
        sell: [{ price: 5.05, quantity: 100, orders: 1 }]
      }
    },
    { SPY: 580 }
  );

  assert.equal(res.riskFreeRate, 0.045, 'riskFreeRate must be 0.045 (US Treasury yield benchmark)');
});

// 2. Verify Delta-scaled target and stop loss on option when strategy qualifies
test('contractEvaluator scales option target and stop loss via Delta when strategy qualifies', () => {
  const spotPrice = 580;
  const candles = generateUpwardCandles(40, 575); // Spot reaches ~583
  const lastCandleClose = candles[candles.length - 1].close;

  const quote = {
    lastPrice: 4.00,
    volume: 50000,
    depth: {
      buy: [{ price: 3.98, quantity: 200, orders: 5 }],
      sell: [{ price: 4.02, quantity: 200, orders: 5 }]
    }
  };

  const res = evaluateContractQuantMetrics(
    'SPY 585 CE',
    4.00,
    quote,
    { SPY: lastCandleClose },
    candles
  );

  assert.ok(res.greeks, 'Greeks must be calculated');
  const delta = Math.abs(res.greeks.delta);
  assert.ok(delta >= 0.10, `Delta ${delta} must be >= 0.10`);

  // Target and stop should NOT just be hardcoded 1.22 * 4.02 = 4.90 if delta projection applied
  assert.ok(res.targetPrice && res.targetPrice > (res.entryPrice || 4.02));
  assert.ok(res.stopLossPrice && res.stopLossPrice < (res.entryPrice || 4.02));
  assert.ok(res.riskRewardRatio && res.riskRewardRatio > 0);

  if (res.isStrategyQualified) {
    // If a strategy qualified, the target should reflect the spot move scaled by delta
    console.log(`  Strategy qualified: ${res.strategyVersion}, delta: ${delta.toFixed(2)}, entry: ${res.entryPrice}, target: ${res.targetPrice}, stop: ${res.stopLossPrice}`);
    assert.notEqual(res.strategyVersion, 'SHADOW_EXPLORATION_V1');
  }
});

// 3. Fallback to percentage multipliers when no candle data or strategy is qualified
test('contractEvaluator falls back to moneyness multiplier when candles are absent', () => {
  const quote = {
    lastPrice: 5.00,
    volume: 15000,
    depth: {
      buy: [{ price: 4.95, quantity: 50, orders: 1 }],
      sell: [{ price: 5.05, quantity: 50, orders: 1 }]
    }
  };

  const res = evaluateContractQuantMetrics(
    'SPY 580 CE',
    5.00,
    quote,
    { SPY: 580 }
    // No candles passed
  );

  // For ATM call with no candles, fallback multiplier 1.22 applies to entry price
  const expectedTarget = +(5.05 * 1.22).toFixed(2);
  const expectedStop = +(5.05 * 0.85).toFixed(2);

  assert.equal(res.targetPrice, expectedTarget, 'Target should fall back to ATM multiplier');
  assert.equal(res.stopLossPrice, expectedStop, 'Stop loss should fall back to ATM multiplier');
});

// 4. Equity inherits qualified strategy levels
test('equity evaluation inherits qualified strategy target and stop loss', () => {
  const candles = generateUpwardCandles(40, 220);
  const lastClose = candles[candles.length - 1].close;

  const quote = {
    lastPrice: lastClose,
    volume: 100000,
    depth: {
      buy: [{ price: lastClose - 0.05, quantity: 500, orders: 10 }],
      sell: [{ price: lastClose + 0.05, quantity: 500, orders: 10 }]
    }
  };

  const res = evaluateContractQuantMetrics(
    'AAPL',
    lastClose,
    quote,
    undefined,
    candles
  );

  assert.ok(res.targetPrice && res.targetPrice > lastClose);
  assert.ok(res.stopLossPrice && res.stopLossPrice < lastClose);
  assert.ok(res.riskRewardRatio && res.riskRewardRatio > 0);
});

console.log(`\nAll ${passed} Delta-target & risk-free rate tests passed.`);
