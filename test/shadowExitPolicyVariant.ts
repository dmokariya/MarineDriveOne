// test/shadowExitPolicyVariant.ts
// Verifies the SHADOW-only, opt-in TIME-STOP-dominant exit policy:
// - default OFF (no behavior change),
// - SHADOW target exit is suppressed when enabled,
// - the hard risk stop is always kept,
// - LIVE never uses the variant.

import assert from 'node:assert/strict';
import {
  shadowExitPolicyVariant,
  evaluateShadowTimeStopDominantExit,
  evaluateShadowNoTargetExit,
  evaluateShadowMfeTrailExit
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

// ── NO_TARGET variant (keep trailing/hard/time stop; drop ONLY the fixed target) ──

// 10. Pure: fixed target suppressed under NO_TARGET.
assert.equal(
  evaluateShadowNoTargetExit(
    { symbol: 'AAPL', direction: 'BUY', entryPrice: 100, currentPrice: 105, stopLossPrice: 98, initialStopLossPrice: 98, targetPrice: 104, trailingStopLossPrice: 98 },
    105
  ).shouldExit,
  false,
  'NO_TARGET does not cap at the fixed target'
);

// 11. Pure: hard stop is kept under NO_TARGET.
assert.equal(
  evaluateShadowNoTargetExit(
    { symbol: 'AAPL', direction: 'BUY', entryPrice: 100, currentPrice: 97, stopLossPrice: 98, initialStopLossPrice: 98, targetPrice: 104, trailingStopLossPrice: 98 },
    97
  ).exitReason,
  'STOP_LOSS_HIT',
  'NO_TARGET keeps the hard risk stop'
);

// 12. Integration: NO_TARGET suppresses the target exit (holds at/above target).
process.env.MARINEDRIVE_SHADOW_EXIT_POLICY = 'NO_TARGET';
assert.equal(shadowExitPolicyVariant(), 'NO_TARGET', 'flag parses NO_TARGET');
assert.equal(exitReasonOf(evaluateAllOpenPositionsRisk([pos()], quotes(105))), undefined, 'NO_TARGET suppresses the SHADOW target exit');

// 13. Integration: NO_TARGET keeps the trailing stop (trailing was the best live exit).
assert.equal(
  exitReasonOf(evaluateAllOpenPositionsRisk([pos({ highestPriceReached: 103, trailingStopLossPrice: 102, targetPrice: 104 })], quotes(101.5))),
  'TRAILING_STOP_HIT',
  'NO_TARGET keeps the trailing-stop exit'
);

// 14. Integration: NO_TARGET keeps the time stop.
assert.equal(
  exitReasonOf(evaluateAllOpenPositionsRisk([pos({ openedAtMs: Date.now() - 40 * 60_000, maxAllowedMins: 30 })], quotes(100.2))),
  'TIME_STOP_EXPIRED',
  'NO_TARGET keeps the time stop'
);

// 15. Integration: NO_TARGET, LIVE -> variant never applies; target still exits.
assert.equal(
  exitReasonOf(evaluateAllOpenPositionsRisk([pos({ mode: 'LIVE' })], quotes(105))),
  'TARGET_HIT',
  'LIVE is unaffected by the SHADOW-only NO_TARGET experiment'
);

// ── MFE-trail variants (keep target/hard/time stop; add an earlier ratchet) ──

const mfeInput = (overrides: Record<string, unknown> = {}) => ({
  symbol: 'AAPL', direction: 'BUY' as const, entryPrice: 100, currentPrice: 100.7,
  stopLossPrice: 98, initialStopLossPrice: 98, targetPrice: 104,
  trailingStopLossPrice: 98, isBreakevenLocked: false,
  highestPriceReached: 101.5, lowestPriceReached: 100,
  holdingTimeMins: 5, maxAllowedMins: 60,
  ...overrides
});

// 16. Pure: 50% MFE trail exits after giving back half of a +0.75R peak.
assert.equal(
  evaluateShadowMfeTrailExit(mfeInput(), 100.7, 0.5).exitReason,
  'TRAILING_STOP_HIT',
  'TRAIL_MFE_50 exits when price retraces to 50% of peak MFE'
);

// 17. Pure: 75% MFE retention is a HIGHER stop than 50% (it protects more of the peak).
assert.equal(
  evaluateShadowMfeTrailExit(mfeInput(), 100.8, 0.5).shouldExit,
  false,
  'TRAIL_MFE_50 holds at 100.8 (trail 100.75)'
);
assert.equal(
  evaluateShadowMfeTrailExit(mfeInput(), 100.8, 0.75).exitReason,
  'TRAILING_STOP_HIT',
  'TRAIL_MFE_75 exits at 100.8 (trail 101.125)'
);

// 18. Pure: no MFE ratchet until the trade has at least +0.5R.
assert.equal(
  evaluateShadowMfeTrailExit(mfeInput({ highestPriceReached: 100.5 }), 100.1, 0.5).shouldExit,
  false,
  'below +0.5R the MFE trail stays inactive'
);

// 19. Pure: hard stop is never loosened and always wins.
assert.equal(
  evaluateShadowMfeTrailExit(mfeInput(), 97, 0.5).exitReason,
  'STOP_LOSS_HIT',
  'hard stop preserved under the MFE trail'
);

// 20. Pure: the ratchet is persisted as the suggested trailing stop.
assert.equal(
  evaluateShadowMfeTrailExit(mfeInput(), 101.2, 0.5).suggestedTSL,
  100.75,
  'suggested TSL tightens to 50% of peak MFE'
);

// 21. Integration: TRAIL_MFE_50 applies to SHADOW only.
process.env.MARINEDRIVE_SHADOW_EXIT_POLICY = 'TRAIL_MFE_50';
assert.equal(shadowExitPolicyVariant(), 'TRAIL_MFE_50', 'flag parses TRAIL_MFE_50');
assert.equal(
  exitReasonOf(evaluateAllOpenPositionsRisk([pos({ highestPriceReached: 101.5 })], quotes(100.7))),
  'TRAILING_STOP_HIT',
  'SHADOW MFE trail exits'
);
assert.equal(
  exitReasonOf(evaluateAllOpenPositionsRisk([pos({ mode: 'LIVE', highestPriceReached: 101.5 })], quotes(100.7))),
  undefined,
  'LIVE is unaffected by the SHADOW-only MFE trail'
);

delete process.env.MARINEDRIVE_SHADOW_EXIT_POLICY;
console.log('✓ SHADOW exit-policy variant verified.');
