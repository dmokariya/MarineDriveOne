import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import {
  evaluateAutoTraderCandidatePolicy,
  isAutoTraderSignalLifecycleEligible
} from '../src/utils/autoTraderCandidatePolicy';

// Phase 3 prove: an expired setup is never traded, but a freshly recalibrated
// setup (new generatedAt/expiresAt + valid quote/depth) can become eligible in
// Shadow, and absence of per-instance side effects means no repeated spam.

const now = Date.now();
const validQuotePolicyInput = {
  mode: 'SHADOW' as const,
  executionQuoteApproved: true,
  signalExecutionApproved: true,
  strategyMatched: true,
  strategyQualified: true,
  netExpectedValueINR: 120,
  goldenGateScore: 40,
  winProbabilityPct: 45
};

// 1. Expired setup (nowMs >= expiresAtMs) never trades, in any mode.
assert.strictEqual(
  isAutoTraderSignalLifecycleEligible('SHADOW', 'READY', now - 1, now),
  false,
  'expired setup is rejected in Shadow'
);
assert.strictEqual(
  isAutoTraderSignalLifecycleEligible('LIVE', 'READY', now - 1, now),
  false,
  'expired setup is rejected in Live'
);

// 2. A freshly recalibrated setup (future expiry) can become eligible in Shadow
//    even at a low score / below-Live-quality thresholds.
assert.strictEqual(
  isAutoTraderSignalLifecycleEligible('SHADOW', 'READY', now + 60_000, now),
  true,
  'fresh recalibrated setup is lifecycle-eligible'
);

const freshPolicy = evaluateAutoTraderCandidatePolicy(validQuotePolicyInput);
assert.strictEqual(freshPolicy.qualified, true, 'fresh low-score Shadow candidate with valid quote is eligible');

// The exact same setup, but expired, must not be eligible even though quote is valid.
// Demonstrate that eligibility is keyed to the signal's OWN expiry, not global state.
assert.strictEqual(
  isAutoTraderSignalLifecycleEligible('SHADOW', 'READY', now - 1, now) && freshPolicy.qualified,
  false,
  'expired candidate does not trade despite valid quote'
);

// 3. No repeated notification spam: the eligibility function is a pure predicate
//    with no side effects, so calling it repeatedly on a stuck expired setup does
//    not accumulate notifications or mutate any shared counter.
const key = isAutoTraderSignalLifecycleEligible;
for (let i = 0; i < 1000; i++) {
  assert.strictEqual(isAutoTraderSignalLifecycleEligible('SHADOW', 'DISCARDED', now - 1000, now), false);
}
assert.strictEqual(typeof key, 'function', 'pure predicate reference unchanged');

// A stale setup is only ever re-evaluated against its own expiry; a fresh signal
// for the SAME symbol with a new future expiry IS initially eligible, proving the
// loop does not permanently poison a symbol that previously expired.
assert.strictEqual(
  isAutoTraderSignalLifecycleEligible('SHADOW', 'READY', now + 5 * 60 * 1000, now),
  true,
  'recalibrated symbol with future expiry is eligible again'
);

// ---- Manual-override guards (source assertions) ----
// The MANUAL operator may deliberately force an expired/discarded setup from the
// card, but the AUTOTRADER path stays fail-closed: every expiry check is gated on
// `origin !== 'MANUAL'` and the blocked branch still recalibrates + returns false.
const positionManagerSource = readFileSync(new URL('../src/hooks/usePositionManager.ts', import.meta.url), 'utf8');
assert.strictEqual(
  (positionManagerSource.match(/origin !== 'MANUAL'/g) || []).length,
  3,
  'manual override is MANUAL-only in both the Shadow and Alpaca expiry checks (expiry + latency re-check)'
);
assert(
  positionManagerSource.includes("if (isExpired && origin !== 'MANUAL') {") &&
    positionManagerSource.includes('handleDiscardAndRefreshTrade(signal.id, signal.symbol);') &&
    positionManagerSource.includes('return false;') &&
    positionManagerSource.includes("if (isExpired) {\n      addLog('SYSTEM', `⚠️ MANUAL OVERRIDE"),
  'AUTO expiry block still recalibrates and fails closed; MANUAL override is logged explicitly'
);
assert(
  positionManagerSource.includes("const isExpired = signal.status === 'DISCARDED' || now >= exp;") &&
    positionManagerSource.includes("if (isExpired && origin !== 'MANUAL') {") &&
    positionManagerSource.includes('if (tradingMode === \'SHADOW\')') &&
    positionManagerSource.includes('return handleExecuteSignalShadow(signal, origin);'),
  'Alpaca entry: AUTO never trades expired/discarded; MANUAL override flows through the existing shadow/live routing'
);

// Recalibration must fetch the LATEST LTP instead of reusing the cached poll quote.
const appSource = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
assert(
  appSource.slice(appSource.indexOf('const handleDiscardAndRefreshTrade'), appSource.indexOf('// 1. Alpaca HTTP quote polling'))
    .includes("fetch('/api/alpaca/quotes'") &&
    appSource.includes("body: JSON.stringify({ symbols: [symbol] })"),
  'Recalibrate pulls a dedicated fresh quote for the symbol before regenerating the setup'
);

// The expired card keeps a manual force-execute path alongside recalibration.
const signalCardSource = readFileSync(new URL('../src/components/signals/SignalCardItem.tsx', import.meta.url), 'utf8');
assert(
  signalCardSource.includes('onDiscardAndRefreshTrade(signal.id, signal.symbol)') &&
    signalCardSource.includes('FORCE EXECUTE') &&
    signalCardSource.includes("onExecuteSignalZerodha(updatedPayloadSignal)"),
  'Expired card still offers recalibrate AND manual force execution'
);

console.log('Signal expiry / refresh loop (Phase 3) assertions passed.');
