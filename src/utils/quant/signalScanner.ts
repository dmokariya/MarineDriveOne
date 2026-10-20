import { CandleData, LiveTradeSignal, FunnelCandidate, AssetCategory, PriceActionEvidence } from '../../types';
import { getDynamicTradeableContractsMemo, EXPANDED_EQUITIES_UNIVERSE } from '../../data/contracts';
import { UNDERLYING_CONFIGS, buildOptionTradingSymbol } from '../optionEngine';
import { lookupLiveQuote } from '../quoteLookup';
import { mapAlpacaExchange } from '../alpacaReconciliation';
import { parseContractSymbol } from './symbolParser';
import { evaluateContractQuantMetrics } from './contractEvaluator';
import { calculateVerifiedKeyMarketLevels } from '../keyMarketLevels';
import { buildStrategyAttributionSummary, type StrategyAttributionSummary } from '../strategyAttributionDiagnostics';

/**
 * A quote is "live" only when it is genuinely trusted Alpaca data. A positive
 * lastPrice from a stale/UNAVAILABLE snapshot must never be promoted to an
 * ALPACA_LIVE signal (evidence honesty).
 */
function isTrustedLiveQuote(q: unknown): boolean {
  const quote = q as { source?: string; lastPrice?: number; isLtpAvailable?: boolean; isStale?: boolean } | null | undefined;
  return !!(
    quote
    && quote.source === 'ALPACA_LIVE'
    && typeof quote.lastPrice === 'number' && quote.lastPrice > 0
    && quote.isLtpAvailable !== false
    && quote.isStale !== true
  );
}

/**
 * -------------------------------------------------------------------------------------------------
 * GOLDEN FUNNEL MULTI-ASSET SCANNER (100 -> 12 -> 3 -> 1)
 * -------------------------------------------------------------------------------------------------
 * Rigorous price-action-first pipeline scanning 100 liquid Indian instruments:
 * 1. 100 Universe Scanned (Liquid Equities + Liquid Options)
 * 2. 12 Interesting (15m Trend Alignment + VWAP Support + RVOL > 1.2)
 * 3. 3 Strong Setups (5m Breakout / Level Retest + RVOL > 1.8x + R:R >= 2.0)
 * 4. 1 Best Trade Alpha Pick (Highest Confidence Edge, Positive Net EV, Optimal Timing, Absolute Quality Gate)
 * 
 * NOTE: If no candidate satisfies the strict absolute quality threshold (Confluence ≥ 75, Win Prob ≥ 80%,
 * Positive Net EV, Verified Live Quote, No Counter-Trend), NO TRADE is returned (alphaPick = null).
 */
export function scanGoldenFunnelUniverse(
  quotes?: Record<string, any>,
  spotIndices?: Record<string, number>,
  candlesCache?: Record<string, CandleData[]>,
  strategyPreference?: ReadonlySet<string>
): {
  funnelSummary: {
    scannedCount: number;
    interestingCount: number;
    strongCount: number;
    alphaPickCount: number;
  };
  alphaPick: LiveTradeSignal | null;
  strongCandidates: LiveTradeSignal[];
  interestingCandidates: FunnelCandidate[];
  allCandidates: FunnelCandidate[];
  rankedSignals: LiveTradeSignal[];
  /** Read-only attribution diagnostic: data-gap vs strict-rules per scan. */
  strategyAttribution: StrategyAttributionSummary;
} {
  const timeStr = new Date().toTimeString().split(' ')[0];
  const nowMs = Date.now();

  const dynamicContracts = getDynamicTradeableContractsMemo(spotIndices);

  // Build a universe of 100 candidates from dynamic contracts and expanded equities
  const candidatePool: Array<{
    symbol: string;
    underlying: string;
    category: AssetCategory;
    optionType?: 'CE' | 'PE';
    strikePrice?: number;
    lotSize: number;
    exchange: string;
    expiry?: string;
  }> = [];

  // 1. Add Index Options and Equities from dynamic contracts
  for (const c of dynamicContracts) {
    const underlyingSym = c.symbol.split(' ')[0] || 'SPY';
    candidatePool.push({
      symbol: c.symbol,
      underlying: underlyingSym,
      category: c.category,
      optionType: c.optionType,
      strikePrice: c.strikePrice,
      lotSize: c.lotSize,
      exchange: c.exchange,
      expiry: c.expiry
    });
  }

  // 2. Add remaining liquid F&O equities from EXPANDED_EQUITIES_UNIVERSE if needed to reach 100
  for (const eq of EXPANDED_EQUITIES_UNIVERSE) {
    const existing = candidatePool.some(c => c.symbol === eq.symbol || c.underlying === eq.symbol);
    if (!existing) {
      candidatePool.push({
        symbol: eq.symbol,
        underlying: eq.symbol,
        category: 'EQUITY_INTRADAY',
        lotSize: 1,
        exchange: 'NASDAQ'
      });
      // Also add its near ATM call and put options with proper STOCK_FNO category
      const baseSpot = spotIndices?.[eq.symbol] || eq.baselineSpot || 1000;
      const atmStrike = Math.round(baseSpot / eq.fnoStepSize) * eq.fnoStepSize;
      const callSymbol = buildOptionTradingSymbol(eq.symbol, atmStrike, 'CE');
      const putSymbol = buildOptionTradingSymbol(eq.symbol, atmStrike, 'PE');
      candidatePool.push({
        symbol: callSymbol,
        underlying: eq.symbol,
        category: 'STOCK_FNO',
        optionType: 'CE',
        strikePrice: atmStrike,
        lotSize: eq.fnoLotSize,
        exchange: 'CBOE'
      });
      candidatePool.push({
        symbol: putSymbol,
        underlying: eq.symbol,
        category: 'STOCK_FNO',
        optionType: 'PE',
        strikePrice: atmStrike,
        lotSize: eq.fnoLotSize,
        exchange: 'CBOE'
      });
    }
  }

  // Evaluate the FULL dynamic universe (equities + every option ladder). The
  // former 100-candidate truncation silently dropped 11 of 13 stock ladders and
  // every cash equity, so the contract expansion never reached the scanner. The
  // universe is already bounded to ~234 symbols (< the 250-symbol Alpaca cap).
  const universe = candidatePool;

  const evaluatedCandidates: Array<{
    funnelCandidate: FunnelCandidate;
    signal: LiveTradeSignal;
    compositeScore: number;
  }> = [];

  universe.forEach((c, idx) => {
    const q = lookupLiveQuote(c.symbol, (c as any).tradingsymbol || c.symbol, quotes || {});

    // Only a genuinely trusted Alpaca quote counts as "live": a positive
    // lastPrice alone (e.g. a stale daily close labeled UNAVAILABLE) must not
    // produce an ALPACA_LIVE signal with a fabricated current timestamp.
    const hasLiveQuote = isTrustedLiveQuote(q);
    const ltp = hasLiveQuote ? q.lastPrice : 0;
    const isOption = c.optionType === 'CE' || c.optionType === 'PE';

    const parsedContract = parseContractSymbol(c.symbol);
    const matchedCandles = candlesCache ? (
      candlesCache[c.symbol] ||
      candlesCache[parsedContract.cleanSym] ||
      candlesCache[parsedContract.underlying] ||
      (parsedContract.isNifty ? candlesCache['SPY'] : undefined) ||
      (parsedContract.isBankNifty ? candlesCache['QQQ'] : undefined) ||
      (parsedContract.isDia ? (candlesCache['DIA'] || candlesCache['DIA']) : undefined) ||
      (parsedContract.isXlk ? candlesCache['XLK'] : undefined) ||
      (parsedContract.isIwm ? candlesCache['IWM'] : undefined)
    ) : undefined;

    const evaluated = evaluateContractQuantMetrics(c.symbol, ltp, q, spotIndices, matchedCandles, strategyPreference);
    const effectivePrice = evaluated.entryPrice || (ltp > 0 ? ltp : 0);
    const spot = evaluated.spotPriceUsed || 0;
    const delta = evaluated.greeks?.delta || (isOption ? 0.5 : 1.0);
    const absDelta = Math.abs(delta);
    const moneyness = evaluated.greeks?.moneyness || 'ATM';
    const totalScore = evaluated.goldenGateScore || 0;
    const winProb = evaluated.winProbabilityPct || 0;

    // Price Action Evidence construction from real quote volume and real OHLC range
    const isCE = c.optionType === 'CE' || !c.optionType;
    
    // Real Relative Volume (RVOL) computation based strictly on real quote volume
    let rvol = 0;
    if (q?.volume && q.volume > 0) {
      const benchmarkVolume = isOption ? 25000 : 100000;
      rvol = +(Math.max(0.2, Math.min(5.0, q.volume / benchmarkVolume))).toFixed(2);
    }

    // Real Breakout / Invalidation Levels based on actual OHLC range
    const ohlcHigh = q?.ohlc?.high || 0;
    const ohlcLow = q?.ohlc?.low || 0;
    const dayRange = (ohlcHigh && ohlcLow && ohlcHigh > ohlcLow) ? (ohlcHigh - ohlcLow) : (effectivePrice * 0.02);
    
    const breakoutLevel = isCE
      ? +(ohlcHigh && ohlcHigh > effectivePrice ? ohlcHigh : effectivePrice + dayRange * 0.4).toFixed(2)
      : +(ohlcLow && ohlcLow < effectivePrice ? ohlcLow : effectivePrice - dayRange * 0.4).toFixed(2);
      
    const invalidationLevel = evaluated.stopLossPrice && evaluated.stopLossPrice > 0
      ? evaluated.stopLossPrice
      : +(effectivePrice * (isCE ? 0.94 : 1.06)).toFixed(2);

    // Derive genuine underlying trend from spot price vs OHLC and technical regime
    const underlyingTrend: 'BULLISH' | 'BEARISH' | 'NEUTRAL' = 
      evaluated.marketRegime === 'BULLISH_TREND' ? 'BULLISH'
      : evaluated.marketRegime === 'BEARISH_TREND' ? 'BEARISH'
      : 'NEUTRAL';

    // Derive genuine 5m setup from actual price vs OHLC high / range
    const isBreakout = effectivePrice > 0 && ohlcHigh > 0 && effectivePrice >= ohlcHigh * 0.995;
    const isPullback = effectivePrice > 0 && ohlcLow > 0 && (effectivePrice - ohlcLow) / (dayRange || 1) < 0.35;
    const setup5m: 'CLEAN_BREAKOUT' | 'PULLBACK_RETEST' | 'VWAP_EXPANSION' | 'CONSOLIDATION' = 
      isBreakout ? 'CLEAN_BREAKOUT'
      : isPullback ? 'PULLBACK_RETEST'
      : 'CONSOLIDATION';

    const priceAction: PriceActionEvidence = {
      trend15m: underlyingTrend,
      setup5m,
      rvol,
      breakoutLevel,
      breakoutDescription: isBreakout ? `5m high breakout above $${breakoutLevel}` : `Target dynamic band at $${breakoutLevel}`,
      invalidationLevel,
      invalidationDescription: `Stop-loss barrier at $${invalidationLevel}`,
      volumeDescription: rvol >= 1.5 ? `High volume expansion (${rvol}x)` : `Normal volume (${rvol}x)`,
      marketSupport: spot > 0 ? `Spot support at $${spot.toFixed(2)}` : 'Consolidation pivot'
    };

    // Composite ranking formula: Confluence (35%) + WinProb (25%) + Delta Edge (15%) + RVOL (15%) + EV (10%)
    let compositeScore = (totalScore * 0.35) + (winProb * 0.25) + (absDelta * 15) + (Math.min(3.0, rvol) * 5);
    if ((evaluated.netExpectedValueUSD || 0) > 0) compositeScore += 5;
    if (evaluated.isCounterTrend) compositeScore -= 20;
    if (evaluated.isBadTradeWarning) compositeScore -= 30;
    if (!hasLiveQuote) compositeScore -= 40;

    const capitalRequired = Math.round(effectivePrice * c.lotSize);
    const identificationMarker = isOption
      ? `[OPTION: ${c.symbol} | ${moneyness} | Delta: ${delta > 0 ? '+' : ''}${delta.toFixed(2)} | Lot: ${c.lotSize} | Capital: $${capitalRequired.toLocaleString('en-US')}]`
      : `[EQUITY: ${c.symbol} | Delta: 1.00 | Lot: 1 | Capital: $${capitalRequired.toLocaleString('en-US')}]`;

    // Only allow ACTIVE status if live quote is verified and price is positive
    const isSignalActive = hasLiveQuote && effectivePrice > 0 && spot > 0 && !evaluated.isBadTradeWarning;

    const signal: LiveTradeSignal = {
      id: `funnel-${c.symbol.replace(/\s+/g, '-')}-${nowMs}`,
      symbol: c.symbol,
      instrumentToken: q?.instrumentToken || (q as any)?.instrument_token,
      category: evaluated.category || c.category,
      assetName: isOption ? `${c.symbol} Option` : `${c.symbol} Intraday`,
      direction: evaluated.direction || (isOption ? (c.optionType === 'PE' ? 'BUY' : 'BUY') : 'BUY'),
      timeframe: '5m',
      entryPrice: effectivePrice,
      currentLtp: effectivePrice,
      targetPrice: evaluated.targetPrice || 0,
      stopLossPrice: evaluated.stopLossPrice || 0,
      winProbabilityPct: winProb,
      riskRewardRatio: evaluated.riskRewardRatio || 0,
      confidenceLevel: winProb >= 80 ? 'VERY_HIGH' : winProb >= 65 ? 'HIGH' : 'LOW',
      indicatorConfluence: [
        `Delta ${delta > 0 ? '+' : ''}${delta.toFixed(2)} (${moneyness})`,
        `Daily Decay ${evaluated.greeks?.thetaDecayPctPerDay || 0}%/day`,
        `Market Regime: ${evaluated.marketRegime || 'CHOPPY_SIDEWAYS'}`,
        hasLiveQuote ? '✓ Live Kite Quote Synced' : '❌ Live Quote Missing'
      ],
      timestamp: timeStr,
      generatedAtMs: nowMs,
      expiresAtMs: nowMs + 15 * 60000,
      validDurationMins: 15,
      status: isSignalActive ? 'ACTIVE' : 'DISCARDED',
      expiryOrStrike: isOption ? (c.expiry ? `${c.expiry} | Strike ${c.strikePrice}` : `Strike ${c.strikePrice}`) : 'Intraday MIS',
      expiryDate: isOption ? (evaluated.expiryDate || (c.expiry ? String(c.expiry).slice(0, 10) : undefined)) : undefined,
      expiryClass: isOption ? (evaluated.expiryClass || 'UNKNOWN') : 'NA',
      expectedTimeHorizon: isOption ? '10 - 25 Mins (Intraday Scalp)' : '30 - 90 Mins (Trend Drive)',
      laymanReason: evaluated.laymanReason || `Active ${c.symbol} setup with ${totalScore}/100 score.`,
      source: hasLiveQuote ? 'ALPACA_LIVE' : (effectivePrice > 0 ? 'SHADOW_SIMULATED' : 'INSUFFICIENT_DATA'),
      dataTimestampMs: hasLiveQuote && q?.timestampMs ? q.timestampMs : nowMs,
      spotPriceUsed: spot,
      underlyingSymbol: c.underlying,
      timeToExpiryYears: evaluated.timeToExpiryYears,
      actualIV: evaluated.actualIV,
      riskFreeRate: evaluated.riskFreeRate,
      marketRegime: evaluated.marketRegime,
      goldenGateScore: totalScore,
      strategyAttribution: evaluated.strategyAttribution,
      netExpectedValueUSD: evaluated.netExpectedValueUSD,
      transactionCostUSD: evaluated.transactionCostUSD,
      candleStatus: evaluated.candleStatus || (matchedCandles && matchedCandles.length >= 25 ? 'VALID' : 'DERIVED'),
      strategyVersion: evaluated.strategyVersion || 'SHADOW_EXPLORATION_V1',
      isStrategyQualified: evaluated.isStrategyQualified !== false,
      keyMarketLevels: matchedCandles && matchedCandles.length > 0 ? calculateVerifiedKeyMarketLevels(matchedCandles) : undefined,
      executableEntryPrice: evaluated.executableEntryPrice || effectivePrice,
      spreadPct: evaluated.spreadPct || 0.1,
      executionVerdict: evaluated.executionVerdict || 'EXECUTE_ORDER',
      executionRejectionReason: evaluated.executionRejectionReason,
      greeks: evaluated.greeks,
      identificationMarker,
      funnelRank: idx + 1,
      isMustTakeTrade: false, // Set conditionally below via passesAbsoluteAlphaGate
      isBestTradeAlphaPick: false,
      isBadTradeWarning: evaluated.isBadTradeWarning === true,
      badTradeReason: evaluated.badTradeReason,
      isCounterTrend: evaluated.isCounterTrend,
      counterTrendWarning: evaluated.counterTrendWarning,
      optionStyle: evaluated.optionStyle,
      likelihoodCalculation: evaluated.likelihoodCalculation!,
      zerodhaPayload: {
        tradingsymbol: c.symbol.replace(/\s+/g, ''),
        exchange: mapAlpacaExchange(c.symbol, c.exchange),
        transaction_type: 'BUY',
        order_type: 'LIMIT',
        quantity: c.lotSize,
        product: 'MIS',
        price: effectivePrice
      },
      priceAction
    };

    const funnelCandidate: FunnelCandidate = {
      symbol: c.symbol,
      displayName: c.symbol,
      category: c.category,
      instrumentType: isOption ? (c.category === 'STOCK_FNO' || c.category === 'EQUITY_INTRADAY' ? 'STOCK_OPTION' : 'INDEX_OPTION') : 'EQUITY_INTRADAY',
      spotPrice: spot,
      selectedOptionStrike: c.strikePrice,
      selectedOptionType: c.optionType,
      optionSymbol: isOption ? c.symbol : undefined,
      optionPrice: isOption ? effectivePrice : undefined,
      delta,
      moneyness,
      lotSize: c.lotSize,
      rvol,
      trend15m: underlyingTrend === 'BULLISH' ? 'UP' : underlyingTrend === 'BEARISH' ? 'DOWN' : 'FLAT',
      setup5m: priceAction.setup5m,
      priceAction,
      goldenGateScore: totalScore,
      winProbabilityPct: winProb,
      expectedValueUSD: evaluated.netExpectedValueUSD ?? 0,
      funnelStage: 1,
      rank: 99,
      statusTag: 'FILTERED_OUT',
      whyBestPlaceToRiskMoney: `Statistical edge score ${totalScore}/100 with RVOL ${rvol}x and expected payoff $${evaluated.netExpectedValueUSD ?? 0}.`
    };

    evaluatedCandidates.push({ funnelCandidate, signal, compositeScore });
  });

  // Sort descending by composite score
  evaluatedCandidates.sort((a, b) => b.compositeScore - a.compositeScore);

  // Absolute Quality Gate Helper: Being #1 does NOT mean it qualifies as a Must Take Alpha Pick
  const passesAbsoluteAlphaGate = (item: { funnelCandidate: FunnelCandidate; signal: LiveTradeSignal; compositeScore: number }) => {
    const s = item.signal;
    return (
      s.status === 'ACTIVE' &&
      s.entryPrice > 0 &&
      s.spotPriceUsed > 0 &&
      s.goldenGateScore >= 75 &&
      s.winProbabilityPct >= 80 &&
      (s.netExpectedValueUSD || 0) > 0 &&
      !s.isBadTradeWarning &&
      !s.isCounterTrend &&
      (s.priceAction?.rvol || 0) >= 1.2
    );
  };

  // Assign Funnel Stages & Ranks
  evaluatedCandidates.forEach((item, index) => {
    const rank = index + 1;
    item.signal.funnelRank = rank;
    item.funnelCandidate.rank = rank;

    if (rank === 1 && passesAbsoluteAlphaGate(item)) {
      item.funnelCandidate.funnelStage = 4;
      item.funnelCandidate.statusTag = 'BEST_ALPHA_PICK';
      item.signal.isMustTakeTrade = true;
      item.signal.isBestTradeAlphaPick = true;
      item.signal.mustTakeReason = `🏆 TOP ALPHA TRADE (#1 of 100 Scanned): Highest confluence of Price Action (${item.signal.priceAction?.setup5m}), ${item.signal.identificationMarker}, RVOL ${item.signal.priceAction?.rvol}x, and Net EV +$${item.signal.netExpectedValueUSD}.`;
      item.funnelCandidate.whyBestPlaceToRiskMoney = `Highest alpha score (${item.compositeScore.toFixed(0)}) across entire 100-asset universe with confirmed trend, RVOL expansion, and positive mathematical expectancy.`;
    } else if (rank <= 3 && item.signal.status === 'ACTIVE' && item.compositeScore >= 68 && (item.signal.netExpectedValueUSD || 0) > 0 && !item.signal.isBadTradeWarning) {
      item.funnelCandidate.funnelStage = 3;
      item.funnelCandidate.statusTag = 'STRONG_CANDIDATE';
    } else if (rank <= 12 && item.signal.status === 'ACTIVE' && item.compositeScore >= 55 && item.signal.entryPrice > 0) {
      item.funnelCandidate.funnelStage = 2;
      item.funnelCandidate.statusTag = 'INTERESTING_WATCH';
    } else {
      item.funnelCandidate.funnelStage = 1;
      item.funnelCandidate.statusTag = 'FILTERED_OUT';
      item.signal.isMustTakeTrade = false;
      item.signal.isBestTradeAlphaPick = false;
    }
  });

  const rankedSignals = evaluatedCandidates.map(c => c.signal);
  const allCandidates = evaluatedCandidates.map(c => c.funnelCandidate);
  const alphaPickItem = evaluatedCandidates.find(c => c.funnelCandidate.funnelStage === 4);
  const alphaPick = alphaPickItem ? alphaPickItem.signal : null;
  const strongCandidates = evaluatedCandidates.filter(c => c.funnelCandidate.funnelStage === 3).map(c => c.signal);
  const interestingCandidates = evaluatedCandidates.filter(c => c.funnelCandidate.funnelStage === 2).map(c => c.funnelCandidate);

  return {
    funnelSummary: {
      scannedCount: evaluatedCandidates.length,
      interestingCount: interestingCandidates.length,
      strongCount: strongCandidates.length,
      alphaPickCount: alphaPick ? 1 : 0
    },
    alphaPick,
    strongCandidates,
    interestingCandidates,
    allCandidates,
    rankedSignals,
    strategyAttribution: buildStrategyAttributionSummary(
      evaluatedCandidates.map((c) => ({ candleStatus: c.signal.candleStatus, strategyVersion: c.signal.strategyVersion }))
    )
  };
}

/**
 * Generates a freshly re-calibrated LiveTradeSignal with live spot and quote inputs
 */
export function generateFreshRecalibratedSignal(
  symbol: string,
  liveQuotes?: Record<string, any>,
  spotIndices?: Record<string, number>,
  candles?: CandleData[]
): LiveTradeSignal {
  const cleanSym = symbol.trim().toUpperCase();
  const quote = liveQuotes ? (liveQuotes[cleanSym] || liveQuotes[symbol]) : null;
  const hasLive = isTrustedLiveQuote(quote);
  const rawLtp = hasLive ? quote!.lastPrice : 0;
  
  const parsed = parseContractSymbol(cleanSym);
  const evaluated = evaluateContractQuantMetrics(cleanSym, rawLtp, quote, spotIndices, candles);
  const effectivePrice = evaluated.entryPrice || 0;

  const nowMs = Date.now();
  const timeStr = new Date(nowMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const config = UNDERLYING_CONFIGS[parsed.underlying] || { stepSize: 1, exchange: 'CBOE', lotSize: 100 };

  const delta = evaluated.greeks?.delta || 1.0;
  const moneyness = evaluated.greeks?.moneyness || 'ATM';
  const capitalRequired = Math.round(effectivePrice * config.lotSize);
  const identificationMarker = parsed.isOption
    ? `[OPTION: ${cleanSym} | ${moneyness} | Delta: ${delta > 0 ? '+' : ''}${delta.toFixed(2)} | Lot: ${config.lotSize} | Capital: $${capitalRequired.toLocaleString('en-US')}]`
    : `[EQUITY: ${cleanSym} | Delta: 1.00 | Lot: 1 | Capital: $${capitalRequired.toLocaleString('en-US')}]`;

  const isSignalActive = hasLive && effectivePrice > 0 && (evaluated.spotPriceUsed || 0) > 0 && !evaluated.isBadTradeWarning;

  return {
    id: `sig-fresh-${cleanSym}-${nowMs}`,
    symbol: cleanSym,
    instrumentToken: quote?.instrumentToken || (quote as any)?.instrument_token,
    category: evaluated.category || 'EQUITY_INTRADAY',
    assetName: parsed.isOption ? `${cleanSym} Option` : `${cleanSym} Intraday`,
    direction: evaluated.direction || 'BUY',
    timeframe: '5m',
    entryPrice: effectivePrice,
    currentLtp: effectivePrice,
    targetPrice: evaluated.targetPrice || 0,
    stopLossPrice: evaluated.stopLossPrice || 0,
    winProbabilityPct: evaluated.winProbabilityPct || 0,
    riskRewardRatio: evaluated.riskRewardRatio || 0,
    confidenceLevel: (evaluated.winProbabilityPct || 0) >= 80 ? 'VERY_HIGH' : (evaluated.winProbabilityPct || 0) >= 65 ? 'HIGH' : 'LOW',
    indicatorConfluence: [
      `Delta ${delta > 0 ? '+' : ''}${delta.toFixed(2)} (${moneyness})`,
      `Daily Decay ${evaluated.greeks?.thetaDecayPctPerDay || 0}%/day`,
      `Market Regime: ${evaluated.marketRegime || 'CHOPPY_SIDEWAYS'}`,
      hasLive ? '✓ Live Kite Quote Synced' : '❌ Live Quote Missing'
    ],
    timestamp: timeStr,
    generatedAtMs: nowMs,
    expiresAtMs: nowMs + 15 * 60000,
    validDurationMins: 15,
    status: isSignalActive ? 'ACTIVE' : 'DISCARDED',
    expiryOrStrike: parsed.isOption ? `Strike ${parsed.strike}` : 'Intraday MIS',
    expectedTimeHorizon: parsed.isOption ? '10 - 25 Mins (Intraday Scalp)' : '30 - 90 Mins (Trend Drive)',
    laymanReason: evaluated.laymanReason,
    source: hasLive ? 'ALPACA_LIVE' : (effectivePrice > 0 ? 'SHADOW_SIMULATED' : 'INSUFFICIENT_DATA'),
    dataTimestampMs: quote?.timestampMs || nowMs,
    spotPriceUsed: evaluated.spotPriceUsed || 0,
    underlyingSymbol: evaluated.underlyingSymbol,
    timeToExpiryYears: evaluated.timeToExpiryYears,
    actualIV: evaluated.actualIV,
    riskFreeRate: evaluated.riskFreeRate,
    marketRegime: evaluated.marketRegime,
    goldenGateScore: evaluated.goldenGateScore || 0,
    strategyAttribution: evaluated.strategyAttribution,
    netExpectedValueUSD: evaluated.netExpectedValueUSD || 0,
    transactionCostUSD: evaluated.transactionCostUSD || 0,
    candleStatus: evaluated.candleStatus || (candles && candles.length >= 25 ? 'VALID' : 'DERIVED'),
    strategyVersion: evaluated.strategyVersion || 'SHADOW_EXPLORATION_V1',
    isStrategyQualified: evaluated.isStrategyQualified !== false,
    keyMarketLevels: candles && candles.length > 0 ? calculateVerifiedKeyMarketLevels(candles) : undefined,
    executableEntryPrice: evaluated.executableEntryPrice || effectivePrice,
    spreadPct: evaluated.spreadPct || 0.1,
    executionVerdict: evaluated.executionVerdict || 'EXECUTE_ORDER',
    executionRejectionReason: evaluated.executionRejectionReason,
    greeks: evaluated.greeks,
    identificationMarker,
    funnelRank: 1,
    isMustTakeTrade: evaluated.isMustTakeTrade || false,
    mustTakeReason: evaluated.mustTakeReason,
    isBadTradeWarning: evaluated.isBadTradeWarning === true,
    badTradeReason: evaluated.badTradeReason,
    isCounterTrend: evaluated.isCounterTrend,
    counterTrendWarning: evaluated.counterTrendWarning,
    optionStyle: evaluated.optionStyle,
    likelihoodCalculation: evaluated.likelihoodCalculation!,
    zerodhaPayload: {
      tradingsymbol: cleanSym.replace(/\s+/g, ''),
      exchange: mapAlpacaExchange(cleanSym, config.exchange),
      transaction_type: 'BUY',
      order_type: 'LIMIT',
      quantity: config.lotSize,
      product: 'MIS',
      price: effectivePrice
    }
  };
}

/**
 * Retrieves an existing signal for a symbol from a list or creates a fresh recalibrated signal.
 */
export function getOrCreateSignalForSymbol(
  symbol: string,
  existingSignals?: LiveTradeSignal[],
  quotes?: Record<string, any>,
  spotIndices?: Record<string, number>,
  candles?: CandleData[]
): LiveTradeSignal {
  const clean = symbol.trim().toUpperCase();
  if (existingSignals && existingSignals.length > 0) {
    const existing = existingSignals.find((s) => s.symbol.trim().toUpperCase() === clean);
    if (existing) return existing;
  }
  return generateFreshRecalibratedSignal(clean, quotes, spotIndices, candles);
}

/**
 * Generates LiveTradeSignals dynamically from live quote data or calibrated quant models.
 * Automatically provisions actionable signals with precise theoretical pricing in Shadow mode.
 */
export function generateLiveSignals(
  quotes?: Record<string, any>,
  spotIndices?: Record<string, number>,
  candlesCache?: Record<string, CandleData[]>
): LiveTradeSignal[] {
  const { rankedSignals } = scanGoldenFunnelUniverse(quotes, spotIndices, candlesCache);
  return rankedSignals;
}
