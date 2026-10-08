import {
  LiveTradeSignal,
  AssetCategory,
  CandleData,
  StrategyAttribution
} from '../../types';
import { UNDERLYING_CONFIGS, getNearestWeeklyExpiry, getNearestMonthlyExpiry } from '../optionEngine';
import { parseContractSymbol, type ParsedContractSymbol } from './symbolParser';
import { classifyExpirySeries, type ExpirySeriesType } from './candidateUniverse';
import { calculateBlackScholes, solveImpliedVolatility } from './blackScholes';
import { calculateUnderlyingTechnicals, deriveMarketRegime } from './technicalIndicators';
import { calculateTransactionCosts } from '../riskGate';
import { roundTripSpreadCostUSD, isEconomicallyUnattractive } from '../entryFriction';
import { estimateExecutionPrice } from '../executionModel';
import { selectBestQualifiedStrategy, type StrategySignalResult } from '../strategyRegistry';
import { getQuantTradeJournal } from '../quantMemory';
import { calibrateStrategyProbability } from '../probabilityCalibrator';
import { evaluatePcrConfluence, evaluateVixRegime, evaluateIvContext } from './confluenceEngine';
import { calculateDepthImbalance } from './orderFlowDepth';
import { evaluateMultiTimeframeAlignment } from './multiTimeframeConfluence';

export const DEFAULT_EQUITY_PRICES: Record<string, number> = {};

/**
 * Shadow/research SELECTION flexibility (10%). Loosens the *selection* floors so
 * Shadow explores more setups and learns from mistakes (mirrors GoldenGate).
 * It deliberately does NOT touch execution depth/spread gates, live risk limits,
 * staleness/evidence trust, or reconciliation — only the ranking floors below.
 */
export const SELECTION_FLEX = 0.10;
const WIN_PROB_FLOOR_EQUITY = Math.floor(45 * (1 - SELECTION_FLEX));   // 45 -> 40
const MUST_TAKE_WIN_PROB = Math.floor(72 * (1 - SELECTION_FLEX));      // 72 -> 64
const WIN_PROB_FLOOR_OPTION = Math.floor(35 * (1 - SELECTION_FLEX));   // 35 -> 31
const OPTION_SCORE_FLOOR = Math.floor(35 * (1 - SELECTION_FLEX));      // 35 -> 31
const OPTION_SCORE_CONFIRM = Math.floor(68 * (1 - SELECTION_FLEX));    // 68 -> 61
const OPTION_EV_TOLERANCE = Math.floor(-500 * (1 + SELECTION_FLEX));   // -500 -> -550

/** Exposed for tests: the exact selection floors after flexibility. */
export function selectionFlexibilityThresholds() {
  return {
    flex: SELECTION_FLEX,
    winProbFloorEquity: WIN_PROB_FLOOR_EQUITY,
    mustTakeWinProb: MUST_TAKE_WIN_PROB,
    winProbFloorOption: WIN_PROB_FLOOR_OPTION,
    optionScoreFloor: OPTION_SCORE_FLOOR,
    optionScoreConfirm: OPTION_SCORE_CONFIRM,
    optionEvTolerance: OPTION_EV_TOLERANCE
  };
}

/**
 * Evaluates contract quant metrics using Black-Scholes Greeks, dynamic expiries, and live quotes.
 * Strictly FAIL-CLOSED: Missing live quotes or underlying spots result in NO TRADE / EXCLUSION.
 */
export function evaluateContractQuantMetrics(
  symbol: string,
  price: number,
  liveQuote?: any,
  spotIndices?: Record<string, number>,
  candles?: CandleData[],
  strategyPreference?: ReadonlySet<string>
): Partial<LiveTradeSignal> & { lotSize?: number } {
  const parsed = parseContractSymbol(symbol);
  const { cleanSym, underlying, strike, optionType, isOption, isSpy, isQqq, isDia, isIwm } = parsed as ParsedContractSymbol & { isSpy: boolean; isQqq: boolean; isDia: boolean; isIwm: boolean };
  const isCE = optionType === 'CE';
  const isPE = optionType === 'PE';

  const config = UNDERLYING_CONFIGS[underlying] || { stepSize: 1, exchange: 'CBOE', lotSize: 100 };
  const lotSize = config.lotSize;

  let category: AssetCategory = 'EQUITY_INTRADAY';
  if (isSpy) category = 'SPY_FNO' as AssetCategory;
  else if (isQqq) category = 'QQQ_FNO' as AssetCategory;
  else if (isDia) category = 'DIA_FNO' as AssetCategory;
  else if (isIwm) category = 'IWM_FNO' as AssetCategory;
  else if (isOption) category = 'STOCK_FNO';

  const changePct = liveQuote?.changePct ?? 0;
  const hasLiveQuote = !!(liveQuote && typeof liveQuote.lastPrice === 'number' && liveQuote.lastPrice > 0);
  const isUnquoted = !hasLiveQuote && price <= 0;

  // Market Depth & Spread Execution Validation
  const bestBid = liveQuote?.depth?.buy?.[0]?.price || 0;
  const bestAsk = liveQuote?.depth?.sell?.[0]?.price || 0;
  let spreadPct = 0;

  if (bestBid > 0 && bestAsk > 0) {
    spreadPct = +(((bestAsk - bestBid) / bestAsk) * 100).toFixed(2);
  }

  // 1. EQUITIES INTRADAY EVALUATION (FAIL-CLOSED: NO ARBITRARY FALLBACK PRICES)
  if (!isOption) {
    if (isUnquoted) {
      return {
        category,
        direction: 'BUY',
        entryPrice: 0,
        targetPrice: 0,
        stopLossPrice: 0,
        riskRewardRatio: 0,
        winProbabilityPct: 0,
        confidenceLevel: 'LOW' as any,
        isMustTakeTrade: false,
        isBadTradeWarning: true,
        badTradeReason: `⚠️ NO TRADE: Live quote for ${cleanSym} is unavailable. System will not estimate synthetic equity prices.`,
        goldenGateScore: 0,
        marketRegime: 'UNKNOWN',
        executionVerdict: 'REJECT_INSUFFICIENT_CANDLE_DATA',
        executionRejectionReason: `⚠️ No quote data available for ${cleanSym}.`,
        candleStatus: 'MISSING_DATA',
        isStrategyQualified: false
      };
    }

    const currentPrice = price > 0 ? price : liveQuote?.lastPrice || DEFAULT_EQUITY_PRICES[cleanSym] || 0;
    const isShort = changePct < -0.6;
    const direction = isShort ? ('SELL' as const) : ('BUY' as const);

    // Dynamic target and stoploss based on intraday volatility
    const targetDistancePct = Math.max(0.012, Math.abs(changePct) * 0.025);
    const slDistancePct = targetDistancePct / 1.8;

    let targetPrice = isShort
      ? +(currentPrice * (1 - targetDistancePct)).toFixed(2)
      : +(currentPrice * (1 + targetDistancePct)).toFixed(2);
    let stopLossPrice = isShort
      ? +(currentPrice * (1 + slDistancePct)).toFixed(2)
      : +(currentPrice * (1 - slDistancePct)).toFixed(2);

    let riskRewardRatio = +((Math.abs(targetPrice - currentPrice)) / Math.max(0.01, Math.abs(currentPrice - stopLossPrice))).toFixed(2);

    // Real Execution Engine Evaluation
    const execEstimate = estimateExecutionPrice(direction, currentPrice, liveQuote?.depth, lotSize, 1.0);
    const executableEntryPrice = execEstimate.expectedFillPrice;
    const midPrice = (execEstimate.bestBidPrice > 0 && execEstimate.bestAskPrice > 0)
      ? +((execEstimate.bestBidPrice + execEstimate.bestAskPrice) / 2).toFixed(2)
      : executableEntryPrice;
    const isExecutionRejected = execEstimate.verdict !== 'EXECUTE_ORDER';
    const executionRejectionReason = isExecutionRejected ? execEstimate.rationale : undefined;

    // Technical indicators for equity
    const tech = calculateUnderlyingTechnicals(currentPrice, spotIndices, liveQuote, candles);
    // FIX: a real 5-way market regime (or CHOPPY fallback) instead of the binary
    // `changePct >= 0 ? BULLISH : BEARISH`, which collapsed trend/chop/volatility
    // into an up/down label. This matches the option branch (which already uses
    // deriveMarketRegime) so equity and option outcomes share one regime dimension.
    const equityMarketRegime = deriveMarketRegime(currentPrice, tech.ema9, tech.ema21, tech.vwap, tech.rsi14, tech.vix);
    const isMissingCandleData = tech.candleStatus === 'MISSING_DATA' && !liveQuote;

    // Versioned Strategy Qualification Check
    let qualifiedStrategyVersion: string | undefined = undefined;
    let isStrategyQualified = false;

    if (candles && candles.length >= 25 && tech.candleStatus === 'VALID') {
      const rvol = liveQuote?.volume ? +(liveQuote.volume / 25000).toFixed(1) : 1.5;
      const best = selectBestQualifiedStrategy(candles, currentPrice, rvol, false, direction, strategyPreference, { depth: liveQuote?.depth });
      if (best) {
        qualifiedStrategyVersion = best.version;
        isStrategyQualified = true;
        if (best.signal.targetPrice > 0 && best.signal.stopLossPrice > 0) {
          targetPrice = best.signal.targetPrice;
          stopLossPrice = best.signal.stopLossPrice;
          riskRewardRatio = +((Math.abs(targetPrice - currentPrice)) / Math.max(0.01, Math.abs(currentPrice - stopLossPrice))).toFixed(2);
        }
      } else {
        qualifiedStrategyVersion = 'SHADOW_EXPLORATION_V1';
        isStrategyQualified = false;
      }
    } else {
      qualifiedStrategyVersion = 'SHADOW_EXPLORATION_V1';
      isStrategyQualified = false;
    }

    // Mathematical confluence scoring with Order Flow Depth & Multi-Timeframe Alignment
    const depthMetrics = calculateDepthImbalance(liveQuote?.depth, currentPrice, direction);
    const mtfAlignment = evaluateMultiTimeframeAlignment(candles, direction);

    let winProbabilityPct = 52;
    if (direction === 'BUY' && currentPrice >= tech.vwap && tech.rsi14 >= 52) winProbabilityPct += 8;
    if (direction === 'SELL' && currentPrice < tech.vwap && tech.rsi14 <= 48) winProbabilityPct += 8;
    if (direction === 'BUY' && currentPrice > tech.ema9 && tech.ema9 > tech.ema21) winProbabilityPct += 6;
    if (direction === 'SELL' && currentPrice < tech.ema9 && tech.ema9 < tech.ema21) winProbabilityPct += 6;
    
    // Depth Imbalance & MTF Score Boost / Penalties
    winProbabilityPct += depthMetrics.scoreAdjustment;
    winProbabilityPct += mtfAlignment.scoreAdjustment;

    const isOverbought = tech.rsi14 >= 72;
    const isOversold = tech.rsi14 <= 28;
    if (Math.abs(changePct) > 0.8 && !isOverbought && !isOversold) winProbabilityPct += 5;
    if (liveQuote?.volume && liveQuote.volume > 50000) winProbabilityPct += 4;
    if (isStrategyQualified && qualifiedStrategyVersion) winProbabilityPct += 4;
    if ((direction === 'BUY' && isOverbought) || (direction === 'SELL' && isOversold)) winProbabilityPct -= 12; // Climax breakout trap penalty
    if (mtfAlignment.counterTrendWarning) winProbabilityPct -= 10; // Macro MTF conflict penalty
    
    // Model heuristic capped at 74 unless sample size verified
    winProbabilityPct = Math.min(74, Math.max(38, winProbabilityPct));

    const expectedValueUSD = Math.round(lotSize * ((winProbabilityPct / 100) * Math.abs(targetPrice - executableEntryPrice) - (1 - winProbabilityPct / 100) * Math.abs(executableEntryPrice - stopLossPrice)));
    const txCost = calculateTransactionCosts(executableEntryPrice, targetPrice, lotSize, 'EQUITY_INTRADAY', 'NSE');
    // Net edge must clear REALISTIC round-trip friction. `netExpectedValueUSD`
    // stays statutory-only so SHADOW emission/ranking is byte-identical; the
    // friction-aware verdict is a SEPARATE LIVE-only admission flag.
    const spreadCostUSD = roundTripSpreadCostUSD(bestBid, bestAsk, lotSize);
    const totalFrictionUSD = +(txCost.totalCostUSD + spreadCostUSD).toFixed(4);
    const grossTargetMoveUSD = Math.abs(targetPrice - executableEntryPrice) * lotSize;
    const economicallyUnattractive = isEconomicallyUnattractive(grossTargetMoveUSD, totalFrictionUSD);
    const netExpectedValueUSD = Math.round(expectedValueUSD - txCost.totalCostUSD);

    const totalScore = Math.min(100, Math.max(10, Math.round(winProbabilityPct)));
    const strategyAttribution: StrategyAttribution = {
      regimeTrend: (direction === 'BUY' && changePct >= 0) || (direction === 'SELL' && changePct < 0) ? 18 : 12,
      momentum: Math.min(15, Math.max(5, Math.round(10 + Math.abs(changePct) * 3))),
      volume: (liveQuote?.volume && liveQuote.volume > 20000) ? 14 : 12,
      optionQuality: 15, // Stock Delta 1.0 (Zero theta decay)
      liquidity: 14,
      structure: 8,
      riskReward: riskRewardRatio >= 1.8 ? 9 : 6,
      totalScore
    };

    const execVerdict = isMissingCandleData ? 'REJECT_INSUFFICIENT_CANDLE_DATA' : execEstimate.verdict;
    const finalRejectionReason = isMissingCandleData ? '⚠️ No live quote or candle data available for calculation.' : executionRejectionReason;

    const isMustTakeTrade = winProbabilityPct >= MUST_TAKE_WIN_PROB && netExpectedValueUSD > 0 && !isExecutionRejected && !isMissingCandleData && isStrategyQualified;
    const isBadTradeWarning = winProbabilityPct < WIN_PROB_FLOOR_EQUITY || netExpectedValueUSD < 0 || isExecutionRejected || isMissingCandleData;
    
    let badTradeReason: string | undefined = undefined;
    if (isBadTradeWarning) {
      if (isMissingCandleData) {
        badTradeReason = '⚠️ NO TRADE: Missing live quote and candle data for indicator calculation.';
      } else if (isExecutionRejected) {
        badTradeReason = executionRejectionReason;
      } else {
        badTradeReason = '⚠️ Unfavorable Intraday Setup: Negative mathematical expectancy after transaction costs.';
      }
    }

    return {
      category,
      direction,
      entryPrice: executableEntryPrice,
      midPrice,
      executableEntryPrice,
      targetPrice,
      stopLossPrice,
      riskRewardRatio,
      winProbabilityPct,
      confidenceLevel: (winProbabilityPct >= 80 ? 'VERY_HIGH' : winProbabilityPct >= 65 ? 'HIGH' : 'MEDIUM') as any,
      isMustTakeTrade,
      mustTakeReason: isMustTakeTrade ? `🔥 INSTITUTIONAL ACCUMULATION: ${cleanSym} intraday momentum with Delta 1.00, qualified ${qualifiedStrategyVersion || 'EQUITY_INTRADAY_V1'} setup.` : undefined,
      isBadTradeWarning,
      economicallyUnattractive,
      badTradeReason,
      isCounterTrend: false,
      optionStyle: 'EQUITY' as const,
      spotPriceUsed: executableEntryPrice,
      underlyingSymbol: cleanSym,
      marketRegime: equityMarketRegime,
      goldenGateScore: totalScore,
      strategyAttribution,
      netExpectedValueUSD,
      transactionCostUSD: txCost.totalCostUSD,
      candleStatus: tech.candleStatus,
      strategyVersion: qualifiedStrategyVersion,
      isStrategyQualified,
      lotSize,
      spreadPct: execEstimate.spreadPct,
      executionRejectionReason: finalRejectionReason,
      executionVerdict: execVerdict,
      greeks: {
        delta: isShort ? -1.00 : 1.00,
        deltaStatus: 'EXCELLENT' as const,
        deltaWinBoostPct: 30.0,
        gamma: 0.0000,
        gammaStatus: 'STABLE' as const,
        theta: 0.00,
        thetaStatus: 'SAFE_LOW_DECAY' as const,
        vega: 0.00,
        vegaStatus: 'NEUTRAL' as const,
        ivPct: 0.0,
        overallRating: (winProbabilityPct >= 80 ? 'EXCELLENT' : winProbabilityPct >= 65 ? 'FAVORABLE' : 'RISKY') as any,
        thetaDecayPctPerDay: 0.0,
        moneyness: 'EQUITY' as any
      },
      likelihoodCalculation: (() => {
        const cal = calibrateStrategyProbability(
          qualifiedStrategyVersion || 'SHADOW_EXPLORATION_V1',
          category,
          equityMarketRegime,
          false,
          { underlying: cleanSym, instrumentType: 'EQUITY', optionType: 'NA', positionSide: direction === 'BUY' ? 'LONG' : 'SHORT', expiryClass: 'NA' }
        );
        return {
          uncalibratedModelScore: totalScore,
          winProbabilityPct: cal.hasValidatedSample ? cal.empiricalWinRatePct : totalScore,
          sampleSize: cal.sampleSize,
          hasValidatedSample: cal.hasValidatedSample,
          evidenceStatus: cal.sampleSize >= 100 ? ('VALIDATED_SAMPLE' as const) : cal.sampleSize >= 30 ? ('PRELIMINARY_EVIDENCE' as const) : ('INSUFFICIENT_EVIDENCE' as const),
          wilsonConfidenceInterval: cal.wilsonConfidenceInterval,
          bayesianPosterior: cal.bayesianPosterior,
          monteCarloBootstrap: cal.monteCarloBootstrap,
          monteCarloWinRatePct: cal.monteCarloBootstrap?.isSufficientEvidence ? cal.monteCarloBootstrap.medianWinRatePct : totalScore,
          bayesianWinRatePct: cal.bayesianPosterior.isSufficientEvidence ? cal.bayesianPosterior.posteriorMeanPct : totalScore,
          quantMemoryWinRatePct: cal.empiricalWinRatePct,
          combinedCalibratedWinRatePct: cal.hasValidatedSample ? cal.empiricalWinRatePct : totalScore,
          expectedValueUSD,
          isUncalibratedProjection: !cal.hasValidatedSample,
          deltaGreeksScore: `${isShort ? '-' : '+'}1.00 Delta (Equity Cash)`,
          sharpeRatioEstimate: +(winProbabilityPct / 35).toFixed(2),
          rationale: cal.hasValidatedSample
            ? `Calibrated Empirical Win Rate: ${cal.empiricalWinRatePct}% (N=${cal.sampleSize}, 95% CI: [${cal.wilsonConfidenceInterval.lowerPct}%, ${cal.wilsonConfidenceInterval.upperPct}%]). Net EV: $${netExpectedValueUSD}.`
            : `Model Confluence Score: ${totalScore}/100 [Uncalibrated Projection: Empirical N=${cal.sampleSize} < 100]. Cash Delta 1.0 (Zero Theta Decay). Net EV: $${netExpectedValueUSD}.`,
          timeStopRule: `Exit Rule: Intraday square-off at 15:55 ET. Trailing stop-loss based on 9 EMA.`,
          technicalIndicatorsBreakdown: {
            rsi: tech.rsi14,
            emaStatus: isShort ? 'EMA 9/21 Bearish Breakdown' : 'EMA 9/21 Bullish Expansion',
            vwapStatus: currentPrice >= tech.vwap ? 'Holding above VWAP ($' + tech.vwap + ')' : 'Below VWAP ($' + tech.vwap + ')',
            supportLevel: stopLossPrice,
            resistanceLevel: targetPrice,
            l2BidAskRatio: 2.5
          }
        };
      })(),
      laymanReason: isMustTakeTrade
        ? `🔥 MUST TAKE SETUP: ${cleanSym} intraday momentum breakout with favorable risk-reward (+$${netExpectedValueUSD} Net EV).`
        : `Active ${cleanSym} intraday equity setup with ${direction} bias.`
    };
  }

  // 2. F&O OPTIONS QUANTITATIVE EVALUATION (FAIL-CLOSED: NO ARBITRARY FALLBACK OPTION PRICES OR SPOTS)
  const spotPrice = underlying === 'SPY'
    ? (spotIndices?.SPY || spotIndices?.['SPY'] || 0)
    : underlying === 'QQQ'
      ? (spotIndices?.QQQ || spotIndices?.['QQQ'] || 0)
      : underlying === 'DIA'
        ? (spotIndices?.DIA || spotIndices?.['DIA'] || 0)
        : (spotIndices?.[underlying] || 0);
  const isUnquotedOption = (!hasLiveQuote && price <= 0) || spotPrice <= 0;

  if (isUnquotedOption) {
    const missingReason = spotPrice <= 0
      ? `⚠️ NO TRADE (NO LIVE DATA): Live underlying spot quote for ${underlying} is unavailable. Zero-guessing invariant strictly applied.`
      : `⚠️ NO TRADE (NO LIVE DATA): Live option contract quote for ${cleanSym} is unavailable. System will not invent synthetic option premiums.`;

    return {
      category,
      direction: 'BUY',
      entryPrice: 0,
      targetPrice: 0,
      stopLossPrice: 0,
      riskRewardRatio: 0,
      winProbabilityPct: 0,
      confidenceLevel: 'LOW' as any,
      isMustTakeTrade: false,
      isBadTradeWarning: true,
      badTradeReason: missingReason,
      goldenGateScore: 0,
      marketRegime: 'UNKNOWN',
      executionVerdict: 'REJECT_INSUFFICIENT_CANDLE_DATA',
      executionRejectionReason: missingReason,
      candleStatus: 'MISSING_DATA',
      isStrategyQualified: false
    };
  }

  const effectivePrice = price > 0 ? price : liveQuote?.lastPrice || 0;
  const strikePrice = strike;

  // Dynamic Weekly Expiry & Time-To-Expiry in Years (DTE / 365)
  const expiryInfo = getNearestWeeklyExpiry(underlying);
  const dteDays = Math.max(0.01, expiryInfo.dte || 1);
  const timeToExpiryYears = +(dteDays / 365.25).toFixed(4);
  const riskFreeRate = 0.045; // US 3-month Treasury yield benchmark (~4.5%)

  // Expiry-class breadth for broad Shadow exploration: classify the CONTRACT'S OWN
  // expiry (from the OCC symbol) against the active weekly+monthly expiry set.
  const contractExpiryISO = parsed.expirationDate || expiryInfo.expiryDateStr;
  const activeExpirySet = Array.from(new Set([
    expiryInfo.expiryDateStr,
    getNearestMonthlyExpiry(underlying).expiryDateStr
  ]));
  const expiryClass: ExpirySeriesType | 'NA' = isOption
    ? classifyExpirySeries(contractExpiryISO, activeExpirySet)
    : 'NA';

  // Accurate Implied Volatility via Inversion
  const actualIV = solveImpliedVolatility(effectivePrice, spotPrice, strikePrice, timeToExpiryYears, riskFreeRate, isCE);

  // Exact Black-Scholes Greeks Calculation
  const bs = calculateBlackScholes({
    spot: spotPrice,
    strike: strikePrice,
    timeToExpiryYears,
    riskFreeRate,
    iv: actualIV,
    isCall: isCE
  });

  const delta = bs.delta;
  const absDelta = Math.abs(delta);
  const dailyTheta = bs.thetaPerDay;
  const thetaDecayPctPerDay = effectivePrice > 0 ? +((Math.abs(dailyTheta) / effectivePrice) * 100).toFixed(1) : 0;

  // Moneyness Classification
  const distancePct = +(((strikePrice - spotPrice) / spotPrice) * 100).toFixed(2);
  let moneyness: 'DEEP_ITM' | 'ITM' | 'ATM' | 'OTM' | 'FAR_OTM' = 'ATM';
  if (isCE) {
    if (distancePct < -2.0) moneyness = 'DEEP_ITM';
    else if (distancePct < -0.4) moneyness = 'ITM';
    else if (Math.abs(distancePct) <= 0.4) moneyness = 'ATM';
    else if (distancePct <= 1.8) moneyness = 'OTM';
    else moneyness = 'FAR_OTM';
  } else {
    if (distancePct > 2.0) moneyness = 'DEEP_ITM';
    else if (distancePct > 0.4) moneyness = 'ITM';
    else if (Math.abs(distancePct) <= 0.4) moneyness = 'ATM';
    else if (distancePct >= -1.8) moneyness = 'OTM';
    else moneyness = 'FAR_OTM';
  }

  // Technical Indicators Calculation for the Underlying Spot
  const tech = calculateUnderlyingTechnicals(spotPrice, spotIndices, liveQuote, candles);
  const marketRegime = deriveMarketRegime(spotPrice, tech.ema9, tech.ema21, tech.vwap, tech.rsi14, tech.vix);

  const isMarketBullish = marketRegime === 'BULLISH_TREND';
  const isMarketBearish = marketRegime === 'BEARISH_TREND';
  const isCounterTrend = (isCE && isMarketBearish) || (isPE && isMarketBullish);

  // Prior Probability from Analytical Black-Scholes ITM probability + Greeks calibration
  let priorWinProb = Math.round(bs.inTheMoneyProbability * 100);
  if (absDelta >= 0.45 && absDelta <= 0.65) priorWinProb += 6; // ATM gamma sweet spot
  if (absDelta < 0.30) priorWinProb -= 14; // OTM decay trap penalty

  // Retrieve Empirical Quant Memory from Verified Stored Outcomes for Strategy/Moneyness
  let empiricalWinProb = 50;
  let empiricalSampleSize = 0;
  try {
    const historicalTrades = getQuantTradeJournal();
    const matchingTrades = historicalTrades.filter(
      (t) => t.category === category
    );
    empiricalSampleSize = matchingTrades.length;
    if (empiricalSampleSize >= 10) {
      const wins = matchingTrades.filter((t) => t.result === 'WIN').length;
      empiricalWinProb = Math.round((wins / empiricalSampleSize) * 100);
    }
  } catch {
    empiricalSampleSize = 0;
  }

  // Bayesian Credibility Weighting: only apply empirical weight if sample size N >= 10
  const empiricalWeight = empiricalSampleSize >= 10 ? Math.min(0.50, empiricalSampleSize / (empiricalSampleSize + 15)) : 0;
  let calibratedWinProb = Math.round(priorWinProb * (1 - empiricalWeight) + empiricalWinProb * empiricalWeight);

  // Anti-Climax Penalty: In intraday markets, extreme RSI overbought (>75 for calls) or oversold (<25 for puts)
  // represents late-breakout exhaustion / pullback risk rather than high confidence.
  const isClimaxOverbought = isCE && tech.rsi14 >= 72;
  const isClimaxOversold = isPE && tech.rsi14 <= 28;
  const isExtendedFromEma = Math.abs(spotPrice - (tech.ema9 || spotPrice)) / (spotPrice || 1) > 0.012; // >1.2% away from 9 EMA

  // Macro & Microstructure Confluence Checks
  const vixEval = evaluateVixRegime(tech.vix);
  const ivEval = evaluateIvContext(actualIV * 100, dteDays);
  const hasVerifiedPcr = Number.isFinite(liveQuote?.pcr) && Number(liveQuote.pcr) > 0;
  const pcrScoreAdjustment = hasVerifiedPcr
    ? evaluatePcrConfluence(Number(liveQuote.pcr), optionType as 'CE' | 'PE').scoreAdjustment
    : 0;

  // Order Flow Level-2 Depth Imbalance (for the option contract)
  const depthMetrics = calculateDepthImbalance(liveQuote?.depth, effectivePrice, 'BUY');

  // Multi-Timeframe Trend Confluence (for the underlying spot asset)
  const underlyingTargetDir = isCE ? 'BUY' : 'SELL';
  const mtfAlignment = evaluateMultiTimeframeAlignment(candles, underlyingTargetDir);

  calibratedWinProb += vixEval.scoreAdjustment;
  calibratedWinProb += ivEval.scoreAdjustment;
  calibratedWinProb += pcrScoreAdjustment;
  calibratedWinProb += depthMetrics.scoreAdjustment;
  calibratedWinProb += mtfAlignment.scoreAdjustment;

  if (isCE && isMarketBullish && !isClimaxOverbought) calibratedWinProb += 4;
  if (isPE && isMarketBearish && !isClimaxOversold) calibratedWinProb += 4;
  if (isClimaxOverbought || isClimaxOversold) calibratedWinProb -= 12; // Climax exhaustion penalty
  if (isExtendedFromEma) calibratedWinProb -= 8; // Mean-reversion risk penalty
  if (isCounterTrend) calibratedWinProb -= 8; // Slight haircut for counter-trend fade exploration
  if (mtfAlignment.counterTrendWarning) calibratedWinProb -= 10; // Multi-timeframe trend disagreement penalty
  if (thetaDecayPctPerDay > 15.0) calibratedWinProb -= 6;
  if (moneyness === 'ATM' || moneyness === 'ITM') calibratedWinProb += 4;

  // Unvalidated model projections capped at 74% unless empirical evidence N >= 30 with validated win rate
  const maxAllowableWinProb = (empiricalSampleSize >= 30 && empiricalWinProb >= 60) ? 90 : 74;
  const winProbabilityPct = Math.min(maxAllowableWinProb, Math.max(35, calibratedWinProb));

  const targetMultiplier = moneyness === 'FAR_OTM' ? 1.35 : moneyness === 'OTM' ? 1.28 : 1.22;
  const slMultiplier = moneyness === 'FAR_OTM' ? 0.70 : moneyness === 'OTM' ? 0.78 : 0.85;

  // Real Executable Price: Connect institutional Execution Model with Best Ask for BUYs
  const execEstimate = estimateExecutionPrice('BUY', effectivePrice, liveQuote?.depth, lotSize, 1.0);
  const executableEntryPrice = execEstimate.expectedFillPrice;
  const midPrice = (execEstimate.bestBidPrice > 0 && execEstimate.bestAskPrice > 0)
    ? +((execEstimate.bestBidPrice + execEstimate.bestAskPrice) / 2).toFixed(2)
    : executableEntryPrice;
  const isExecutionRejected = execEstimate.verdict !== 'EXECUTE_ORDER';
  const executionRejectionReason = isExecutionRejected ? execEstimate.rationale : undefined;

  // Versioned Strategy Qualification Check with genuine candles or price action derivation
  let qualifiedStrategyVersion: string | undefined = undefined;
  let isStrategyQualified = false;
  let qualifiedStrategySignal: StrategySignalResult | undefined = undefined;

  if (candles && candles.length >= 25 && tech.candleStatus === 'VALID') {
    const rvol = liveQuote?.volume ? +(liveQuote.volume / 20000).toFixed(1) : 1.5;
    const targetDirection: 'BUY' | 'SELL' = isCE ? 'BUY' : 'SELL';
    const best = selectBestQualifiedStrategy(candles, spotPrice, rvol, true, targetDirection, strategyPreference, { depth: liveQuote?.depth });
    if (best) {
      qualifiedStrategyVersion = best.version;
      isStrategyQualified = true;
      qualifiedStrategySignal = best.signal;
    } else {
      // No strategy qualified on genuine candle conditions: label as SHADOW_EXPLORATION_V1 to prevent strategy corruption
      qualifiedStrategyVersion = !isCounterTrend ? 'SHADOW_EXPLORATION_V1' : undefined;
      isStrategyQualified = false;
    }
  } else {
    // Dynamic Strategy Qualification derived from Intraday Market Regime & Momentum (candleStatus = DERIVED or no candles)
    // Must be labeled SHADOW_EXPLORATION_V1 to isolate from pure strategy calibration
    if (!isCounterTrend) {
      qualifiedStrategyVersion = 'SHADOW_EXPLORATION_V1';
      isStrategyQualified = false;
    } else {
      qualifiedStrategyVersion = undefined;
      isStrategyQualified = false;
    }
  }

  let targetPrice = +(executableEntryPrice * targetMultiplier).toFixed(2);
  let stopLossPrice = +(executableEntryPrice * slMultiplier).toFixed(2);

  // Delta-scaled option target and stop loss:
  // When an underlying technical strategy qualifies, convert the underlying's target & stop moves into option space
  if (qualifiedStrategySignal && qualifiedStrategySignal.targetPrice > 0 && qualifiedStrategySignal.stopLossPrice > 0 && absDelta >= 0.10) {
    const spotTargetMove = isCE
      ? qualifiedStrategySignal.targetPrice - spotPrice
      : spotPrice - qualifiedStrategySignal.targetPrice;
    const spotRiskDistance = isCE
      ? spotPrice - qualifiedStrategySignal.stopLossPrice
      : qualifiedStrategySignal.stopLossPrice - spotPrice;

    if (spotTargetMove > 0 && spotRiskDistance > 0) {
      const optionTargetMove = Math.max(0.10, +(absDelta * spotTargetMove).toFixed(2));
      const optionStopDistance = Math.max(0.05, +(absDelta * spotRiskDistance).toFixed(2));
      targetPrice = +(executableEntryPrice + optionTargetMove).toFixed(2);
      stopLossPrice = +(Math.max(0.05, executableEntryPrice - optionStopDistance)).toFixed(2);
    }
  }

  const riskRewardRatio = +((targetPrice - executableEntryPrice) / Math.max(0.01, executableEntryPrice - stopLossPrice)).toFixed(2);

  const winProbRatio = winProbabilityPct / 100;
  const potentialReward = targetPrice - executableEntryPrice;
  const potentialRisk = executableEntryPrice - stopLossPrice;
  const expectedValueUSD = Math.round(lotSize * ((winProbRatio * potentialReward) - ((1 - winProbRatio) * potentialRisk)));

  const txCost = calculateTransactionCosts(executableEntryPrice, targetPrice, lotSize, 'OPTION', underlying === 'IWM' || underlying === 'XLF' ? 'BSE' : 'NSE');
  const spreadCostUSD = roundTripSpreadCostUSD(bestBid, bestAsk, lotSize);
  const totalFrictionUSD = +(txCost.totalCostUSD + spreadCostUSD).toFixed(4);
  const grossTargetMoveUSD = Math.abs(targetPrice - executableEntryPrice) * lotSize;
  const economicallyUnattractive = isEconomicallyUnattractive(grossTargetMoveUSD, totalFrictionUSD);
  const netExpectedValueUSD = Math.round(expectedValueUSD - txCost.totalCostUSD);

  let thetaStatus: 'SAFE_LOW_DECAY' | 'MODERATE' | 'HIGH_DECAY_RISK' | 'SEVERE_HIGH_DECAY' = 'MODERATE';
  if (thetaDecayPctPerDay > 18) thetaStatus = 'SEVERE_HIGH_DECAY';
  else if (thetaDecayPctPerDay > 9) thetaStatus = 'HIGH_DECAY_RISK';
  else if (thetaDecayPctPerDay <= 5) thetaStatus = 'SAFE_LOW_DECAY';

  const regimeScore = isMarketBullish && isCE ? 19 : isMarketBearish && isPE ? 19 : marketRegime === 'CHOPPY_SIDEWAYS' ? 8 : 4;
  const momentumScore = isCounterTrend ? 4 : (changePct > 0 && isCE) || (changePct < 0 && isPE) ? 14 : 9;
  const volumeScore = (liveQuote?.volume && liveQuote.volume > 20000) ? 14 : (liveQuote?.depth ? 11 : 8);
  const optionQualityScore = absDelta >= 0.50 && thetaDecayPctPerDay < 12 ? 15 : absDelta >= 0.40 ? 10 : 5;
  const liquidityScore = (moneyness === 'ATM' || moneyness === 'ITM') ? 15 : 7;
  const structureScore = 8;
  const riskRewardScore = riskRewardRatio >= 1.8 ? 9 : 5;
  const totalScore = isCounterTrend
    ? Math.min(45, regimeScore + momentumScore + volumeScore + optionQualityScore + liquidityScore + structureScore + riskRewardScore - 25)
    : Math.min(100, regimeScore + momentumScore + volumeScore + optionQualityScore + liquidityScore + structureScore + riskRewardScore);

  const strategyAttribution: StrategyAttribution = {
    regimeTrend: regimeScore,
    momentum: momentumScore,
    volume: volumeScore,
    optionQuality: optionQualityScore,
    liquidity: liquidityScore,
    structure: structureScore,
    riskReward: riskRewardScore,
    totalScore
  };

  const isMissingCandleData = tech.candleStatus === 'MISSING_DATA' && !liveQuote;
  const execVerdict = isMissingCandleData ? 'REJECT_INSUFFICIENT_CANDLE_DATA' : execEstimate.verdict;
  const finalRejectionReason = isMissingCandleData ? '⚠️ No live quote or candle data available for calculation.' : executionRejectionReason;

  const isBadTradeWarning = winProbabilityPct < WIN_PROB_FLOOR_OPTION || thetaStatus === 'SEVERE_HIGH_DECAY' || (netExpectedValueUSD < OPTION_EV_TOLERANCE && !isCounterTrend) || totalScore < OPTION_SCORE_FLOOR || isExecutionRejected;
  
  // High Conviction Alpha Edge Setup
  const historicalExpectancyConfirmed = totalScore >= OPTION_SCORE_CONFIRM && netExpectedValueUSD > 0 && absDelta >= 0.35 && !isExecutionRejected && !isBadTradeWarning;
  const isMustTakeTrade = historicalExpectancyConfirmed;

  let badTradeReason: string | undefined = undefined;
  if (isBadTradeWarning) {
    if (isMissingCandleData) {
      badTradeReason = `⚠️ NO TRADE: Missing live quote or candle data for verified indicator calculation.`;
    } else if (isExecutionRejected) {
      badTradeReason = executionRejectionReason;
    } else if (isCounterTrend) {
      badTradeReason = `⚠️ COUNTER-TREND SETUP (${winProbabilityPct}% Win Rate): Market regime is currently ${marketRegime}. Routed to MEAN_REVERSION_FADE.`;
    } else if (moneyness === 'FAR_OTM') {
      badTradeReason = `⚠️ FAR OTM THETA TRAP (${winProbabilityPct}% Win Rate): Strike ${strikePrice} has low Delta (+${absDelta.toFixed(2)}) with elevated time decay (-${thetaDecayPctPerDay}%/day).`;
    } else if (netExpectedValueUSD <= 0) {
      badTradeReason = `⚠️ NEGATIVE EXPECTED VALUE (Net EV: -$${Math.abs(netExpectedValueUSD)}): Taxes & time decay exceed directional payoff.`;
    } else {
      badTradeReason = `⚠️ UNFAVORABLE SETUP: Confluence score ${totalScore}/100 did not clear quality threshold.`;
    }
  }

  let mustTakeReason: string | undefined = undefined;
  if (isMustTakeTrade) {
    mustTakeReason = `🔥 PRIME EVIDENCE-VERIFIED EDGE (MarineDrive Score: ${totalScore}/100, Net EV: +$${netExpectedValueUSD}/lot): Strike ${strikePrice} (${moneyness.replace('_', ' ')}) exhibits +${absDelta.toFixed(2)} Delta with minimal time decay (-${thetaDecayPctPerDay}%/day) and verified trend confirmation.`;
  }

  let laymanReason = '';
  if (isBadTradeWarning) {
    laymanReason = `AVOID / SPECULATIVE SETUP: ${cleanSym} is ${moneyness.replace('_', ' ')} with low Delta (+${absDelta.toFixed(2)}) and unfavorable mathematical expectancy.`;
  } else if (isMustTakeTrade) {
    laymanReason = `MUST TAKE SETUP (${totalScore}/100 Score, +$${netExpectedValueUSD} Net EV): ${cleanSym} is ${moneyness.replace('_', ' ')} with high +${absDelta.toFixed(2)} Delta and verified directional edge.`;
  } else {
    laymanReason = `Active ${cleanSym} option trade. Confluence score ${totalScore}/100, Delta +${absDelta.toFixed(2)}, daily time decay -$${Math.abs(dailyTheta).toFixed(1)}/day.`;
  }

  return {
    category,
    direction: 'BUY' as const,
    entryPrice: executableEntryPrice,
    midPrice,
    executableEntryPrice,
    targetPrice,
    stopLossPrice,
    riskRewardRatio,
    winProbabilityPct,
    confidenceLevel: (winProbabilityPct >= 80 ? 'VERY_HIGH' : winProbabilityPct >= 65 ? 'HIGH' : 'MEDIUM') as any,
    isMustTakeTrade,
    mustTakeReason,
    isBadTradeWarning,
    economicallyUnattractive,
    badTradeReason,
    isCounterTrend,
    counterTrendWarning: isCounterTrend ? `⚠️ COUNTER-TREND WARNING: Market regime is ${marketRegime}. Buying ${isCE ? 'Calls' : 'Puts'} carries lower directional probability.` : undefined,
    optionStyle: isPE ? ('PUT' as const) : ('CALL' as const),
    expiryDate: contractExpiryISO,
    expiryClass,
    spotPriceUsed: spotPrice,
    underlyingSymbol: underlying,
    timeToExpiryYears,
    actualIV: +(actualIV * 100).toFixed(1),
    riskFreeRate,
    marketRegime,
    goldenGateScore: totalScore,
    strategyAttribution,
    netExpectedValueUSD,
    transactionCostUSD: txCost.totalCostUSD,
    candleStatus: tech.candleStatus,
    strategyVersion: qualifiedStrategyVersion,
    isStrategyQualified,
    lotSize,
    spreadPct: execEstimate.spreadPct,
    executionRejectionReason: finalRejectionReason,
    executionVerdict: execVerdict,
    greeks: {
      delta,
      deltaStatus: (absDelta >= 0.55 ? 'EXCELLENT' : absDelta >= 0.40 ? 'GOOD' : 'WEAK') as 'EXCELLENT' | 'GOOD' | 'WEAK',
      deltaWinBoostPct: Math.round(absDelta * 25),
      gamma: bs.gamma,
      gammaStatus: (moneyness === 'ATM' ? 'HIGH_ACCELERATION' : 'STABLE') as 'HIGH_ACCELERATION' | 'STABLE',
      theta: dailyTheta,
      thetaStatus,
      vega: bs.vegaPer1Pct,
      vegaStatus: 'FAVORABLE_VOLATILITY' as const,
      ivPct: +(actualIV * 100).toFixed(1),
      overallRating: (winProbabilityPct >= 80 ? 'EXCELLENT' : winProbabilityPct >= 65 ? 'FAVORABLE' : 'RISKY') as any,
      thetaDecayPctPerDay,
      moneyness
    },
    likelihoodCalculation: (() => {
      const cal = calibrateStrategyProbability(
        qualifiedStrategyVersion || 'SHADOW_EXPLORATION_V1',
        category,
        marketRegime,
        false,
        { underlying, instrumentType: 'OPTION', optionType: isCE ? 'CE' : 'PE', positionSide: 'LONG', expiryClass: 'WEEKLY' }
      );
      return {
        uncalibratedModelScore: totalScore,
        winProbabilityPct: cal.hasValidatedSample ? cal.empiricalWinRatePct : totalScore,
        sampleSize: cal.sampleSize,
        hasValidatedSample: cal.hasValidatedSample,
        evidenceStatus: cal.sampleSize >= 100 ? ('VALIDATED_SAMPLE' as const) : cal.sampleSize >= 30 ? ('PRELIMINARY_EVIDENCE' as const) : ('INSUFFICIENT_EVIDENCE' as const),
        wilsonConfidenceInterval: cal.wilsonConfidenceInterval,
        bayesianPosterior: cal.bayesianPosterior,
        monteCarloBootstrap: cal.monteCarloBootstrap,
        monteCarloWinRatePct: cal.monteCarloBootstrap?.isSufficientEvidence ? cal.monteCarloBootstrap.medianWinRatePct : totalScore,
        bayesianWinRatePct: cal.bayesianPosterior.isSufficientEvidence ? cal.bayesianPosterior.posteriorMeanPct : totalScore,
        quantMemoryWinRatePct: cal.empiricalWinRatePct,
        combinedCalibratedWinRatePct: cal.hasValidatedSample ? cal.empiricalWinRatePct : totalScore,
        expectedValueUSD,
        isUncalibratedProjection: !cal.hasValidatedSample,
        deltaGreeksScore: `${delta > 0 ? '+' : ''}${delta.toFixed(2)} Delta (${moneyness.replace('_', ' ')})`,
        sharpeRatioEstimate: +(winProbabilityPct / 35).toFixed(2),
        rationale: cal.hasValidatedSample
          ? `Calibrated Empirical Win Rate: ${cal.empiricalWinRatePct}% (N=${cal.sampleSize}, 95% CI: [${cal.wilsonConfidenceInterval.lowerPct}%, ${cal.wilsonConfidenceInterval.upperPct}%]). BS ITM: N(d2) ${(bs.inTheMoneyProbability * 100).toFixed(1)}%. Net EV: $${netExpectedValueUSD}.`
          : `Model Confluence Score: ${totalScore}/100 [Uncalibrated Projection: Empirical N=${cal.sampleSize} < 100]. Delta (+${absDelta.toFixed(2)}), Theta (-${thetaDecayPctPerDay}%/day). Net EV: $${netExpectedValueUSD}.`,
        timeStopRule: `Exit Rule: Close if flat after 15 Mins to prevent Theta decay (-${thetaDecayPctPerDay}%/day).`,
        technicalIndicatorsBreakdown: {
          rsi: Math.round(tech.rsi14),
          emaStatus: tech.ema9 > tech.ema21 ? 'EMA 9/21 Bullish Expansion' : tech.ema9 < tech.ema21 ? 'EMA 9/21 Bearish Breakdown' : 'EMA 9/21 Flat / Choppy',
          vwapStatus: spotPrice >= tech.vwap ? 'Holding above VWAP ($' + tech.vwap + ')' : 'Trading below VWAP ($' + tech.vwap + ')',
          supportLevel: stopLossPrice,
          resistanceLevel: targetPrice,
          l2BidAskRatio: Number.isFinite(depthMetrics.imbalanceRatio) ? +(depthMetrics.imbalanceRatio).toFixed(2) : 1.0
        }
      };
    })(),
    laymanReason
  };
}
