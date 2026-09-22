import assert from 'node:assert/strict';
import { calculateRelativeSpreadPct, isExcessiveSpread } from '../src/utils/entryFriction.js';
import {
  evaluateAutoTraderCandidatePolicy,
  type AutoTraderCandidatePolicyInput
} from '../src/utils/autoTraderCandidatePolicy.js';

let passed = 0;
function test(name: string, fn: () => void): void {
  fn();
  passed += 1;
  console.log(`PASS ${name}`);
}

const baseCandidate: AutoTraderCandidatePolicyInput = {
  mode: 'LIVE',
  executionQuoteApproved: true,
  signalExecutionApproved: true,
  strategyMatched: true,
  strategyQualified: true,
  isMustTakeTrade: false,
  isBadTradeWarning: false,
  isCounterTrend: false,
  netExpectedValueUSD: 500,
  economicallyUnattractive: false,
  delta: 0.52,
  goldenGateScore: 78,
  winProbabilityPct: 65,
  strategyVersion: 'VWAP_PULLBACK_V1',
  etMinutes: 630, // 10:30 ET (midday active trading)
  isOption: true,
  spreadPct: 2.5
};

// 1. Relative spread calculation
test('calculateRelativeSpreadPct computes correct mid-based percentage', () => {
  const pct = calculateRelativeSpreadPct(1.90, 2.10);
  assert.equal(pct, 10.00); // spread 0.20 on mid 2.00 = 10%
});

test('calculateRelativeSpreadPct returns 0 on invalid or inverted quotes', () => {
  assert.equal(calculateRelativeSpreadPct(0, 2.10), 0);
  assert.equal(calculateRelativeSpreadPct(2.10, 1.90), 0);
  assert.equal(calculateRelativeSpreadPct(-1, 2.0), 0);
});

// 2. Spread threshold checks
test('isExcessiveSpread respects option vs equity ceilings', () => {
  // Option: 4% is within 5% ceiling
  const optOk = isExcessiveSpread(2.00, 2.08, true);
  assert.equal(optOk.isExcessive, false);

  // Option: 6% exceeds 5% ceiling
  const optHigh = isExcessiveSpread(2.00, 2.125, true);
  assert.equal(optHigh.isExcessive, true);

  // Equity: 1% is within 1.5% ceiling
  const eqOk = isExcessiveSpread(100.0, 101.0, false);
  assert.equal(eqOk.isExcessive, false);

  // Equity: 2% exceeds 1.5% ceiling
  const eqHigh = isExcessiveSpread(100.0, 102.0, false);
  assert.equal(eqHigh.isExcessive, true);
});

// 3. Candidate Policy Spread Defense Gate
test('candidate policy rejects excessive spread in LIVE mode', () => {
  const result = evaluateAutoTraderCandidatePolicy({
    ...baseCandidate,
    spreadPct: 5.8 // exceeds 5.0% option ceiling in LIVE
  });
  assert.equal(result.qualified, false);
  assert.equal(result.rejectionCategory, 'SPREAD_FRICTION');
  assert.match(result.reason || '', /exceeds LIVE limit/i);
});

test('candidate policy allows acceptable spread in LIVE mode', () => {
  const result = evaluateAutoTraderCandidatePolicy({
    ...baseCandidate,
    spreadPct: 3.2 // within 5.0% option ceiling
  });
  assert.equal(result.qualified, true);
});

test('candidate policy allows wider spread in SHADOW mode within shadow ceiling', () => {
  const result = evaluateAutoTraderCandidatePolicy({
    ...baseCandidate,
    mode: 'SHADOW',
    spreadPct: 6.5 // exceeds 5.0% live limit, but within 8.0% shadow limit
  });
  assert.equal(result.qualified, true);
});

test('candidate policy rejects destructive spread in SHADOW mode above shadow ceiling', () => {
  const result = evaluateAutoTraderCandidatePolicy({
    ...baseCandidate,
    mode: 'SHADOW',
    spreadPct: 9.5 // exceeds 8.0% shadow limit
  });
  assert.equal(result.qualified, false);
  assert.equal(result.rejectionCategory, 'SPREAD_FRICTION');
  assert.match(result.reason || '', /exceeds SHADOW limit/i);
});

// 4. Candidate Policy Session Timing Windows
test('candidate policy rejects entries outside US regular market hours', () => {
  // Pre-market at 08:45 ET (525 mins)
  const pre = evaluateAutoTraderCandidatePolicy({
    ...baseCandidate,
    etMinutes: 525
  });
  assert.equal(pre.qualified, false);
  assert.equal(pre.rejectionCategory, 'SESSION_TIMING');
  assert.match(pre.reason || '', /Outside US regular trading hours/i);

  // After-hours at 16:15 ET (975 mins)
  const post = evaluateAutoTraderCandidatePolicy({
    ...baseCandidate,
    etMinutes: 975
  });
  assert.equal(post.qualified, false);
  assert.equal(post.rejectionCategory, 'SESSION_TIMING');
  assert.match(post.reason || '', /Outside US regular trading hours/i);
});

test('candidate policy restricts non-ORB strategies during 09:30-09:45 ET open discovery window', () => {
  // 09:35 ET = 575 mins
  const vwapAtOpen = evaluateAutoTraderCandidatePolicy({
    ...baseCandidate,
    strategyVersion: 'VWAP_PULLBACK_V1',
    etMinutes: 575
  });
  assert.equal(vwapAtOpen.qualified, false);
  assert.equal(vwapAtOpen.rejectionCategory, 'SESSION_TIMING');
  assert.match(vwapAtOpen.reason || '', /open 15m discovery window/i);

  // ORB_BREAKOUT_V1 is permitted during opening range formation
  const orbAtOpen = evaluateAutoTraderCandidatePolicy({
    ...baseCandidate,
    strategyVersion: 'ORB_BREAKOUT_V1',
    etMinutes: 575
  });
  assert.equal(orbAtOpen.qualified, true);
});

test('candidate policy allows all valid strategies during regular midday session', () => {
  // 11:15 ET = 675 mins
  const vwapMidday = evaluateAutoTraderCandidatePolicy({
    ...baseCandidate,
    strategyVersion: 'VWAP_PULLBACK_V1',
    etMinutes: 675
  });
  assert.equal(vwapMidday.qualified, true);
});

test('candidate policy blocks new entries during closing rotation (15:30-16:00 ET)', () => {
  // 15:40 ET = 940 mins
  const nearClose = evaluateAutoTraderCandidatePolicy({
    ...baseCandidate,
    etMinutes: 940
  });
  assert.equal(nearClose.qualified, false);
  assert.equal(nearClose.rejectionCategory, 'SESSION_TIMING');
  assert.match(nearClose.reason || '', /closing rotation window/i);
});

console.log(`\nAll ${passed} session window and friction guard tests passed.`);
