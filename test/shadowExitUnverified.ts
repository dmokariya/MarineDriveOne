import assert from 'node:assert/strict';
import { prepareShadowPositionExit } from '../src/utils/shadowExecutionPreparation.js';
import type { ActivePosition } from '../src/types.js';

// GGMD-05: an unverified Shadow exit is a blocked/deferred exit, never a
// fallback close at pos.currentPrice.

const now = Date.now();

function basePos(over: Partial<ActivePosition> = {}): ActivePosition {
  return {
    id: 'pos_1',
    orderId: 'SHD_1',
    symbol: 'SPY',
    tradingsymbol: 'SPY',
    exchange: 'NSE',
    direction: 'BUY',
    quantity: 100,
    lotSizeAtEntry: 1,
    instrumentToken: 111,
    entryPrice: 580,
    currentPrice: 580.25,
    mode: 'SHADOW',
    quoteSource: 'ALPACA_LIVE',
    ...over
  } as ActivePosition;
}

function liveQuote(over: Record<string, unknown> = {}) {
  return {
    source: 'ALPACA_LIVE',
    instrumentToken: 111,
    lotSize: 1,
    lastPrice: 580.25,
    timestampMs: now - 1000,
    volume: 1000,
    depth: {
      buy: [{ price: 580.2, quantity: 200 }],
      sell: [{ price: 580.3, quantity: 200 }]
    },
    ...over
  };
}

// 1. Missing quote -> blocked, no invented price.
const missing = prepareShadowPositionExit(basePos(), undefined, undefined, now);
assert.equal(missing.approved, false);
assert.equal(missing.executableExitPrice, 0, 'no fallback close price');
assert.ok(missing.blockReason && missing.blockReason.length > 0);

// 2. Stale quote -> blocked.
const stale = prepareShadowPositionExit(basePos(), liveQuote({ timestampMs: now - 60_000 }), undefined, now);
assert.equal(stale.approved, false);
assert.equal(stale.executableExitPrice, 0);

// 3. Crossed bid/ask -> blocked.
const crossed = prepareShadowPositionExit(basePos(), liveQuote({
  depth: { buy: [{ price: 580.4, quantity: 200 }], sell: [{ price: 580.3, quantity: 200 }] }
}), undefined, now);
assert.equal(crossed.approved, false);

// 4. Wrong contract token -> blocked (even with a fresh quote).
const wrongToken = prepareShadowPositionExit(basePos(), liveQuote({ instrumentToken: 999 }), undefined, now);
assert.equal(wrongToken.approved, false);
assert.ok(wrongToken.blockReason?.includes('token'), 'token mismatch reason is explicit');

// 5. Fresh matching quote -> approved, executable opposite-side price.
const good = prepareShadowPositionExit(basePos(), liveQuote(), undefined, now);
assert.equal(good.approved, true);
assert.equal(good.hasVerifiedExitEvidence, true);
assert.equal(good.executableExitPrice, 580.2, 'BUY exits at the executable bid side');

// 6. OCC option case (CE suffix): requires OI; fresh matching quote closes once.
const optionPos = basePos({
  symbol: 'SPY260116C00580000',
  tradingsymbol: 'SPY260116C00580000',
  instrumentToken: 222,
  quantity: 100,
  lotSizeAtEntry: 100
});
const optQuote = liveQuote({ instrumentToken: 222, lotSize: 100, oi: 500, lastPrice: 5.25, depth: { buy: [{ price: 5.2, quantity: 200 }], sell: [{ price: 5.25, quantity: 200 }] } });
const optGood = prepareShadowPositionExit(optionPos, optQuote, undefined, now);
assert.equal(optGood.approved, true);
assert.equal(optGood.executableExitPrice, 5.2);

// 7. Option with missing OI still closes in SHADOW (OI relaxed for Shadow
//    exploration only; LIVE keeps the strict OI gate — see executionReliability.ts).
const optNoOi = prepareShadowPositionExit(optionPos, liveQuote({ instrumentToken: 222, lotSize: 100, lastPrice: 5.25, depth: { buy: [{ price: 5.2, quantity: 200 }], sell: [{ price: 5.25, quantity: 200 }] } }), undefined, now);
assert.equal(optNoOi.approved, true, 'shadow option exit no longer blocked solely by missing OI');
assert.equal(optNoOi.executableExitPrice, 5.2);

// 8. Custom reason still carried through on a successful exit.
const custom = prepareShadowPositionExit(basePos(), liveQuote(), 'TARGET_HIT', now);
assert.equal(custom.approved, true);
assert.equal(custom.exitReason, 'TARGET_HIT');
