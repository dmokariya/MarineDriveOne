// test/shadowExitPolicyVariant.ts
// Verifies the SHADOW-only, opt-in TIME-STOP-dominant exit policy:
// - default OFF (no behavior change),
// - SHADOW target exit is suppressed when enabled,
// - the hard risk stop is always kept,
// - LIVE never uses the variant.

import assert from 'node:assert/strict';
import {
  shadowExitPolicyVariant,
  evaluateShadowTimeStopDominantExit
} from '../src/utils/exitPolicyVariant.js';
import { evaluateAllOpenPositionsRisk } from '../src/utils/positionRiskGuardian.js';

function pos(overrides: Record<string, unknown> = {}) {
  return {
    id: 'p1', symbol: 'AAPL', tradingsymbol: 'AAPL', status: 'OPEN', mode: 'SHADOW', direction: 'BUY',
    entryPrice: 100, stopLossPrice: 98, initialStopLossPrice: 98, targetPrice: 104,
    trailingStopLossPrice: 98, isBreakevenLocked: false,
    highestPriceReached: 100, lowestPriceReached: 100,
    openedAtMs: Date.now() - 60_000, maxAllowedMins: 60,
    ...overrides
  } as any;
}
const quotes = (price: number) => ({ AAPL: { lastPrice: price, isLtpAvailable: true } });

const exitReasonOf = (r: any) => (r.triggeredExits[0]?.exitReason as string | undefined);

// 1. Flag defaults OFF.
delete process.env.MARINEDRIVE_SHADOW_EXIT_POLICY;
assert.equal(shadowExitPolicyVariant(), 'DEFAULT', 'flag off by default');

// 2. Pure policy: target is disabled; the difference is observable at price above target.
const aboveTarget = evaluateShadowTimeStopDominantExit(
  { direction: 'BUY', entryPrice: 100, stopLossPrice: 98, initialStopLossPrice: 98, maxAllowedMins: 60, holdingTimeMins: 5 },
  105
);
assert.equal(aboveTarget.shouldExit, false, 'TIME_STOP policy does not cap at the fixed target');

// 3. Pure policy: hard stop is kept.
const atStop = evaluateShadowTimeStopDominantExit(
  { direction: 'BUY', entryPrice: 100, stopLossPrice: 98, initialStopLossPrice: 98, maxAllowedMins: 60, holdingTimeMins: 5 },
  97
);
assert.equal(atStop.exitReason, 'STOP_LOSS_HIT', 'risk stop never removed');

// 4. Pure policy: time stop fires on schedule.
const timeOut = evaluateShadowTimeStopDominantExit(
  { direction: 'BUY', entryPrice: 100, stopLossPrice: 98, initialStopLossPrice: 98, maxAllowedMins: 30, holdingTimeMins: 30 },
  100.2
);
assert.equal(timeOut.exitReason, 'TIME_STOP_EXPIRED', 'time stop fires at the window');

// 5. Integration: flag OFF -> default evaluator exits at target.
delete process.env.MARINEDRIVE_SHADOW_EXIT_POLICY;
assert.equal(exitReasonOf(evaluateAllOpenPositionsRisk([pos()], quotes(105))), 'TARGET_HIT', 'default hits the target');

// 6. Integration: flag ON, SHADOW -> target suppressed (no target exit while holding).
process.env.MARINEDRIVE_SHADOW_EXIT_POLICY = 'TIME_STOP';
assert.equal(exitReasonOf(evaluateAllOpenPositionsRisk([pos()], quotes(105))), undefined, 'SHADOW target exit is suppressed under the variant');

// 7. Integration: flag ON, SHADOW over time -> time stop.
assert.equal(
  exitReasonOf(evaluateAllOpenPositionsRisk([pos({ openedAtMs: Date.now() - 40 * 60_000, maxAllowedMins: 30 })], quotes(100.2))),
  'TIME_STOP_EXPIRED',
  'SHADOW time stop fires'
);

// 8. Integration: flag ON, LIVE -> variant never applies; target still exits.
assert.equal(
  exitReasonOf(evaluateAllOpenPositionsRisk([pos({ mode: 'LIVE', openedAtMs: Date.now() - 60_000 })], quotes(105))),
  'TARGET_HIT',
  'LIVE is unaffected by the SHADOW-only experiment'
);

// 9. Integration: flag ON, SHADOW, stop breached -> still stopped out.
assert.equal(
  exitReasonOf(evaluateAllOpenPositionsRisk([pos()], quotes(97))),
  'STOP_LOSS_HIT',
  'risk stop still enforced under the variant'
);

delete process.env.MARINEDRIVE_SHADOW_EXIT_POLICY;
console.log('✓ SHADOW exit-policy variant verified.');
