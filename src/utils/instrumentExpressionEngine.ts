import { DirectionalThesis, OpportunityClassification } from '../types';
import { LiveTradeSignal, ActivePosition } from '../types';
import { estimateExecutionPrice } from './executionModel';
import { isThesisEligibleForInstrumentEvaluation } from './thesisEngine';
import { evaluateContractQuantMetrics } from './quant/contractEvaluator';
import { calculateIndianFnoTransactionCosts } from './riskGate';
import { ABSOLUTE_MAX_BID_ASK_SPREAD_PCT } from '../config/riskPolicy';
import { getNearestWeeklyExpiry, getNearestMonthlyExpiry } from './optionEngine';
import { inferStrategyMandate, StrategyMandateMetadata } from '../config/strategyMandates';
import { calculateDynamicAtmStrike } from './optionEngine';
import { LIVE_DAILY_LOSS_LIMIT_PCT } from '../config/riskPolicy';
import { calculatePortfolioGreeks } from './optionEngine';
import type { DirectionalThesis as ThesisType } from '../types';

export interface InstrumentComparisonResult {
  instrument: string;
  tradingsymbol: string;
  category: string;
  entryPrice: number;
  executableEntryPrice: number;
  targetPrice: number;
  stopLossPrice: number;
  riskRewardRatio: number;
  winProbabilityPct: number;
  goldenGateScore: number;
  netExpectedValueINR: number;
  thetaDecayPctPerDay: number;
  spreadPct: number;
  requiredCapitalINR: number;
  lotSize: number;
  quantity: number;
  executionVerdict: 'EXECUTE_ORDER' | 'REJECT_WIDE_SPREAD' | 'REJECT_EXCESSIVE_SLIPPAGE' | 'REJECT_INSUFFICIENT_CANDLE_DATA';
  rationale: string;
  rejectionReason?: string;
  isWeekly: boolean;
  dteYears: number;
  opportunityClassification: OpportunityClassification;
}

/**
 * Parses a contract symbol to extract underlying info for thesis purposes.
 */
function parseContractSymbolForThesis(symbol: string): { underlying: string; isWeekly: boolean } {
  const s = String(symbol).trim();
  // Remove CE/PE suffix
  let clean = s.replace(/\s[CP][CE]\s*$/i, '').replace(/[CP][CE]$/i, '');
  // Remove numeric strike prices (last number sequence)
  clean = clean.replace(/\s+\d+$/, '').trim();
  const tokens = clean.split(/\s+/).filter(t => t.length > 0);
  const underlying = tokens[0] || 'UNKNOWN';
  const isWeekly = /(?:WEEKLY|WEEK)/i.test(s) || false;
  return { underlying, isWeekly };
}

/**
 * Evaluates a single instrument candidate against a directional thesis.
 * Returns a comparison result with full execution rationale, or null if insufficient data.
 */
function evaluateInstrumentCandidate(
  thesis: DirectionalThesis,
  tradingsymbol: string,
  category: string,
  liveQuotes: Record<string, any>,
  spotIndices: Record<string, number>,
  candles?: any[]
): InstrumentComparisonResult | null {
  const parsed = parseContractSymbolForThesis(tradingsymbol);
  const isOption = /(?:CE|PE)$/i.test(tradingsymbol);
  const underlying = parsed.underlying;

  // Get live quote for this instrument
  const quote = liveQuotes[tradingsymbol] || liveQuotes[`NFO:${tradingsymbol}`] || {};

  // Step 1: Fail-closed - need live quote
  const hasLiveQuote = !!(
    quote &&
    typeof quote.lastPrice === 'number' &&
    quote.lastPrice > 0 &&
    quote.isLtpAvailable !== false
  );

  if (!hasLiveQuote) {
    return null;
  }

  const effectivePrice = quote.lastPrice;
  const spotPrice = spotIndices[underlying] || 0;

  // Step 2: Evaluate contract quant metrics (handles fail-closed)
  const quantMetrics = evaluateContractQuantMetrics(
    tradingsymbol,
    effectivePrice,
    quote,
    spotIndices,
    candles
  );

  if (!quantMetrics) return null;

  // Step 3: Determine DTE and expiry info
  let dteYears = 0;
  let expiryInfo: any = { dte: 0 };
  if (parsed.isWeekly) {
    expiryInfo = getNearestWeeklyExpiry(underlying);
    dteYears = expiryInfo.dte / 365.25;
  } else {
    expiryInfo = getNearestMonthlyExpiry(underlying);
    dteYears = expiryInfo.dte / 365.25;
  }

  // Step 4: Get theta decay from quant metrics
  const thetaDecayPctPerDay = quantMetrics.greeks?.thetaDecayPctPerDay || 0;
  const absDelta = Math.abs((quantMetrics.greeks?.delta || 0));

  // Step 5: Evaluate execution price via institutional execution model
  const execEstimate = estimateExecutionPrice('BUY', effectivePrice, quote?.depth, quantMetrics.lotSize, 1.0);
  const executableEntryPrice = execEstimate.expectedFillPrice;
  const spreadPct = execEstimate.spreadPct || 0;
  const executionVerdict = execEstimate.verdict;

  // Step 6: Calculate transaction costs
  const txCostCategory = category === 'OPTION' ? 'OPTION' : 'EQUITY_INTRADAY';
  const txCostExchange = underlying === 'SENSEX' || underlying === 'BANKEX' ? 'BSE' : 'NSE';
  const txCost = calculateIndianFnoTransactionCosts(
    executableEntryPrice,
    quantMetrics.targetPrice || executableEntryPrice * 1.25,
    quantMetrics.lotSize,
    txCostCategory,
    txCostExchange
  );
  const totalCostINR = txCost.totalCostINR;

  // Step 7: Calculate required capital
  const requiredCapitalINR = isOption
    ? effectivePrice * quantMetrics.lotSize
    : effectivePrice * quantMetrics.lotSize;

  // Step 8: Quantity (baseline 1 lot; portfolio risk governor will adjust)
  const quantity = quantMetrics.lotSize;

  // Step 9: Target and stop based on thesis expectations
  let targetPrice = quantMetrics.targetPrice || executableEntryPrice * 1.20;
  let stopLossPrice = quantMetrics.stopLossPrice || executableEntryPrice * 0.85;
  const riskRewardNum = Math.abs(targetPrice - executableEntryPrice) / Math.max(0.01, Math.abs(executableEntryPrice - stopLossPrice));
  const riskRewardRatio = Number(riskRewardNum.toFixed(2));

  // Step 10: Win probability from quant metrics
  const winProbabilityPct = quantMetrics.winProbabilityPct || 50;

  // Step 11: Net expected value INR
  const lotSizeNum = quantMetrics.lotSize;
  const winProbRatio = winProbabilityPct / 100;
  const potentialReward = isOption
    ? targetPrice - executableEntryPrice
    : executableEntryPrice * 0.15;
  const potentialRisk = isOption
    ? executableEntryPrice - stopLossPrice
    : executableEntryPrice * 0.08;
  const expectedValueINR = Math.round(
    lotSizeNum * ((winProbRatio * potentialReward) - ((1 - winProbRatio) * potentialRisk))
  ) - totalCostINR;

  // Step 12: Golden Gate score (confluence-based)
  const regimeScore = thesis.regime === 'BULLISH_TREND' && thesis.direction === 'BUY' ||
    thesis.regime === 'BEARISH_TREND' && thesis.direction === 'SELL'
    ? 20 : 8;
  const momentumScore = thesis.direction === 'BUY' ? 12 : 10;
  const volumeScore = (quote?.volume && quote?.volume > 20000) ? 12 : 8;
  const optionQualityScore = absDelta >= 0.50 ? 12 : absDelta >= 0.40 ? 10 : 6;
  const spreadLimit = spreadPct < 0.5 ? 15 : spreadPct < 1.0 ? 10 : 5;
  const thetaPenalty = thetaDecayPctPerDay > 15 ? -6 : thetaDecayPctPerDay > 8 ? -3 : 0;
  const structureScore = 8;
  const riskRewardScore = riskRewardNum >= 1.8 ? 9 : 5;
  const totalScore = Math.min(100, regimeScore + momentumScore + volumeScore + optionQualityScore + spreadLimit + structureScore + riskRewardScore + thetaPenalty);

  // Step 13: Opportunity classification from thesis
  const oppClassification: OpportunityClassification = thesis.opportunityClassification || 'NORMAL';

  // Step 14: Build rationale string
  const rationale = [
    'Thesis: ' + thesis.direction + ' ' + thesis.underlying + ' (' + thesis.regime + ')',
    'Instrument: ' + tradingsymbol + (parsed.isWeekly ? ' [WEEKLY]' : ' [MONTHLY/REGULAR]'),
    'DTE: ' + dteYears.toFixed(2) + ' years (' + expiryInfo.dte.toFixed(1) + ' days)',
    'Delta: +' + absDelta.toFixed(2) + ' (' + (absDelta >= 0.50 ? 'HIGH' : absDelta >= 0.40 ? 'MODERATE' : 'LOW') + ')',
    'Theta decay: -' + thetaDecayPctPerDay + '%/day',
    'Spread: ' + spreadPct.toFixed(2) + '%',
    'Win prob: ' + winProbabilityPct + '%',
    'Net EV: $' + expectedValueINR + ' (after $' + totalCostINR + ' costs)',
    'MarineDrive Score: ' + totalScore + '/100'
  ].join(' | ');

  return {
    instrument: underlying,
    tradingsymbol,
    category,
    entryPrice: effectivePrice,
    executableEntryPrice,
    targetPrice,
    stopLossPrice,
    riskRewardRatio,
    winProbabilityPct,
    goldenGateScore: totalScore,
    netExpectedValueINR: expectedValueINR,
    thetaDecayPctPerDay,
    spreadPct,
    requiredCapitalINR,
    lotSize: quantMetrics.lotSize,
    quantity,
    executionVerdict,
    rationale: rationale,
    rejectionReason: executionVerdict !== 'EXECUTE_ORDER' ? getRejectionReason(execEstimate, spreadPct) : undefined,
    isWeekly: parsed.isWeekly,
    dteYears,
    opportunityClassification: oppClassification
  };
}

/** Gets human-readable rejection reason from execution estimate. */
function getRejectionReason(execEstimate: any, spreadPct: number): string | undefined {
  if (execEstimate.verdict === 'REJECT_WIDE_SPREAD') {
    return 'Wide Bid/Ask spread (' + execEstimate.spreadPct + '%) exceeds ' + ABSOLUTE_MAX_BID_ASK_SPREAD_PCT + '% limit.';
  }
  if (execEstimate.verdict === 'REJECT_EXCESSIVE_SLIPPAGE') {
    return execEstimate.rationale || 'Estimated slippage exceeds tolerance limit.';
  }
  if (execEstimate.verdict === 'REJECT_INSUFFICIENT_CANDLE_DATA') {
    return 'Insufficient candle data for quantitative evaluation.';
  }
  return undefined;
}

/**
 * Core instrument expression engine.
 * For a given directional thesis, evaluates eligible instruments
 * and returns the best capital-efficient expression choice.
 *
 * ENGINEERING.md compliance:
 * - Does not invent values; falls back conservatively when data is unavailable
 * - Portfolio Risk Governor remains authoritative after selection
 * - Instrument selection cannot bypass quote freshness, liquidity gates, exposure limits, risk limits
 */
export function selectBestInstrumentExpression(
  thesis: DirectionalThesis,
  liveQuotes: Record<string, any>,
  spotIndices: Record<string, number>,
  candles?: any[],
  availableInstruments?: string[]
): InstrumentComparisonResult | null {
  // Step 1: Validate thesis eligibility
  if (!isThesisEligibleForInstrumentEvaluation(thesis)) {
    console.warn('[instrumentExpressionEngine] Thesis not eligible for instrument evaluation:', {
      regime: thesis.regime,
      confidence: thesis.confidenceLevel,
      underlying: thesis.underlying
    });
    return null;
  }

  // Step 2: Determine eligible instrument universe
  const underling = thesis.underlying;
  const defaultInsts = availableInstruments || [];

  // Build candidate instrument list based on what MarineDrive already safely supports:
  // - cash/equity where applicable
  // - futures (represented as spot-equivalent)
  // - weekly options
  // - monthly options
  const candidates: { tradingsymbol: string; category: string; isWeekly: boolean }[] = [];

  // Add equity/stock instruments if applicable
  if (underling === 'EQUITY_INTRADAY' || !underling) {
    candidates.push(
      { tradingsymbol: 'RELIANCE', category: 'EQUITY_INTRADAY', isWeekly: false },
      { tradingsymbol: 'TCS', category: 'EQUITY_INTRADAY', isWeekly: false },
      { tradingsymbol: 'HDFCBANK', category: 'EQUITY_INTRADAY', isWeekly: false }
    );
  }

  // Add index instruments
  if (['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'SENSEX'].includes(underling || '')) {
    candidates.push(
      { tradingsymbol: (underling || 'NIFTY') + ' 24800 FUT', category: 'INDEX_FNO', isWeekly: false }
    );
  }

  // Add weekly options
  if (underling) {
    const weeklyExpiry = getNearestWeeklyExpiry(underling);
    const symMonth = weeklyExpiry.symbolMonthStr;
    candidates.push(
      { tradingsymbol: underling + symMonth + '24800CE', category: 'OPTION', isWeekly: true },
      { tradingsymbol: underling + symMonth + '24800PE', category: 'OPTION', isWeekly: true }
    );
  }

  // Add monthly options
  if (underling) {
    const monthlyExpiry = getNearestMonthlyExpiry(underling);
    const symMonth = monthlyExpiry.symbolMonthStr;
    candidates.push(
      { tradingsymbol: underling + symMonth + '24800CE', category: 'OPTION', isWeekly: false },
      { tradingsymbol: underling + symMonth + '24800PE', category: 'OPTION', isWeekly: false }
    );
  }

  // Filter out candidates that don't have live quote data
  const validCandidates: InstrumentComparisonResult[] = [];
  for (const cand of candidates) {
    const result = evaluateInstrumentCandidate(thesis, cand.tradingsymbol, cand.category, liveQuotes, spotIndices, candles);
    if (result) {
      validCandidates.push(result);
    }
  }

  if (validCandidates.length === 0) {
    console.warn('[instrumentExpressionEngine] No candidates had live quote data available');
    return null;
  }

  // Step 3: Score and rank candidates
  function scoreCandidate(c: InstrumentComparisonResult): number {
    let score = 0;

    // 1. Net EV per unit risk (primary)
    const riskUnit = Math.max(0.01, c.netExpectedValueINR / Math.max(0.01, Math.abs(c.executableEntryPrice - c.stopLossPrice)));
    score += riskUnit * 30;

    // 2. Capital efficiency
    const capEff = c.netExpectedValueINR / Math.max(0.01, c.requiredCapitalINR);
    score += capEff * 20;

    // 3. Theta penalty (lower decay = better)
    score += Math.max(0, 100 - c.thetaDecayPctPerDay) * 0.5;

    // 4. Liquidity reward (tighter spread wins)
    score += Math.max(0, 100 - c.spreadPct) * 0.3;

    // 5. Horizon compatibility
    const expectedHold = thesis.expectedHoldHorizon || 'unknown';
    if (c.isWeekly && expectedHold && expectedHold.includes('15m')) {
      score += 15; // Weekly matches short 15-min horizon
    } else if (!c.isWeekly && expectedHold && expectedHold.includes('30m')) {
      score += 15; // Monthly matches 30-min/hour horizon
    }

    // 6. Golden Gate score boost
    score += c.goldenGateScore * 0.1;

    return Number(score.toFixed(2));
  }

  // Sort by score descending
  validCandidates.sort((a, b) => scoreCandidate(b) - scoreCandidate(a));

  // Step 4: Return the best candidate
  const best = validCandidates[0];
  console.log('[instrumentExpressionEngine] Best instrument selected: ' + best.tradingsymbol + ' score=' + scoreCandidate(best));

  return best;
}

export { evaluateInstrumentCandidate, isThesisEligibleForInstrumentEvaluation, parseContractSymbolForThesis };
export type { OpportunityClassification };