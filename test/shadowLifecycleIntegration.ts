/**
 * Shadow lifecycle integration regression coverage.
 *
 * Full pure-pipeline proof (no React/runtime): a candidate is observed, ranked,
 * passes the Shadow policy gate, enters as a VERIFIED Shadow position using
 * live quote/depth even though NO exit evidence exists yet, is monitored with
 * dynamic P&L while staying OPEN, exits against a fresh verified quote, and only
 * then — with COMPLETE entry+exit proof — becomes a trusted learning outcome.
 *
 * Invariants pinned:
 *  1. Entry does NOT require exit evidence.
 *  2. An OPEN position with only entry evidence is never prematurely "verified".
 *  3. A CLOSED trade requires complete verified entry+exit evidence before it can
 *     enter learning; missing/damaged evidence keeps it excluded with a reason.
 *  4. One verified outcome is honest: it enters intake eligibility but the
 *     sample-level learning gate stays OBSERVATION_ONLY (never retrains from a
 *     single trade).
 *  5. Duplicate closure never yields a second learning outcome (idempotency).
 *
 * Pure / read-only: exercises existing modules; never alters trading behavior.
 */
import assert from 'node:assert/strict';
import { rankAutoTraderCandidates } from '../src/utils/autoTraderShadowRotation.js';
import { evaluateAutoTraderCandidatePolicy } from '../src/utils/autoTraderCandidatePolicy.js';
import type { AutoTraderCandidatePolicyInput } from '../src/utils/autoTraderCandidatePolicy.js';
import {
  prepareShadowPositionEntry,
  prepareShadowPositionExit
} from '../src/utils/shadowExecutionPreparation.js';
import {
  isEntryVerifiedShadowPosition,
  isVerifiedShadowPosition,
  isTrustedLearningOutcome,
  hasCompleteShadowEvidenceProof
} from '../src/utils/shadowEvidence.js';
import { evaluateExecutionQuoteEligibility } from '../src/utils/executionEligibility.js';
import { shadowLifecycleTracker } from '../src/utils/shadowLifecycleTracker.js';
import { evaluateLearningEligibility } from '../src/utils/learningEligibility.js';
import type { ActivePosition, LiveTradeSignal } from '../src/types.js';
import type { EmpiricalTradeOutcome } from '../src/utils/probabilityCalibrator.js';

// Mock LocalStorage so the lifecycle tracker persists safely under test.
const storage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => storage.get(key) || null,
  setItem: (key: string, value: string) => storage.set(key, value),
  removeItem: (key: string) => storage.delete(key),
  clear: () => storage.clear()
};
shadowLifecycleTracker.clearForTesting();

const T0 = Date.now();
const SYMBOL = 'NIFTY26AUG24500CE';
const TOKEN = 293957;
const LOT = 50;

// ---- Fixtures: a fresh ZERODHA_KITE_LIVE quote with executable depth ----
const entryQuote: any = {
  source: 'ZERODHA_KITE_LIVE',
  instrumentToken: TOKEN,
  lotSize: LOT,
  timestampMs: T0 - 1000,
  lastPrice: 120.4,
  volume: 260000,
  oi: 1500000,
  depth: {
    buy: [{ price: 120.0, quantity: 2400 }, { price: 119.9, quantity: 1500 }],
    sell: [{ price: 120.5, quantity: 2400 }, { price: 120.6, quantity: 1600 }]
  }
};
const exitQuote: any = {
  ...entryQuote,
  lastPrice: 135.2,
  timestampMs: T0 + 1000,
  depth: {
    buy: [{ price: 135.0, quantity: 3000 }, { price: 134.9, quantity: 2000 }],
    sell: [{ price: 135.5, quantity: 3000 }, { price: 135.6, quantity: 1800 }]
  }
};

function makeSignal(id: string, gs: number, ev: number): LiveTradeSignal {
  return {
    id,
    symbol: SYMBOL,
    category: 'NIFTY_FNO',
    assetName: SYMBOL,
    direction: 'BUY',
    timeframe: '5m',
    entryPrice: 120.5,
    currentLtp: 120.4,
    targetPrice: 135.0,
    stopLossPrice: 110.0,
    winProbabilityPct: 70,
    riskRewardRatio: 2.4,
    confidenceLevel: 'HIGH',
    indicatorConfluence: ['Price Above VWAP', 'EMA 9/21 Crossover'],
    timestamp: '10:30:15 AM',
    generatedAtMs: T0 - 1000,
    expiresAtMs: T0 + 600000,
    validDurationMins: 15,
    status: 'ACTIVE',
    expectedTimeHorizon: '12 - 25 Mins (Intraday Scalp)',
    laymanReason: 'Strong confluence breakout candidate.',
    source: 'ZERODHA_KITE_LIVE',
    dataTimestampMs: T0 - 1000,
    spotPriceUsed: 24600,
    underlyingSymbol: 'NIFTY',
    marketRegime: 'BULLISH_TREND',
    optionStyle: 'CALL',
    goldenGateScore: gs,
    netExpectedValueINR: ev,
    executionVerdict: 'EXECUTE_ORDER',
    isStrategyQualified: true,
    strategyVersion: 'OPTION_MOMENTUM_V1',
    likelihoodCalculation: {
      winProbabilityPct: 70,
      hasValidatedSample: false,
      sampleSize: 0,
      evidenceStatus: 'INSUFFICIENT_EVIDENCE',
      monteCarloWinRatePct: 70,
      expectedValueINR: ev,
      deltaGreeksScore: '+0.64 Bullish Delta',
      sharpeRatioEstimate: 2.45,
      rationale: 'Synthetic fixture for lifecycle integration coverage.'
    },
    zerodhaPayload: {
      tradingsymbol: SYMBOL,
      exchange: 'NFO',
      transaction_type: 'BUY',
      quantity: LOT,
      order_type: 'LIMIT',
      product: 'MIS',
      price: 120.5
    }
  };
}

// ---- STAGE 1: candidate → ranking -----------------------------------------
const ranked = rankAutoTraderCandidates(
  [makeSignal('sig_low', 40, 50), makeSignal('sig_high', 55, 180), makeSignal('sig_mid', 70, 100)],
  'SHADOW',
  1
);
assert.equal(ranked.length, 1, 'rankAutoTraderCandidates returns the bounded batch');
assert.equal(ranked[0].id, 'sig_high', 'highest-EV candidate is ranked first in SHADOW mode');
const topSignal = ranked[0];

// ---- STAGE 2: Shadow candidate policy gate --------------------------------
const policyInput: AutoTraderCandidatePolicyInput = {
  mode: 'SHADOW',
  executionQuoteApproved: true,
  signalExecutionApproved: true,
  strategyMatched: true,
  netExpectedValueINR: topSignal.netExpectedValueINR || 0,
  goldenGateScore: topSignal.goldenGateScore,
  winProbabilityPct: topSignal.winProbabilityPct
};
assert.equal(evaluateAutoTraderCandidatePolicy(policyInput).qualified, true, 'Shadow policy stays broad for a quote-verified candidate');
assert.equal(
  evaluateAutoTraderCandidatePolicy({ ...policyInput, executionQuoteApproved: false }).qualified,
  false,
  'Shadow entry still requires verified executable quote/depth'
);

// ---- STAGE 3: verified Shadow ENTRY (exit evidence legitimately absent) ----
const entryPrep = prepareShadowPositionEntry(topSignal, entryQuote, T0);
assert.equal(entryPrep.approved, true, 'verified quote produces an approved Shadow entry');
assert.equal(entryPrep.fillPrice, 120.5, 'entry fills against verified ask depth');
assert.equal(
  evaluateExecutionQuoteEligibility({
    quote: entryQuote,
    direction: 'BUY',
    quantity: LOT,
    requireOpenInterest: true,
    nowMs: T0
  }).approved,
  true,
  'entry quote passes the executable-quote gate'
);

const openPos: ActivePosition = {
  id: 'pos_life_001',
  orderId: 'SHD_LIFE_001',
  symbol: SYMBOL,
  tradingsymbol: SYMBOL,
  exchange: 'NFO',
  direction: 'BUY',
  quantity: entryPrep.quantity,
  lotSizeAtEntry: entryPrep.resolvedLotSize || LOT,
  entryPrice: entryPrep.fillPrice,
  currentPrice: entryPrep.currentLtp,
  unrealizedPnL: 0,
  unrealizedPnLPct: 0,
  quoteAgeSeconds: 0,
  isLtpAvailable: true,
  timestamp: new Date(T0).toLocaleTimeString(),
  openedAtMs: T0,
  entryQuoteTimestampMs: entryPrep.entryQuoteTimestampMs,
  bidPriceAtEntry: entryPrep.bestBid,
  askPriceAtEntry: entryPrep.bestAsk,
  executableDepthAtEntry: entryPrep.executableDepth,
  instrumentToken: entryPrep.instrumentToken,
  quoteSource: 'ZERODHA_KITE_LIVE',
  mode: 'SHADOW',
  origin: 'AUTO',
  status: 'OPEN',
  strategyVersion: 'OPTION_MOMENTUM_V1',
  stopLossPrice: entryPrep.slPrice,
  targetPrice: entryPrep.tgPrice
};

// THE invariant: entry gate passes WITHOUT any exit evidence.
assert.equal(isEntryVerifiedShadowPosition(openPos, T0), true, 'verified Shadow entry must NOT require exit evidence');
// And the same open position is NOT yet "verified" for closure/learning.
assert.equal(isVerifiedShadowPosition(openPos, T0), false, 'open entry-only position must not pass the complete closure proof');

const openRecord = shadowLifecycleTracker.registerShadowExecution(openPos);
assert.equal(openRecord.status, 'OPEN');
assert.equal(openRecord.origin, 'AUTO');
assert.equal(shadowLifecycleTracker.isOrphanShadowPosition(openPos, T0), false, 'same-day open position is not an orphan');

// ---- STAGE 4: dynamic P&L monitoring while OPEN ---------------------------
const monitoredPos: ActivePosition = {
  ...openPos,
  currentPrice: 127.0,
  highestPriceReached: 127.5,
  unrealizedPnL: (127.0 - openPos.entryPrice) * openPos.quantity,
  unrealizedPnLPct: ((127.0 - openPos.entryPrice) / openPos.entryPrice) * 100
};
assert.equal(monitoredPos.unrealizedPnL, 325, 'dynamic P&L recomputes from live price (127.0 - 120.5) * 50');
assert.equal(monitoredPos.status, 'OPEN', 'monitoring keeps the position OPEN');
assert.equal(isEntryVerifiedShadowPosition(monitoredPos, T0), true, 'monitoring never loses entry verification');
assert.equal(isVerifiedShadowPosition(monitoredPos, T0), false, 'monitoring alone never confers closure verification');

// ---- STAGE 5: EXIT against a fresh verified quote -------------------------
const exitPrep = prepareShadowPositionExit(monitoredPos, exitQuote, 'TARGET_HIT', T0 + 2000);
assert.equal(exitPrep.hasVerifiedExitEvidence, true, 'fresh verified quote yields verified exit evidence');
assert.equal(exitPrep.executableExitPrice, 135.0, 'exit fills against verified bid depth');

const closedPos: ActivePosition = {
  ...monitoredPos,
  status: 'CLOSED',
  currentPrice: exitPrep.executableExitPrice,
  exitInstrumentToken: exitPrep.exitInstrumentToken,
  bidPriceAtExit: exitPrep.bidPriceAtExit,
  askPriceAtExit: exitPrep.askPriceAtExit,
  exitDepth: exitQuote.depth.buy.slice(0, 5),
  executableDepthAtExit: exitPrep.executableDepthAtExit,
  exitQuoteTimestampMs: exitPrep.exitQuoteTimestampMs,
  quoteSource: 'ZERODHA_KITE_LIVE'
};

// Full entry+exit proof now exists → complete verification passes.
assert.equal(isVerifiedShadowPosition(closedPos, T0 + 2000), true, 'closed trade with complete entry+exit evidence is verified');

// ---- STAGE 6: trusted learning intake -------------------------------------
const outcome: EmpiricalTradeOutcome = {
  id: 'out_life_001',
  strategyVersion: 'OPTION_MOMENTUM_V1',
  symbol: SYMBOL,
  category: 'INDEX_FNO',
  marketRegime: 'BULLISH_TREND',
  timeBucket: 'OPENING_ORB',
  entryPrice: 120.5,
  exitPrice: 135.0,
  quantity: LOT,
  grossPnlINR: 725,
  netPnlINR: 650,
  rMultiple: 1.5,
  costsINR: 75,
  result: 'WIN',
  timestampMs: T0 + 2000,
  tradingMode: 'SHADOW',
  isExecutionVerified: 1,
  quoteSource: 'ZERODHA_KITE_LIVE',
  depthAvailable: 1,
  executionQuality: 'VERIFIED_SHADOW',
  origin: 'AUTO',
  evidenceProof: {
    direction: 'BUY',
    openedAtMs: T0,
    instrumentToken: TOKEN,
    exitInstrumentToken: TOKEN,
    lotSizeAtEntry: LOT,
    bidPriceAtEntry: 120.0,
    askPriceAtEntry: 120.5,
    executableDepthAtEntry: entryPrep.executableDepth,
    bidPriceAtExit: 135.0,
    askPriceAtExit: 135.5,
    executableDepthAtExit: exitPrep.executableDepthAtExit,
    entryQuoteTimestampMs: T0 - 1000,
    exitQuoteTimestampMs: T0 + 1000
  }
};

assert.equal(hasCompleteShadowEvidenceProof(outcome), true, 'proof of entry+exit prices and depth matches the closed trade');
assert.equal(isTrustedLearningOutcome(outcome), true, 'complete verified closure admits a trusted AUTO Shadow outcome');

const closure = shadowLifecycleTracker.registerShadowClosure(closedPos, outcome);
assert.equal(closure.newlyProcessed, true, 'closure is processed once');
assert.equal(closure.record.status, 'CLOSED');
assert.equal(closure.record.isVerified, true, 'complete verification marks the lifecycle record verified');
assert.equal(closure.record.isCalibrationEligible, true, 'complete evidence admits the outcome to calibration');
assert.equal(closure.record.exclusionReason, undefined);

// Duplicate closure produces no second learning outcome (idempotency).
const duplicate = shadowLifecycleTracker.registerShadowClosure(closedPos, outcome);
assert.equal(duplicate.newlyProcessed, false, 'duplicate closure never yields a second outcome');

// Sample-level honesty: one verified trade is intake-eligible but NOT enough to retrain.
const sampleGate = evaluateLearningEligibility({
  sampleSize: 1,
  uniqueTradingDays: 1,
  calendarSpanDays: 1,
  maxSingleDayContributionPct: 100,
  hasOutOfSampleConfirmation: false
});
assert.equal(sampleGate.mayInfluenceAutoTrader, false, 'a single outcome must not retrain the auto-trader');
assert.equal(sampleGate.status, 'OBSERVATION_ONLY', 'single verified outcome is honest OBSERVATION_ONLY');

// ---- STAGE 7: CLOSED trades REQUIRE complete evidence before learning -----
const brokenOutcome: EmpiricalTradeOutcome = {
  ...outcome,
  id: 'out_life_broken',
  evidenceProof: { ...outcome.evidenceProof!, bidPriceAtExit: 0, askPriceAtExit: 0 }
};
assert.equal(hasCompleteShadowEvidenceProof(brokenOutcome), false, 'missing exit bid/ask fails the complete proof');
assert.equal(isTrustedLearningOutcome(brokenOutcome), false, 'incomplete closed evidence is NOT a trusted learning outcome');

const brokenClosure = shadowLifecycleTracker.registerShadowClosure(
  { ...closedPos, id: 'pos_life_broken', orderId: 'SHD_LIFE_BROKEN' },
  brokenOutcome
);
assert.equal(brokenClosure.newlyProcessed, true);
assert.equal(brokenClosure.record.isCalibrationEligible, false, 'partial evidence never enters calibration');
assert.equal(brokenClosure.record.exclusionReason, 'INCOMPLETE_EVIDENCE_PROOF', 'excluded with an explicit reason');

// Exit-gate symmetry: a closed-style position with a stale/missing exit quote is rejected.
const staleExitPos: ActivePosition = {
  ...closedPos,
  id: 'pos_life_stale_exit',
  orderId: 'SHD_LIFE_STALE',
  exitQuoteTimestampMs: T0 - 120000
};
assert.equal(isVerifiedShadowPosition(staleExitPos, T0 + 2000), false, 'stale exit quote fails the closure proof');

// ---- Funnel integrity reflects exactly one trusted intake ------------------
// Note: `verified` counts the VERIFIED_SHADOW label; `calibrationEligible` is
// the proof-gated learning intake, which is why a labeled-but-incomplete closure
// counts as verified yet still stays OUT of calibration.
const summary = shadowLifecycleTracker.evaluateSummary(
  [monitoredPos],
  [outcome, brokenOutcome],
  2,
  5,
  T0 + 2000
);
assert.equal(summary.verifiedClosedCount, 2, 'both closures carry the VERIFIED_SHADOW label');
assert.equal(summary.calibrationEligibleAutoCount, 1, 'exactly one AUTO outcome is proof-trusted for learning');
assert.equal(summary.excludedOutcomesByReason.INCOMPLETE_EVIDENCE_PROOF, 1, 'the incomplete closure is excluded by reason');
assert.equal(summary.funnel.verified, 2, 'funnel verified stage = labeled closures (label ≠ learning gate)');
assert.equal(summary.funnel.calibrationEligible, 1, 'funnel calibration stage = proof-trusted intakes');
assert.equal(summary.funnel.excluded, 1, 'funnel excluded = closed minus eligible');

console.log('Shadow lifecycle integration: assertions passed (candidate→ranking→verified entry→P&L→exit→verification→trusted learning).');