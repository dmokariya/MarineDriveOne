/**
 * Shadow ENTRY-time verification regression test (fixes the 51c6667 entry gate
 * that required EXIT evidence at position-creation time, blocking every
 * autotrade Shadow position with a "Shadow Trade Blocked (evidence incomplete)"
 * toast — observable on SENSEX / BANKNIFTY candidates).
 *
 * Proves:
 *  1. A freshly opened position with full ENTRY evidence but no EXIT evidence
 *     yet (exit fields are legitimately absent at entry) passes the entry gate
 *     `isEntryVerifiedShadowPosition`.
 *  2. The same entry-only position FAILS the closure-time `isVerifiedShadowPosition`,
 *     which is correct: the complete entry+exit proof is only available after
 *     the position closes.
 *  3. The entry gate still rejects genuinely incomplete ENTRY evidence (missing
 *     instrument token, unverified quote source, stale entry quote, insufficient
 *     entry depth, non-whole-lot quantity).
 *
 * Pure / read-only: classification only; never alters trading or learning.
 */
import assert from 'node:assert/strict';
import { ActivePosition } from '../src/types';
import {
  isEntryVerifiedShadowPosition,
  isVerifiedShadowPosition
} from '../src/utils/shadowEvidence';

function makeClosedPos(overrides: Partial<ActivePosition> = {}): ActivePosition {
  const base: ActivePosition = {
    symbol: 'SENSEX 81200 CE',
    tradingsymbol: 'SENSEX 81200 CE',
    direction: 'BUY',
    exchange: 'BFO',
    quantity: 10,
    mode: 'SHADOW',
    isPaper: true,
    origin: 'AUTO',
    strategyVersion: 'ORB_BREAKOUT_V1',
    entryPrice: 120,
    currentPrice: 130,
    openedAtMs: Date.now() - 60_000,
    entryQuoteTimestampMs: Date.now() - 60_000 - 500,
    lotSizeAtEntry: 10,
    instrumentToken: 298560,
    exitInstrumentToken: 298560,
    bidPriceAtEntry: 119.8,
    askPriceAtEntry: 120.2,
    bidPriceAtExit: 129.8,
    askPriceAtExit: 130.2,
    executableDepthAtEntry: 40,
    executableDepthAtExit: 40,
    exitQuoteTimestampMs: Date.now() - 500,
    quoteSource: 'ZERODHA_KITE_LIVE',
    timestamp: new Date().toLocaleTimeString()
  } as unknown as ActivePosition;
  return { ...base, ...overrides };
}

// ---- 1. Entry-only position: full ENTRY evidence, NO exit fields ----
const entryOnly = makeClosedPos({
  exitInstrumentToken: undefined,
  bidPriceAtExit: undefined,
  askPriceAtExit: undefined,
  executableDepthAtExit: undefined,
  exitQuoteTimestampMs: undefined
});
assert.equal(isEntryVerifiedShadowPosition(entryOnly), true,
  'entry-only position with complete entry evidence must pass the entry gate');

// ---- 2. Same entry-only position must NOT pass the closure-time check ----
assert.equal(isVerifiedShadowPosition(entryOnly), false,
  'entry-only position must NOT satisfy the complete (entry+exit) closure proof');

// ---- 3. Fully closed position passes BOTH ----
const closed = makeClosedPos();
assert.equal(isEntryVerifiedShadowPosition(closed), true,
  'closed position passes the entry gate');
assert.equal(isVerifiedShadowPosition(closed), true,
  'closed position passes the complete closure proof');

// ---- 4. Genuinely incomplete ENTRY evidence is rejected by the entry gate ----
// unverified quote source
assert.equal(isEntryVerifiedShadowPosition(makeClosedPos({ quoteSource: 'ESTIMATED_TICK' })), false);
// missing instrument token
assert.equal(isEntryVerifiedShadowPosition(makeClosedPos({ instrumentToken: undefined })), false);
// stale entry quote
const stale = makeClosedPos({ entryQuoteTimestampMs: Date.now() - 20_000 });
assert.equal(isEntryVerifiedShadowPosition(stale), false);
// insufficient entry depth
assert.equal(isEntryVerifiedShadowPosition(makeClosedPos({ executableDepthAtEntry: 5 })), false);
// non-whole-lot quantity (BANKNIFTY lot 15)
const badQty = makeClosedPos({ symbol: 'BANKNIFTY 52000 CE', tradingsymbol: 'BANKNIFTY 52000 CE', quantity: 20, lotSizeAtEntry: 15 });
assert.equal(isEntryVerifiedShadowPosition(badQty), false);
// entry-only with complete entry evidence still passes even when exit fields absent
const bnfEntryOnly = makeClosedPos({
  symbol: 'BANKNIFTY 52000 CE', tradingsymbol: 'BANKNIFTY 52000 CE',
  quantity: 15, lotSizeAtEntry: 15,
  exitInstrumentToken: undefined, bidPriceAtExit: undefined, askPriceAtExit: undefined,
  executableDepthAtExit: undefined, exitQuoteTimestampMs: undefined
});
assert.equal(isEntryVerifiedShadowPosition(bnfEntryOnly), true,
  'BANKNIFTY entry-only position with whole-lot quantity passes the entry gate');

console.log('Shadow entry-time verification: assertions passed.');
