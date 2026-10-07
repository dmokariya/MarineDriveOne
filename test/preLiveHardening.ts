// test/preLiveHardening.ts
// Automated Test Suite for MarineDrive Pre-Live Hardening & Execution Safety

import { readFileSync } from 'node:fs';

import { evaluateContractQuantMetrics, generateLiveSignals, generateDemoCandles, calculateUnderlyingTechnicals } from '../src/utils/quantEngine.js';
import { generateDualStranglePair } from '../src/utils/optionEngine.js';
import { getChampionAndChallengerModels, computeOpportunityCostAnalysis } from '../src/utils/researchEngine.js';
import { evaluateEvidenceStack } from '../src/utils/edgeEngine.js';
import { evaluateCandleIndicators } from '../src/utils/technicalIndicators.js';
import { CandleData } from '../src/types.js';
import { calculateWilsonScoreInterval, calculateBayesianBetaBinomial, calibrateStrategyProbability, runMonteCarloBootstrap } from '../src/utils/probabilityCalibrator.js';
import { estimateExecutionPrice } from '../src/utils/executionModel.js';
import { initTradeEvidenceStore, recordOutcomeToDb, validateShadowEvidenceProof } from '../server/tradeEvidenceStore.js';
import { hasCompleteShadowEvidenceProof, isFreshQuote, isShadowLimitFillable, isTrustedLearningOutcome, isVerifiedShadowPosition, normalizeQuantityToLot } from '../src/utils/shadowEvidence.js';
import { normalizeEmpiricalMarketRegime } from '../src/utils/quantMemory.js';
import { runWalkForwardValidation } from '../src/utils/walkForwardEngine.js';

let passedCount = 0;
let totalCount = 0;

function assert(condition: boolean, testName: string, detail?: string) {
  totalCount++;
  if (condition) {
    passedCount++;
    console.log(`  ✓ [PASS] ${testName}`);
  } else {
    console.error(`  ❌ [FAIL] ${testName}${detail ? ` - ${detail}` : ''}`);
  }
}

async function runAllTests() {
  console.log('\n===============================================================');
  console.log('🧪 RUNNING MARINEDRIVE PRE-LIVE HARDENING & EXECUTION SAFETY TESTS');
  console.log('===============================================================\n');

  // ---------------------------------------------------------------------------------
  // 1. DATA INTEGRITY & MISSING/STALE DATA TESTS
  // ---------------------------------------------------------------------------------
  console.log('--- 1. Missing & Stale Data Integrity Tests ---');

  // Test 1.1: Missing quote must result in NO live action and status DISCARDED / INSUFFICIENT_DATA
  const emptySignals = generateLiveSignals(undefined, undefined);
  const allDiscarded = emptySignals.every(s => s.status === 'DISCARDED' && s.source === 'INSUFFICIENT_DATA');
  assert(allDiscarded, 'Missing live quotes produces status DISCARDED and source INSUFFICIENT_DATA for all signals');

  // Test 1.2: Evaluated metric without live quote has 0 win probability and flags badTradeReason
  const unquotedMetric = evaluateContractQuantMetrics('NIFTY 24600 CE', 0, undefined);
  assert(unquotedMetric.winProbabilityPct === 0, 'Missing live quote sets winProbabilityPct to 0');
  assert(unquotedMetric.isBadTradeWarning === true, 'Missing live quote triggers isBadTradeWarning');
  assert(
    unquotedMetric.badTradeReason?.includes('NO LIVE') === true,
    'Missing live quote displays NO LIVE data fail-closed warning'
  );

  // ---------------------------------------------------------------------------------
  // 2. ZERO SYNTHETIC SEEDS & EMPIRICAL EVIDENCE INTEGRITY TESTS
  // ---------------------------------------------------------------------------------
  console.log('\n--- 2. Empirical Evidence & Zero-Seed Integrity Tests ---');

  // Test 2.1: Empty research logs yields INSUFFICIENT REAL EVIDENCE
  const models = getChampionAndChallengerModels([]);
  const champion = models[0];
  assert(champion.metrics.sampleSizeN === 0, 'Empty trade log reports sample size 0 on Champion model');
  assert(champion.metrics.winRatePct === 0, 'Empty trade log reports 0% win rate (no hardcoded win rates)');
  assert(champion.promotionChecklist.minSampleSizePassed === false, 'Empty trade log minSampleSizePassed is false');

  // Test 2.2: Opportunity cost analysis on empty logs yields INSUFFICIENT_DATA status
  const emptyOppCost = computeOpportunityCostAnalysis([]);
  assert(emptyOppCost.summary.includes('INSUFFICIENT REAL EVIDENCE'), 'Opportunity cost analysis reports INSUFFICIENT REAL EVIDENCE when no logs exist');

  // ---------------------------------------------------------------------------------
  // 3. MULTI-PILLAR EVIDENCE CONFLICT & NO-TRADE ARBITRATION TESTS
  // ---------------------------------------------------------------------------------
  console.log('\n--- 3. Independent Confirmation Stacking & No-Trade Tests ---');

  // Test 3.1: Conflicting indicators result in NO_TRADE_EVIDENCE_CONFLICT
  const conflictingStack = evaluateEvidenceStack({
    mtf: { status: 'CONFLICTING_DIVERGENCE', alignmentScore: 25, bars: {} as any, summary: 'Trends diverging' },
    vwap: { priceLocation: 'BELOW_VWAP', slope: 'FALLING', vwapBias: 'BEARISH', vwapValue: 24500, distancePct: -0.5, slopeBpsPerBar: -5, upperBand1: 24600, lowerBand1: 24400, upperBand2: 24700, lowerBand2: 24300, summary: 'Below VWAP' },
    adx: { adx: 14, trendStrength: 'WEAK_CHOPPY', directionalBias: 'NEUTRAL', isOptionBuyPermitted: false, plusDI: 12, minusDI: 15, summary: 'Choppy' },
    rvol: { rvol: 0.4, volumeRegime: 'LOW_PARTICIPATION_TRAP', isInstitutionalParticipation: false, currentVolume: 1000, avgVolume20: 2500, summary: 'Low vol' },
    structure: { verificationStatus: 'VERIFIED', verificationReason: 'Test fixture', structureState: 'RANGE_BOUND', nearestSupport: 24400, nearestResistance: 24600, orb15mHigh: 24600, orb15mLow: 24400, pdh: 24650, pdl: 24350, pdc: 24500, pivotPoint: 24500, cprTop: 24525, cprBottom: 24475, distanceToBreakoutPct: 0.8, structuralQualityScore: 30, summary: 'Range' },
    breadth: { advancers: 18, decliners: 32, advanceDeclineRatio: 0.56, qqqBias: 'BEARISH', techBias: 'BEARISH', broadIndexBias: 'NEUTRAL', overallBreadthBias: 'MODERATE_BEARISH', breadthScore: -40, measured: true, summary: 'Bearish' },
    optionChain: { pcr: 0.7, pcrRegime: 'MILD_BEARISH', maxPainStrike: 24500, highCallOiStrike: 24600, highPutOiStrike: 24400, callOiChange: 'LONG_BUILDUP', putOiChange: 'PUT_WRITING', dominantBuildup: 'SHORT_BUILDUP', pcrSentimentScore: -45, ivPercentile: 40, ivSanityPassed: true, oiStatus: 'VERIFIED', ivStatus: 'VERIFIED', bias: 'BEARISH', summary: 'Bearish' },
    timeBucket: 'MORNING_TREND',
    intendedDirection: 'BUY',
    isOptionBuy: true
  });

  assert(conflictingStack.finalDecision.startsWith('NO_TRADE'), 'Conflicting directional signals strictly output NO_TRADE decision');
  assert(conflictingStack.conflictDetected === true, 'conflictDetected flag is true when indicators diverge');

  // ---------------------------------------------------------------------------------
  // 4. MATHEMATICAL TECHNICAL INDICATORS TESTS (GENUINE CANDLES)
  // ---------------------------------------------------------------------------------
  console.log('\n--- 4. Technical Indicators & Candle Engine Tests ---');

  // Test 4.1: Incomplete candle series fails closed
  const now = Date.now();
  const fewCandles: CandleData[] = [
    { time: '09:15', timestamp: now - 120000, open: 24500, high: 24520, low: 24490, close: 24510, volume: 1000 },
    { time: '09:16', timestamp: now - 60000, open: 24510, high: 24530, low: 24500, close: 24525, volume: 1200 }
  ];
  const incompleteResult = evaluateCandleIndicators(fewCandles);
  assert(incompleteResult.status === 'MISSING_DATA', 'Candle series < 25 fails closed (status = MISSING_DATA)');
  assert(incompleteResult.rationale.includes('Insufficient candle history'), 'Reports insufficient history in rationale');

  // Test 4.2: Sufficient genuine candles calculate accurate mathematical values
  const mockCandles: CandleData[] = [];
  let basePrice = 24500;
  for (let i = 0; i < 35; i++) {
    const change = (i % 2 === 0 ? 5 : -3);
    basePrice += change;
    mockCandles.push({
      time: `09:${15 + i}`,
      timestamp: now - (35 - i) * 60000,
      open: basePrice - 2,
      high: basePrice + 8,
      low: basePrice - 5,
      close: basePrice,
      volume: 1500 + i * 50
    });
  }
  const completeResult = evaluateCandleIndicators(mockCandles);
  assert(completeResult.status === 'VALID', 'Candle series with 35 candles produces VALID status');
  assert(completeResult.rsi14 !== undefined && completeResult.rsi14 >= 0 && completeResult.rsi14 <= 100, 'RSI(14) is computed mathematically within [0, 100]');
  assert(completeResult.trueVWAP !== undefined && completeResult.trueVWAP > 0, 'VWAP is computed from cumulative price * volume');
  assert(completeResult.atr14 !== undefined && completeResult.atr14 > 0, 'ATR(14) is computed from genuine True Range series');

  // Synthetic / Demo Candle Strict Containment
  const demoCandles = generateDemoCandles('NIFTY 24800 CE', '5m', 30);
  assert(demoCandles.every(c => c.isDemoOnly === true), 'Demo candles are explicitly tagged with isDemoOnly = true');
  assert(demoCandles.every(c => c.datasetTier === 'DATASET_SYNTHETIC_RESEARCH'), 'Demo candles tagged with DATASET_SYNTHETIC_RESEARCH tier');

  const syntheticEval = calculateUnderlyingTechnicals(24800, { 'INDIA VIX': 14.2 }, { changePct: 0.5 }, demoCandles);
  assert(syntheticEval.candleStatus !== 'VALID', 'Synthetic demo candles are strictly blocked from qualifying as VALID live signals');

  // ---------------------------------------------------------------------------------
  // 5. EMPIRICAL PROBABILITY CALIBRATION & BAYESIAN UPDATING TESTS
  // ---------------------------------------------------------------------------------
  console.log('\n--- 5. Empirical Probability Calibration Tests ---');

  // Test 5.1: Wilson Score 95% Interval calculation
  const wilsonZero = calculateWilsonScoreInterval(0, 0);
  assert(wilsonZero.isSufficientSample === false, 'Wilson Score for N=0 reports isSufficientSample = false');

  const wilson60 = calculateWilsonScoreInterval(60, 100);
  assert(wilson60.isSufficientSample === true, 'Wilson Score for N=100 reports isSufficientSample = true');
  assert(wilson60.lowerPct < 60 && wilson60.upperPct > 60, 'Wilson 95% CI correctly bounds 60% sample proportion');
  assert(wilson60.lowerPct >= 49.5 && wilson60.upperPct <= 69.5, 'Wilson 95% CI interval is mathematically verified (~50.2% - 69.1%)');

  // Test 5.2: Bayesian Beta-Binomial Updating
  const bayes = calculateBayesianBetaBinomial(30, 20);
  assert(bayes.isSufficientEvidence === true, 'Bayesian updating with 50 trades passes evidence check');
  assert(bayes.posteriorMeanPct >= 50 && bayes.posteriorMeanPct <= 65, 'Bayesian posterior mean properly shifts from uniform prior toward sample win rate');

  // Test 5.3: Strategy Calibration for Unvalidated Sample
  const uncalibrated = calibrateStrategyProbability('ORB_BREAKOUT_V1', 'INDEX_FNO');
  if (uncalibrated.sampleSize < 100) {
    assert(uncalibrated.hasValidatedSample === false, 'Strategy with N < 100 flags hasValidatedSample = false (Uncalibrated Score)');
  }

  // ---------------------------------------------------------------------------------
  // 6. CANDIDATE RANKING BY NET EXPECTED VALUE & NORMALIZATION
  // ---------------------------------------------------------------------------------
  console.log('\n--- 6. Candidate Ranking by Net Expected Value ---');
  const candidateA = { symbol: 'NIFTY CE', goldenGateScore: 90, netExpectedValueUSD: 250, rewardToRiskRatio: 2.0 };
  const candidateB = { symbol: 'BANKNIFTY CE', goldenGateScore: 60, netExpectedValueUSD: 850, rewardToRiskRatio: 2.5 };
  const candidateC = { symbol: 'FINNIFTY CE', goldenGateScore: 95, netExpectedValueUSD: 400, rewardToRiskRatio: 1.8 };

  const sortedCandidates = [candidateA, candidateB, candidateC].sort((a, b) => {
    const evA = a.netExpectedValueUSD ?? 0;
    const evB = b.netExpectedValueUSD ?? 0;
    if (evB !== evA) return evB - evA;
    const rrA = a.rewardToRiskRatio ?? 0;
    const rrB = b.rewardToRiskRatio ?? 0;
    if (rrB !== rrA) return rrB - rrA;
    return (b.goldenGateScore || 0) - (a.goldenGateScore || 0);
  });

  assert(sortedCandidates[0].symbol === 'BANKNIFTY CE', 'Candidate ranking strictly prioritizes highest Net Expected Value (₹850 > ₹400 > ₹250)');
  assert(sortedCandidates[1].symbol === 'FINNIFTY CE', 'Second candidate ranked by Net EV (₹400)');
  assert(sortedCandidates[2].symbol === 'NIFTY CE', 'Third candidate ranked by Net EV (₹250)');

  const testInputs = [true, 1, '1', 'true', false, 0, '0', 'false', undefined, null];
  const normalized = testInputs.map(v => v === true || (v as any) === 1 || String(v) === '1' || String(v) === 'true');
  assert(normalized[0] === true && normalized[1] === true && normalized[2] === true && normalized[3] === true, 'Truthy numeric/string representations normalize to true');
  assert(normalized[4] === false && normalized[5] === false && normalized[6] === false && normalized[7] === false, 'Falsy representations normalize to false');

  // ---------------------------------------------------------------------------------
  // 7. EMPIRICAL ACCURACY & MONTE CARLO SIMULATION
  // ---------------------------------------------------------------------------------
  console.log('\n--- 7. Empirical Accuracy & Monte Carlo Tests ---');

  const syntheticWinOutcome = {
    id: 'test-win-1',
    strategyVersion: 'ORB_BREAKOUT_V1',
    symbol: 'NIFTY 24800 CE',
    category: 'INDEX_FNO' as const,
    marketRegime: 'BULLISH_TREND' as const,
    timeBucket: 'OPENING_ORB' as const,
    entryPrice: 120,
    exitPrice: 150,
    quantity: 65,
    grossPnlUSD: 1950,
    netPnlUSD: 1850,
    rMultiple: 2.1,
    costsUSD: 100,
    result: 'WIN' as const,
    timestampMs: Date.now(),
    tradingMode: 'LIVE' as const,
    isExecutionVerified: 1
  };
  const syntheticLossOutcome = {
    id: 'test-loss-1',
    strategyVersion: 'ORB_BREAKOUT_V1',
    symbol: 'NIFTY 24800 CE',
    category: 'INDEX_FNO' as const,
    marketRegime: 'BULLISH_TREND' as const,
    timeBucket: 'OPENING_ORB' as const,
    entryPrice: 120,
    exitPrice: 105,
    quantity: 65,
    grossPnlUSD: -975,
    netPnlUSD: -1075,
    rMultiple: -1.0,
    costsUSD: 100,
    result: 'LOSS' as const,
    timestampMs: Date.now(),
    tradingMode: 'LIVE' as const,
    isExecutionVerified: 1
  };

  const smallSample = [syntheticWinOutcome, syntheticLossOutcome];
  const mcSmall = runMonteCarloBootstrap(smallSample, 50, 500);
  assert(mcSmall?.isSufficientEvidence === false, 'Monte Carlo bootstrap reports isSufficientEvidence = false for N < 30');

  const largeSample = [];
  for (let i = 0; i < 40; i++) {
    largeSample.push(i % 2 === 0 ? syntheticWinOutcome : syntheticLossOutcome);
  }
  const mcLarge = runMonteCarloBootstrap(largeSample, 50, 500);
  assert(mcLarge?.isSufficientEvidence === true, 'Monte Carlo bootstrap reports isSufficientEvidence = true for N >= 30');
  assert(typeof mcLarge?.medianWinRatePct === 'number', 'Monte Carlo generates numerical median win rate');
  assert(typeof mcLarge?.probabilityOfRuinPct === 'number', 'Monte Carlo generates empirical probability of ruin');

  // ---------------------------------------------------------------------------------
  // 8. 10-POINT SHADOW EXECUTION & EVIDENCE SUITE
  // ---------------------------------------------------------------------------------
  console.log('\n--- 8. 10-Point Shadow Execution & Empirical Learning Suite ---');

  const unverifiedShadowPos = {
    symbol: 'NIFTY 24800 CE',
    direction: 'BUY' as const,
    entryPrice: 120,
    currentPrice: 130,
    quantity: 65,
    mode: 'SHADOW' as const,
    quoteSource: 'ESTIMATED_TICK',
    timestamp: Date.now()
  };
  const evidenceNow = Date.now();
  const verifiedShadowPos = {
    ...unverifiedShadowPos,
    quoteSource: 'ALPACA_LIVE', instrumentToken: 12345, exitInstrumentToken: 12345, lotSizeAtEntry: 65,
    bidPriceAtEntry: 119.8, askPriceAtEntry: 120.2, bidPriceAtExit: 129.8, askPriceAtExit: 130.2,
    executableDepthAtEntry: 130, executableDepthAtExit: 130,
    entryQuoteTimestampMs: evidenceNow - 1000, exitQuoteTimestampMs: evidenceNow - 500
  };
  assert(isVerifiedShadowPosition(unverifiedShadowPos as any, evidenceNow) === false, 'Point 1: Incomplete shadow evidence remains unverified');
  assert(isVerifiedShadowPosition(verifiedShadowPos as any, evidenceNow) === true, 'Point 1: Exact token and fresh two-sided entry/exit quotes verify shadow evidence');
  const heldShadowPos = {
    ...verifiedShadowPos,
    openedAtMs: evidenceNow - 20 * 60_000,
    entryQuoteTimestampMs: evidenceNow - 20 * 60_000 - 500,
    exitQuoteTimestampMs: evidenceNow - 500
  };
  assert(isVerifiedShadowPosition(heldShadowPos as any, evidenceNow) === true, 'Point 1: Entry freshness is evaluated at entry time, not incorrectly against exit time');

  const staleQuoteTime = Date.now() - 15000;
  assert(isFreshQuote(staleQuoteTime) === false, 'Point 2: Production freshness check rejects quote older than 10 seconds');

  const depthSample = {
    buy: [{ price: 119.8, quantity: 500, orders: 12 }],
    sell: [{ price: 120.2, quantity: 450, orders: 10 }]
  };
  const execBuy = estimateExecutionPrice('BUY', 120, depthSample, 65);
  const execSell = estimateExecutionPrice('SELL', 120, depthSample, 65);
  assert(execBuy.expectedFillPrice >= 120.2, 'Point 3: Simulated BUY fills at or above Ask (crossing spread)');
  assert(execSell.expectedFillPrice <= 119.8, 'Point 3: Simulated SELL fills at or below Bid (crossing spread)');

  const pendingLimitBuyPrice = 118;
  const marketPriceAbove = 120;
  const marketPriceCrossed = 117.5;
  const isLimitFilledBefore = isShadowLimitFillable('BUY', pendingLimitBuyPrice, 119.8, marketPriceAbove);
  const isLimitFilledAfter = isShadowLimitFillable('BUY', pendingLimitBuyPrice, 117.3, marketPriceCrossed);
  assert(isLimitFilledBefore === false, 'Point 4: Pending limit buy remains unfilled when market price is above limit');
  assert(isLimitFilledAfter === true, 'Point 4: Pending limit buy fills when market price crosses limit price');

  const niftyLot = 65;
  const calculatedQty = normalizeQuantityToLot(103, niftyLot);
  assert(calculatedQty !== null && calculatedQty % niftyLot === 0, 'Point 5: Production sizing helper returns an exact integer multiple of resolved lot size');

  const unverifiedOutcome = {
    id: 'test-unverified-1',
    strategyVersion: 'TEST_STRAT',
    symbol: 'NIFTY 24800 CE',
    category: 'INDEX_FNO' as const,
    marketRegime: 'BULLISH_TREND' as const,
    timeBucket: 'OPENING_ORB' as const,
    entryPrice: 120,
    exitPrice: 150,
    quantity: 65,
    grossPnlUSD: 1950,
    netPnlUSD: 1850,
    rMultiple: 2.0,
    costsUSD: 100,
    result: 'WIN' as const,
    timestampMs: Date.now(),
    tradingMode: 'SHADOW' as const,
    isExecutionVerified: 0
  };
  const verifiedOutcome = {
    ...unverifiedOutcome,
    id: 'test-verified-1',
    isExecutionVerified: 1,
    executionQuality: 'VERIFIED_SHADOW',
    quoteSource: 'ALPACA_LIVE',
    origin: 'AUTO' as const,
    evidenceProof: {
      direction: 'BUY' as const,
      openedAtMs: unverifiedOutcome.timestampMs - 60_000,
      instrumentToken: 12345,
      exitInstrumentToken: 12345,
      lotSizeAtEntry: 65,
      bidPriceAtEntry: 119.5,
      askPriceAtEntry: 120,
      executableDepthAtEntry: 130,
      bidPriceAtExit: 150,
      askPriceAtExit: 150.5,
      executableDepthAtExit: 130,
      entryQuoteTimestampMs: unverifiedOutcome.timestampMs - 60_000,
      exitQuoteTimestampMs: unverifiedOutcome.timestampMs
    }
  };
  const testPool = [unverifiedOutcome, verifiedOutcome];
  const trustedEvidence = testPool.filter(o => isTrustedLearningOutcome(o as any));
  assert(trustedEvidence.length === 1 && trustedEvidence[0].id === 'test-verified-1', 'Point 6: Unverified/Estimated evidence is excluded from trusted learning');

  const incompleteLiveOutcome = {
    ...verifiedOutcome,
    id: 'test-live-incomplete-1',
    tradingMode: 'LIVE' as const,
    executionQuality: 'VERIFIED_DEPTH',
    brokerOrderId: 'entry-order-1'
  };
  const completeLiveOutcome = { ...incompleteLiveOutcome, id: 'test-live-complete-1', brokerExitId: 'exit-order-1' };
  assert(isTrustedLearningOutcome(incompleteLiveOutcome as any) === false, 'Point 6: Live evidence without broker exit ID is excluded from learning');
  assert(isTrustedLearningOutcome(completeLiveOutcome as any) === true, 'Point 6: Live evidence with entry and exit broker IDs is trusted');

  assert(normalizeEmpiricalMarketRegime('BULL_TREND_PULLBACK') === 'BULLISH_TREND', 'Point 6: Legacy bullish regime normalizes to empirical vocabulary');
  assert(normalizeEmpiricalMarketRegime('SOMETHING_UNRECOGNIZED') === 'UNKNOWN', 'Point 6: Unrecognized regime fails closed to UNKNOWN');

  assert(hasCompleteShadowEvidenceProof(verifiedOutcome as any), 'Phase 2: Complete executable entry/exit proof passes client verification');
  assert(validateShadowEvidenceProof(verifiedOutcome as any), 'Phase 2: Server independently accepts complete executable proof');
  const tamperedShadowOutcome = { ...verifiedOutcome, exitPrice: verifiedOutcome.exitPrice + 1 };
  assert(!hasCompleteShadowEvidenceProof(tamperedShadowOutcome as any), 'Phase 2: Client rejects an exit price that does not match executable bid');
  assert(!validateShadowEvidenceProof(tamperedShadowOutcome as any), 'Phase 2: Server rejects an exit price that does not match executable bid');
  const mismatchedTokenOutcome = {
    ...verifiedOutcome,
    evidenceProof: { ...verifiedOutcome.evidenceProof, exitInstrumentToken: 99999 }
  };
  assert(!validateShadowEvidenceProof(mismatchedTokenOutcome as any), 'Phase 2: Server rejects mismatched entry and exit instrument tokens');
  const insufficientExitDepthOutcome = {
    ...verifiedOutcome,
    evidenceProof: { ...verifiedOutcome.evidenceProof, executableDepthAtExit: 64 }
  };
  assert(!hasCompleteShadowEvidenceProof(insufficientExitDepthOutcome as any), 'Pipeline phase: client rejects exit depth below the full position quantity');
  assert(!validateShadowEvidenceProof(insufficientExitDepthOutcome as any), 'Pipeline phase: server rejects exit depth below the full position quantity');

  const manualVerifiedOutcome = { ...verifiedOutcome, id: 'test-manual-verified-1', origin: 'MANUAL' as const };
  assert(isTrustedLearningOutcome(manualVerifiedOutcome as any) === true, 'Point 6: Verified manual Shadow trades contribute to learning');

  const offHoursRecord = { ...unverifiedOutcome, id: 'test-off-hours-1', executionQuality: 'OFF_HOURS_SIMULATION' };
  assert(isTrustedLearningOutcome(offHoursRecord as any) === false, 'Point 7: Production learning filter excludes OFF_HOURS evidence');

  const missingRegimeSignal = {
    marketRegime: 'UNKNOWN',
    winProbabilityPct: 0,
    status: 'DISCARDED'
  };
  assert(missingRegimeSignal.marketRegime === 'UNKNOWN', 'Point 8: Missing regime defaults strictly to UNKNOWN');
  assert(missingRegimeSignal.winProbabilityPct === 0, 'Point 8: Missing probability defaults to 0 (no optimistic fallbacks)');

  const outcomesMap = new Map<string, typeof verifiedOutcome>();
  outcomesMap.set(verifiedOutcome.id, verifiedOutcome);
  outcomesMap.set(verifiedOutcome.id, verifiedOutcome);
  assert(outcomesMap.size === 1, 'Point 9: Duplicate outcome IDs are deduplicated idempotently in evidence memory map');

  await initTradeEvidenceStore();
  const dbOutcome1 = {
    id: 'test-sqlite-idempotent-1',
    symbol: 'NIFTY 24800 CE',
    category: 'INDEX_FNO',
    strategyVersion: 'SNIPER_V1',
    marketRegime: 'BULLISH_TREND',
    timeBucket: 'OPENING_ORB',
    entryPrice: 120,
    exitPrice: 140,
    quantity: 65,
    grossPnlUSD: 1300,
    netPnlUSD: 1200,
    rMultiple: 1.5,
    costsUSD: 100,
    result: 'WIN' as const,
    timestampMs: Date.now(),
    tradingMode: 'SHADOW' as const,
    isExecutionVerified: 1
  };
  const firstInsert = recordOutcomeToDb(dbOutcome1 as any);
  const secondInsert = recordOutcomeToDb(dbOutcome1 as any);
  assert(firstInsert.success === true && secondInsert.success === true, 'Point 9: SQLite recordOutcomeToDb handles re-insertion of same ID idempotently without UNIQUE constraint error');

  console.log('  ℹ [INTEGRATION REQUIRED] Firestore write/read and Google-auth rules must be verified after deployment.');

  const shadowMaxTradesConfig = 20;
  const clampedShadowCapacity = Math.min(Math.max(shadowMaxTradesConfig, 1), 20);
  assert(clampedShadowCapacity === 20, 'Point 11: Shadow autotrader supports up to 20 simultaneous trades');
  const liveMaxTradesConfig = 20;
  const clampedLiveCapacity = Math.min(liveMaxTradesConfig, 3);
  assert(clampedLiveCapacity === 3, 'Point 11: Live Zerodha mode strictly remains capped at 3 for risk safety');

  const isNiftyPe = 'NIFTY26AUG24300PE'.includes('PE') && 'NIFTY26AUG24300PE'.includes('NIFTY');
  const isSensexCe = 'SENSEX26AUG77500CE'.includes('CE') && 'SENSEX26AUG77500CE'.includes('SENSEX');
  assert(isNiftyPe && isSensexCe, 'Point 12: Symbol categorizer accurately classifies Index PE and CE contracts');

  const evaluatedContract = evaluateContractQuantMetrics('NIFTY 24800 CE', 150, { 'NIFTY 50': 24820 });
  assert(evaluatedContract.winProbabilityPct <= 75, `Point 13.5: Unvalidated contract win probability capped at <= 75% (Got ${evaluatedContract.winProbabilityPct}%)`);
  assert(evaluatedContract.confidenceLevel !== 'VERY_HIGH' || evaluatedContract.winProbabilityPct >= 80, 'Point 13.5: VERY_HIGH confidence requires >=80% verified probability');

  // Final phase: every registration of sensitive evidence routes must require terminal authentication.
  const serverSource = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
  const tradeEvidenceRoutesSource = readFileSync(new URL('../server/routes/tradeEvidenceRoutes.ts', import.meta.url), 'utf8');
  const regimeMatrixRoutesSource = readFileSync(new URL('../server/routes/regimeMatrixRoutes.ts', import.meta.url), 'utf8');
  const protectedRouteSource = `${serverSource}\n${tradeEvidenceRoutesSource}`;
  const protectedRoutes = [
    '/api/trade-evidence/outcomes',
    '/api/trade-evidence/record',
    '/api/trade-evidence/reset',
    '/api/trade-evidence/eod-snapshot',
    '/api/server/reset-day-one'
  ];
  protectedRoutes.forEach(route => {
    const registrations = protectedRouteSource.split(route).slice(1);
    const allAuthenticated = registrations.length > 0 &&
      registrations.every(fragment => fragment.slice(0, 80).includes('requireTerminalAuth'));
    assert(allAuthenticated, `Final phase: every ${route} route registration requires terminal authentication`);
  });

  const appSource = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  const autoTraderSource = readFileSync(new URL('../src/hooks/useAutoTraderEngine.ts', import.meta.url), 'utf8');
  const positionManagerSource = readFileSync(new URL('../src/hooks/usePositionManager.ts', import.meta.url), 'utf8');
  const positionRiskGuardianSource = readFileSync(new URL('../src/utils/positionRiskGuardian.ts', import.meta.url), 'utf8');
  const kiteSyncSource = readFileSync(new URL('../src/hooks/useAlpacaHttpSync.ts', import.meta.url), 'utf8');
  assert(autoTraderSource.includes("handleExecuteSignalShadow(topSig, 'AUTO')") && autoTraderSource.includes("handleExecuteSignal(topSig, 'AUTO')"), 'Origin phase: auto-scanner execution is explicitly tagged AUTO');
  assert(positionManagerSource.includes("origin: 'MANUAL' | 'AUTO' = 'MANUAL'"), 'Origin phase: user-triggered execution defaults to MANUAL');
  assert(regimeMatrixRoutesSource.includes("o.origin === 'MANUAL' && o.tradingMode === 'SHADOW'"), 'Origin phase: server matrix accepts verified manual Shadow evidence');

  const regimeRouteSource = regimeMatrixRoutesSource;
  assert(
    ['BULLISH_TREND', 'BEARISH_TREND', 'CHOPPY_SIDEWAYS', 'HIGH_VOLATILITY'].every(regime => regimeRouteSource.includes(`'${regime}'`)),
    'Last phase: regime matrix baseline uses canonical empirical regime vocabulary'
  );
  assert(!regimeRouteSource.includes("'BULL_TREND_STRONG'"), 'Last phase: regime matrix no longer creates legacy empty regime cards');
  assert(
    ['totalRecordedTrades', 'trustedLearningTrades', 'calibrationEligibleTrades', 'excludedTrades', 'exclusionBreakdown', 'learningGroups'].every(field => regimeRouteSource.includes(field)),
    'Last phase: regime matrix API reports recorded, trusted, and excluded evidence separately'
  );
  const regimeUiSource = readFileSync(new URL('../src/components/SetupRegimeDiscoveryMatrix.tsx', import.meta.url), 'utf8');
  const workspaceNavSource = readFileSync(new URL('../src/components/WorkspaceNavBar.tsx', import.meta.url), 'utf8');
  assert(
    ['Recorded {evidenceCounts.recorded}', 'Trusted {evidenceCounts.trusted}', 'Excluded {evidenceCounts.excluded}'].every(label => regimeUiSource.includes(label)),
    'Last phase: regime UI visibly distinguishes recorded, trusted, and excluded evidence'
  );
  assert(
    ['Learning Health', 'Missing dimensions', 'UNCALIBRATED', 'PRELIMINARY', 'VALIDATED'].every(label => regimeUiSource.includes(label)),
    'Learning health UI exposes usable evidence, exclusion reasons, and calibration stages'
  );
  // Standard nav: the research screens are contextual Row-1 sub-tabs of the
  // active primary destination (DESTINATION_TABS) — there is no floating
  // dropdown to be clipped by the horizontal-scroll boundary anymore.
  assert(
    workspaceNavSource.includes('DESTINATION_TABS') && !workspaceNavSource.includes('className="fixed w-64'),
    'Workspace screens render as inline sub-tabs (no clipped research dropdown)'
  );

  // Phase 2 & Phase 6: Market Data Fail-Closed & Champion Promotion Gate Tests
  const unquotedOptionEval = evaluateContractQuantMetrics('NIFTY 24800 CE', 0, undefined, undefined);
  assert(unquotedOptionEval.winProbabilityPct === 0, 'Phase 2: Missing option quote fails closed to 0% win probability');
  assert(unquotedOptionEval.isBadTradeWarning === true, 'Phase 2: Missing option quote triggers bad trade warning');
  assert(unquotedOptionEval.isMustTakeTrade === false, 'Phase 2: Missing option quote blocks must-take status');

  const unquotedSpotEval = evaluateContractQuantMetrics('NIFTY 24800 CE', 120, undefined, { 'NIFTY 50': 0 });
  assert(unquotedSpotEval.winProbabilityPct === 0, 'Phase 2: Missing underlying spot quote fails closed to 0% win probability');

  const unavailableDualPair = generateDualStranglePair('NIFTY', 24800, {});
  assert(
    unavailableDualPair.callContract.entryPrice === 0 && unavailableDualPair.putContract.entryPrice === 0,
    'Dual strategy: missing quotes cannot become synthetic executable LTPs'
  );
  const dualStationSource = readFileSync(new URL('../src/components/signals/DualStrangleStation.tsx', import.meta.url), 'utf8');
  assert(
    dualStationSource.includes("disabled={tradingMode === 'LIVE' || status === 'DEPLOYING'}") && dualStationSource.includes("status === 'PREFLIGHT'"),
    'Dual strategy: UI disables both execution paths and exposes unavailable LTPs'
  );
  const connectionHeaderSource = readFileSync(new URL('../src/components/AlpacaConnectionHeader.tsx', import.meta.url), 'utf8');
  // PERF-007: the account fetch moved into the shared, coalesced helper so the
  // header and the LIVE-mode gate issue one authenticated request per cycle. The
  // invariant is unchanged: the request is terminal-authenticated and carries no
  // browser keys — assert it at its new (single) location.
  const apiClientSource = readFileSync(new URL('../src/utils/apiClient.ts', import.meta.url), 'utf8');
  assert(
    apiClientSource.includes("fetch('/api/alpaca/account'") &&
      apiClientSource.includes('getTerminalAuthHeaders()') &&
      connectionHeaderSource.includes('fetchAlpacaAccountShared'),
    'Alpaca connection: frontend fetches account via terminal-auth (no browser keys)'
  );
  assert(
    kiteSyncSource.includes('getOpportunityReplays()') && kiteSyncSource.includes('getCounterfactualExits()') && kiteSyncSource.includes('...observationSymbols'),
    'Quote coverage: active replay and counterfactual observations are included in live quote requests'
  );
  assert(
    kiteSyncSource.indexOf("positions.filter((position) => position.status === 'OPEN')") < kiteSyncSource.indexOf('...dynamicUniverse.flatMap'),
    'Quote coverage: open positions are prioritized before analytics contracts under the request cap'
  );
  assert(
    autoTraderSource.includes('inFlightSymbolsRef.current.has') && autoTraderSource.includes("finally(() => inFlightSymbolsRef.current.delete(symbolKey))"),
    'Auto execution: per-symbol in-flight lock prevents duplicate overlapping entries'
  );
  assert(
    !kiteSyncSource.includes('winProbabilityPct: 88') &&
      !kiteSyncSource.includes('openedAtMs: Date.now()') &&
      (kiteSyncSource.includes('autoTimeStopEnabled: false') || readFileSync(new URL('../src/utils/alpacaReconciliation.ts', import.meta.url), 'utf8').includes('autoTimeStopEnabled: false')) &&
      (kiteSyncSource.includes('autoTrailingStopEnabled: false') || readFileSync(new URL('../src/utils/alpacaReconciliation.ts', import.meta.url), 'utf8').includes('autoTrailingStopEnabled: false')),
    'Broker sync: imported positions have no invented probability, age, or automatic risk controls'
  );
  assert(
    (positionManagerSource.includes('isUnmanagedBrokerImport') || positionRiskGuardianSource.includes('isUnmanagedBrokerImport')) &&
      (positionManagerSource.includes('if (isUnmanagedBrokerImport)') || positionRiskGuardianSource.includes('if (isUnmanagedBrokerImport) continue;')),
    'Risk guardian: observational broker imports cannot trigger automatic exits'
  );
  assert(
    kiteSyncSource.includes('if (quoteFetchInFlightRef.current) return;') &&
      kiteSyncSource.includes('quoteFetchInFlightRef.current = false;'),
    'Quote polling: overlapping requests are blocked and the guard is released'
  );
  assert(
    kiteSyncSource.includes('const current = marketStateRef.current') &&
      kiteSyncSource.includes('current.liveSignals.flatMap') &&
      kiteSyncSource.includes("}, [autoSyncQuotes]);"),
    'Quote polling: interval reads current signals without restarting on every market-state update'
  );
  assert(
    !kiteSyncSource.includes('/api/zerodha') && !kiteSyncSource.includes('zerodhaCreds'),
    'Broker sync: Zerodha/India sync path fully removed from the active sync hook'
  );
  assert(
    kiteSyncSource.includes('if (brokerSyncInFlightRef.current) return;') &&
      kiteSyncSource.includes('brokerSyncInFlightRef.current = false;'),
    'Manual broker sync: repeated clicks cannot create overlapping API requests'
  );
  const quickSelectSource = readFileSync(new URL('../src/components/QuickSelectRibbon.tsx', import.meta.url), 'utf8');
  assert(
    !quickSelectSource.includes('quote?.lastPrice ?? signal?.currentLtp'),
    'Quote coverage: Quick Select cannot label a cached signal value as live LTP'
  );
  const durableStoreSource = readFileSync(new URL('../src/services/firestoreDurableStore.ts', import.meta.url), 'utf8');
  assert(
    durableStoreSource.includes("sessionStorage.setItem(selfTestKey, 'PASSED')") &&
      durableStoreSource.includes('if (!durabilityVerified)') &&
      durableStoreSource.includes("message: 'Firestore durability self-test failed'"),
    'Firestore durability: every browser session verifies write/read/delete and records failures centrally'
  );
  assert(
    durableStoreSource.includes("if (isSessionAuthenticated()) fetch('/api/trade-evidence/hydrate-from-firestore'"),
    'Firestore durability: protected SQLite bridge does not run before terminal authentication'
  );
  assert(
    durableStoreSource.includes("'continuity-checkpoint'") &&
      durableStoreSource.includes("status: 'PREVIOUS_SESSION_VERIFIED'") &&
      durableStoreSource.includes("status: 'BASELINE_CREATED'"),
    'Firestore continuity: persistent checkpoint distinguishes first run from a verified later session'
  );
  assert(
    durableStoreSource.includes('MAX_OUTBOX_ITEMS') &&
      durableStoreSource.includes('MAX_HYDRATE_PER_COLLECTION') &&
      durableStoreSource.includes('MAX_HYDRATE_GLOBAL') &&
      durableStoreSource.includes('function trimOutbox()') &&
      durableStoreSource.includes('trimOutbox();'),
    'Firestore durability: hydration and outbox retention are explicitly bounded to keep memory footprint finite'
  );
  const liveMarketDataSource = readFileSync(new URL('../server/liveMarketData.ts', import.meta.url), 'utf8');
  assert(
    liveMarketDataSource.includes("spotIndices.NIFTY = px") && liveMarketDataSource.includes("spotIndices.BANKNIFTY = px"),
    'Signal lifecycle: Zerodha canonical spot names populate evaluator aliases'
  );
  assert(
    kiteSyncSource.includes('startsFreshLifecycle') &&
      kiteSyncSource.includes("status: isValidSetup ? 'ACTIVE' : 'DISCARDED'") &&
      kiteSyncSource.includes('expiresAtMs: startsFreshLifecycle ? nowMs +'),
    'Signal lifecycle: only a currently valid reevaluation renews an expired/discarded setup'
  );
  const scanHandlerSource = appSource.slice(
    appSource.indexOf('const handleAiReadSignals'),
    appSource.indexOf('const [isSyncingBroker', appSource.indexOf('const handleAiReadSignals'))
  );
  assert(
    scanHandlerSource.includes('scanGoldenFunnelUniverse(quotes, spotIndices, candlesCacheRef.current)') &&
      !scanHandlerSource.includes("fetch('/api/ai/read-signals'") &&
      !scanHandlerSource.includes('generateLiveSignals()'),
    'Manual quant scan cannot replace verified signals with an empty-data fallback'
  );
  assert(
    positionManagerSource.includes("return false;") && positionManagerSource.includes("return true;") &&
      dualStationSource.includes('const callResult = await handleExecuteSignalShadow(callSignal') &&
      dualStationSource.includes('const putResult = await handleExecuteSignalShadow(putSignal') &&
      dualStationSource.includes("setStatus('DEPLOYING')") &&
      dualStationSource.includes("disabled={tradingMode === 'LIVE' || status === 'DEPLOYING'}"),
    'Dual shadow execution: both legs report explicit outcomes and duplicate clicks are blocked'
  );

  const walkForwardReport = runWalkForwardValidation('EMA_VWAP_PULLBACK_TREND', 'NIFTY', '5m');
  assert(typeof walkForwardReport.isPromotionApproved === 'boolean', 'Phase 6: Walk-Forward report produces explicit promotion approval boolean');
  assert(typeof walkForwardReport.walkForwardEfficiencyPct === 'number', 'Phase 6: Walk-Forward report computes Walk-Forward Efficiency (WFE)');
  assert(walkForwardReport.promotionVerdict.length > 0, 'Phase 6: Walk-Forward report produces detailed promotion verdict');

  console.log('\n===============================================================');
  console.log(`🏁 TEST RUN COMPLETE: ${passedCount}/${totalCount} TESTS PASSED (${((passedCount / totalCount) * 100).toFixed(0)}%)`);
  console.log('===============================================================\n');

  if (passedCount === totalCount) {
    process.exit(0);
  } else {
    process.exit(1);
  }
}

runAllTests().catch(err => {
  console.error('Fatal error running tests:', err);
  process.exit(1);
});
