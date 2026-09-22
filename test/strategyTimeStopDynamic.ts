import assert from 'node:assert/strict';
import { getStrategyMaxHoldingMins } from '../src/utils/strategyRegistry.js';
import { evaluateRiskGuardianExit } from '../src/utils/quoteLookup.js';

let passed = 0;
function test(name: string, fn: () => void): void {
  fn();
  passed += 1;
  console.log(`PASS ${name}`);
}

// 1. getStrategyMaxHoldingMins correctly queries registered strategies
test('getStrategyMaxHoldingMins returns correct holding horizons for various strategy categories', () => {
  // Trend / Breakout strategies: 40-45 minutes
  assert.equal(getStrategyMaxHoldingMins('ORB_BREAKOUT_V1'), 45);
  assert.equal(getStrategyMaxHoldingMins('DONCHIAN_BREAKOUT_V1'), 45);
  assert.equal(getStrategyMaxHoldingMins('BULL_FLAG_BREAKOUT_V1'), 40);

  // Pullback / Volume strategies: 30-35 minutes
  assert.equal(getStrategyMaxHoldingMins('VWAP_PULLBACK_V1'), 30);

  // Scalp / Fast oscillator strategies: 20 minutes
  assert.equal(getStrategyMaxHoldingMins('CCI_EXTREME_V1'), 20);

  // Fallbacks: 30 minutes default for unconfigured or unknown
  assert.equal(getStrategyMaxHoldingMins('UNKNOWN_STRATEGY'), 30);
  assert.equal(getStrategyMaxHoldingMins(undefined), 30);
  assert.equal(getStrategyMaxHoldingMins(''), 30);
});

// 2. evaluateRiskGuardianExit preserves trades beyond legacy 12m limit
test('evaluateRiskGuardianExit allows 45m ORB trade to breathe past 12 minutes', () => {
  const orbPos = {
    symbol: 'SPY260926C00580000',
    direction: 'BUY' as const,
    entryPrice: 4.00,
    currentPrice: 4.01, // +0.25% (stagnant)
    stopLossPrice: 2.00,
    targetPrice: 8.00,
    holdingTimeMins: 18, // 18 mins in
    maxAllowedMins: 45   // Strategy configured ORB holding horizon
  };

  const eval18m = evaluateRiskGuardianExit(orbPos, 4.01);
  assert.equal(eval18m.shouldExit, false, 'ORB position must NOT be killed at 18 minutes');

  // At 45 minutes of stagnation, it should trigger the time stop
  const stagnant45m = { ...orbPos, holdingTimeMins: 45 };
  const eval45m = evaluateRiskGuardianExit(stagnant45m, 4.01);
  assert.equal(eval45m.shouldExit, true, 'ORB position should exit after 45 minutes of stagnation');
  assert.equal(eval45m.exitReason, 'TIME_STOP_EXPIRED');
  assert.ok(eval45m.description.includes('45-min'), 'Description must reflect 45-minute limit');
});

// 3. Fallback to 30m when maxAllowedMins is omitted
test('evaluateRiskGuardianExit uses 30m default fallback when maxAllowedMins is omitted', () => {
  const pos = {
    symbol: 'QQQ',
    direction: 'BUY' as const,
    entryPrice: 500.00,
    currentPrice: 500.50, // +0.1%
    stopLossPrice: 495.00,
    targetPrice: 510.00,
    holdingTimeMins: 20 // 20 minutes in
  };

  const eval20m = evaluateRiskGuardianExit(pos, 500.50);
  assert.equal(eval20m.shouldExit, false, 'Position should not exit at 20 minutes with 30m default');

  const eval30m = evaluateRiskGuardianExit({ ...pos, holdingTimeMins: 30 }, 500.50);
  assert.equal(eval30m.shouldExit, true, 'Position should exit at 30 minutes with 30m default');
  assert.equal(eval30m.exitReason, 'TIME_STOP_EXPIRED');
});

// 4. Profitable runners (> 1%) are never killed by time stop
test('evaluateRiskGuardianExit never kills profitable runner even after time horizon', () => {
  const runnerPos = {
    symbol: 'NVDA',
    direction: 'BUY' as const,
    entryPrice: 120.00,
    currentPrice: 123.00, // +2.5% gain
    stopLossPrice: 118.00,
    targetPrice: 128.00,
    holdingTimeMins: 60,  // Past max limit
    maxAllowedMins: 45
  };

  const evalRunner = evaluateRiskGuardianExit(runnerPos, 123.00);
  assert.equal(evalRunner.shouldExit, false, 'Profitable runner (+2.5%) must not be killed by time stop');
});

console.log(`\nAll ${passed} dynamic strategy time-stop tests passed.`);
