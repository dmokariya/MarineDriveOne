/**
 * US equity Shadow learning proof (no OPRA / paid feed required).
 *
 * Proves that on the free Alpaca IEX feed a genuine equity quote with executable
 * depth can: pass the executable-quote gate, open a VERIFIED Shadow entry, exit
 * against a fresh quote, and become a trusted AUTO learning outcome — WITHOUT
 * option open interest. The SAME quote is rejected when the option OI
 * requirement is applied, proving options stay OPRA/OI-gated while equities do
 * not.
 *
 * Pure / read-only: exercises existing modules; never alters trading behavior.
 */
import assert from 'node:assert/strict';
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
import { evaluateAutoTraderCandidatePolicy } from '../src/utils/autoTraderCandidatePolicy.js';
import type { ActivePosition, LiveTradeSignal } from '../src/types.js';
import type { EmpiricalTradeOutcome } from '../src/utils/probabilityCalibrator.js';
import {
  calibrateStrategyProbability,
  clearStoredEmpiricalOutcomes,
  recordEmpiricalOutcome
} from '../src/utils/probabilityCalibrator.js';

const T0 = Date.now();
const SYMBOL = 'AAPL';
const TOKEN = 'AAPL'; // Alpaca identifies instruments by symbol, not a numeric token.

// Alpaca-shaped equity quote: source ALPACA_LIVE, symbol identity, no OI.
const entryQuote: any = {
  source: 'ALPACA_LIVE',
  instrumentToken: TOKEN,
  lotSize: 1,
  timestampMs: T0 - 1000,
  lastPrice: 220.5,
  changePct: 1.2,
  volume: 5_000_000,
  depth: {
    buy: [{ price: 220.45, quantity: 1200 }],
    sell: [{ price: 220.55, quantity: 1500 }]
  }
};
const exitQuote: any = {
  ...entryQuote,
  lastPrice: 224.0,
  timestampMs: T0 + 1000,
  depth: {
    buy: [{ price: 223.95, quantity: 2000 }],
    sell: [{ price: 224.05, quantity: 1800 }]
  }
};

function makeEquitySignal(): LiveTradeSignal {
  return {
    id: 'sig_equity_1',
    symbol: SYMBOL,
    category: 'EQUITY_INTRADAY' as any,
    assetName: SYMBOL,
    direction: 'BUY',
    timeframe: '5m',
    entryPrice: 220.5,
    currentLtp: 220.5,
    targetPrice: 224.0,
    stopLossPrice: 218.0,
    winProbabilityPct: 60,
    riskRewardRatio: 1.4,
    confidenceLevel: 'MEDIUM',
    indicatorConfluence: ['Price Above VWAP'],
    timestamp: '10:30:00 AM',
    generatedAtMs: T0 - 1000,
    expiresAtMs: T0 + 600000,
    validDurationMins: 15,
    status: 'ACTIVE',
    expectedTimeHorizon: '30 - 90 Mins',
    laymanReason: 'Equity momentum candidate.',
    source: 'ALPACA_LIVE',
    dataTimestampMs: T0 - 1000,
    spotPriceUsed: 220.5,
    underlyingSymbol: SYMBOL,
    marketRegime: 'BULLISH_TREND',
    optionStyle: 'EQUITY',
    goldenGateScore: 55,
    netExpectedValueUSD: 40,
    executionVerdict: 'EXECUTE_ORDER',
    isStrategyQualified: true,
    strategyVersion: 'SHADOW_EXPLORATION_V1',
    zerodhaPayload: {
      tradingsymbol: SYMBOL,
      exchange: 'NASDAQ',
      transaction_type: 'BUY',
      quantity: 1,
      order_type: 'MARKET',
      product: 'default',
      price: 220.5
    }
  } as any;
}

// ---- Regression pin: the exact bug that blocked all Alpaca Shadow entries ----
assert.equal(
  evaluateExecutionQuoteEligibility({
    quote: { ...entryQuote, instrumentToken: undefined },
    direction: 'BUY',
    quantity: 1,
    requireOpenInterest: false,
    nowMs: T0
  }).approved,
  false,
  'a quote without an instrument identity must be rejected (the original blocker)'
);

// ---- Equity quote passes the executable-quote gate (no OI needed) -----------
const equityEligibility = evaluateExecutionQuoteEligibility({
  quote: entryQuote,
  direction: 'BUY',
  quantity: 1,
  requireOpenInterest: false,
  nowMs: T0
});
assert.equal(equityEligibility.approved, true, 'fresh ALPACA_LIVE equity quote with depth is executable');
assert.equal(equityEligibility.fillPrice, 220.55, 'entry fills against verified ask depth');

// Options are still gated: the same quote fails when OI is required.
assert.equal(
  evaluateExecutionQuoteEligibility({
    quote: entryQuote,
    direction: 'BUY',
    quantity: 1,
    requireOpenInterest: true,
    nowMs: T0
  }).approved,
  false,
  'option path still requires open interest (OPRA-gated)'
);

// ---- Shadow policy stays broad for a quote-verified equity candidate --------
assert.equal(
  evaluateAutoTraderCandidatePolicy({
    mode: 'SHADOW',
    executionQuoteApproved: true,
    signalExecutionApproved: true,
    strategyMatched: true,
    netExpectedValueUSD: 40
  }).qualified,
  true,
  'Shadow policy admits a quote-verified equity candidate'
);

// ---- Verified Shadow entry (exit evidence legitimately absent) --------------
const signal = makeEquitySignal();
const entryPrep = prepareShadowPositionEntry(signal, entryQuote, T0);
assert.equal(entryPrep.approved, true, 'verified equity quote produces an approved Shadow entry');
assert.equal(entryPrep.fillPrice, 220.55, 'equity entry fills against verified ask depth');
assert.equal(entryPrep.resolvedLotSize, 1, 'equity lot size is 1 share');
assert.equal(entryPrep.quantity, 4, 'equity Shadow sizes by ~$1000 notional (floor(1000/220.5)=4 shares), not 1');

const openPos: ActivePosition = {
  id: 'pos_eq_001',
  orderId: 'SHD_EQ_001',
  symbol: SYMBOL,
  tradingsymbol: SYMBOL,
  exchange: 'NASDAQ',
  direction: 'BUY',
  quantity: entryPrep.quantity,
  lotSizeAtEntry: entryPrep.resolvedLotSize || 1,
  entryPrice: entryPrep.fillPrice,
  currentPrice: entryPrep.currentLtp,
  unrealizedPnL: 0,
  unrealizedPnLPct: 0,
  isLtpAvailable: true,
  timestamp: new Date(T0).toLocaleTimeString(),
  openedAtMs: T0,
  entryQuoteTimestampMs: entryPrep.entryQuoteTimestampMs,
  bidPriceAtEntry: entryPrep.bestBid,
  askPriceAtEntry: entryPrep.bestAsk,
  executableDepthAtEntry: entryPrep.executableDepth,
  entryDepth: entryQuote.depth.sell.slice(0, 5),
  instrumentToken: entryPrep.instrumentToken,
  quoteSource: 'ALPACA_LIVE',
  mode: 'SHADOW',
  origin: 'AUTO',
  status: 'OPEN',
  strategyVersion: 'SHADOW_EXPLORATION_V1',
  stopLossPrice: entryPrep.slPrice,
  targetPrice: entryPrep.tgPrice
};

assert.equal(isEntryVerifiedShadowPosition(openPos, T0), true, 'equity Shadow entry passes the entry gate');
assert.equal(isVerifiedShadowPosition(openPos, T0), false, 'entry-only equity position is not yet closure-verified');

// ---- Exit against a fresh verified quote -----------------------------------
const monitoredPos: ActivePosition = { ...openPos, currentPrice: 223.5 };
const exitPrep = prepareShadowPositionExit(monitoredPos, exitQuote, 'TARGET_HIT', T0 + 2000);
assert.equal(exitPrep.hasVerifiedExitEvidence, true, 'fresh verified equity quote yields verified exit evidence');
assert.equal(exitPrep.executableExitPrice, 223.95, 'equity exit fills against verified bid depth');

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
  quoteSource: 'ALPACA_LIVE'
};
assert.equal(isVerifiedShadowPosition(closedPos, T0 + 2000), true, 'closed equity trade with complete evidence is verified');

// ---- Trusted learning intake (equity, no OPRA) ------------------------------
const outcome: EmpiricalTradeOutcome = {
  id: 'out_eq_001',
  strategyVersion: 'SHADOW_EXPLORATION_V1',
  symbol: SYMBOL,
  category: 'EQUITY_INTRADAY' as any,
  marketRegime: 'BULLISH_TREND',
  timeBucket: 'OPENING_ORB',
  entryPrice: 220.55,
  exitPrice: 223.95,
  quantity: 1,
  grossPnlUSD: 3.4,
  netPnlUSD: 3.2,
  rMultiple: 1.4,
  costsUSD: 0.2,
  result: 'WIN',
  timestampMs: T0 + 2000,
  tradingMode: 'SHADOW',
  isExecutionVerified: 1,
  quoteSource: 'ALPACA_LIVE',
  depthAvailable: 1,
  executionQuality: 'VERIFIED_SHADOW',
  origin: 'AUTO',
  evidenceProof: {
    direction: 'BUY',
    openedAtMs: T0,
    instrumentToken: TOKEN,
    exitInstrumentToken: TOKEN,
    lotSizeAtEntry: 1,
    bidPriceAtEntry: 220.45,
    askPriceAtEntry: 220.55,
    executableDepthAtEntry: entryPrep.executableDepth,
    entryDepth: entryQuote.depth.sell.slice(0, 5),
    bidPriceAtExit: 223.95,
    askPriceAtExit: 224.05,
    executableDepthAtExit: exitPrep.executableDepthAtExit,
    exitDepth: exitQuote.depth.buy.slice(0, 5),
    entryQuoteTimestampMs: T0 - 1000,
    exitQuoteTimestampMs: T0 + 1000
  }
};

assert.equal(hasCompleteShadowEvidenceProof(outcome), true, 'complete equity entry+exit proof is valid');
assert.equal(isTrustedLearningOutcome(outcome), true, 'verified equity AUTO Shadow outcome is trusted learning (no OPRA required)');

const completeProof = outcome.evidenceProof!;
const untrustedOutcomes: EmpiricalTradeOutcome[] = [
  { ...outcome, id: 'out_eq_fallback', quoteSource: 'ALPACA_FALLBACK' },
  { ...outcome, id: 'out_eq_simulated', quoteSource: 'SHADOW_SIMULATED', executionQuality: 'UNVERIFIED' },
  {
    ...outcome,
    id: 'out_eq_stale',
    evidenceProof: { ...completeProof, exitQuoteTimestampMs: outcome.timestampMs - 10_001 }
  },
  {
    ...outcome,
    id: 'out_eq_incomplete',
    evidenceProof: undefined
  },
  {
    ...outcome,
    id: 'out_eq_bad_lot',
    evidenceProof: { ...completeProof, lotSizeAtEntry: 0 }
  },
  {
    ...outcome,
    id: 'out_eq_no_depth',
    evidenceProof: { ...completeProof, executableDepthAtEntry: 0, entryDepth: [] }
  }
];
for (const candidate of untrustedOutcomes) {
  assert.equal(isTrustedLearningOutcome(candidate), false, `${candidate.id} must not enter learning`);
}

clearStoredEmpiricalOutcomes();
recordEmpiricalOutcome(outcome);
for (const candidate of untrustedOutcomes) recordEmpiricalOutcome(candidate);
const calibration = calibrateStrategyProbability(
  'SHADOW_EXPLORATION_V1',
  'EQUITY_INTRADAY',
  'BULLISH_TREND'
);
assert.equal(calibration.sampleSize, 1, 'calibration admits only the complete fresh Alpaca outcome');
assert.equal(calibration.wins, 1);
assert.equal(calibration.losses, 0);
assert.equal(calibration.empiricalWinRatePct, 100);
assert.equal(calibration.hasValidatedSample, false);
assert.match(calibration.evidenceLabel, /N=1/);
assert.match(calibration.evidenceLabel, /AUTO 1 \/ MANUAL 0/);
clearStoredEmpiricalOutcomes();

console.log('Alpaca equity Shadow learning: assertions passed (equity quote → verified entry → exit → trusted calibration; fallback/stale/incomplete rows excluded).');
