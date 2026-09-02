// src/utils/quant/confluenceEngine.ts
// Real-Time Intraday IV, India VIX & PCR / Open Interest Confluence Filter
// Evaluates options macro environment to filter out low-expectancy traps.

export type PcrBias = 'STRONG_BULLISH' | 'MODERATE_BULLISH' | 'NEUTRAL' | 'MODERATE_BEARISH' | 'STRONG_BEARISH';
export type VixRegime = 'LOW_COMPRESSION' | 'OPTIMAL_NORMAL' | 'ELEVATED_VOLATILITY' | 'EXTREME_DANGER';

export interface PcrEvaluationResult {
  pcr: number;
  bias: PcrBias;
  isConfluentWithTrade: boolean;
  scoreAdjustment: number;
  rationale: string;
}

export interface VixEvaluationResult {
  vix: number;
  regime: VixRegime;
  scoreAdjustment: number;
  sizingFactor: number;
  rationale: string;
}

export interface IvContextResult {
  ivPct: number;
  estimatedIvRank: number;
  isIvCrushRisk: boolean;
  scoreAdjustment: number;
  rationale: string;
}

/**
 * Evaluates Put-Call Ratio (PCR) for Indian Index Options (NIFTY/BANKNIFTY/FINNIFTY).
 * PCR = Total Put OI / Total Call OI.
 * - PCR > 1.30: Heavy Put writing (Bullish floor / Institutional support).
 * - PCR 1.00 - 1.30: Mildly Bullish.
 * - PCR 0.80 - 1.00: Neutral consolidation.
 * - PCR 0.60 - 0.80: Mildly Bearish (Call writing resistance).
 * - PCR < 0.60: Extreme Call writing or oversold contrarian zone.
 */
export function evaluatePcrConfluence(
  pcr: number,
  optionType: 'CE' | 'PE'
): PcrEvaluationResult {
  const safePcr = typeof pcr === 'number' && !isNaN(pcr) && pcr > 0 ? pcr : 1.0;
  
  let bias: PcrBias = 'NEUTRAL';
  if (safePcr >= 1.35) bias = 'STRONG_BULLISH';
  else if (safePcr >= 1.05) bias = 'MODERATE_BULLISH';
  else if (safePcr >= 0.85) bias = 'NEUTRAL';
  else if (safePcr >= 0.65) bias = 'MODERATE_BEARISH';
  else bias = 'STRONG_BEARISH';

  let isConfluentWithTrade = false;
  let scoreAdjustment = 0;
  let rationale = '';

  if (optionType === 'CE') {
    if (bias === 'STRONG_BULLISH' || bias === 'MODERATE_BULLISH') {
      isConfluentWithTrade = true;
      scoreAdjustment = bias === 'STRONG_BULLISH' ? +6 : +3;
      rationale = `✓ PCR ${safePcr.toFixed(2)} indicates heavy Put writing support underneath CALL strike.`;
    } else if (bias === 'STRONG_BEARISH') {
      isConfluentWithTrade = false;
      scoreAdjustment = -8;
      rationale = `⚠️ PCR ${safePcr.toFixed(2)} reflects heavy Call writing overhead resistance; caution on CALL buys.`;
    } else {
      isConfluentWithTrade = true;
      scoreAdjustment = 0;
      rationale = `PCR ${safePcr.toFixed(2)} is neutral.`;
    }
  } else {
    // PE Option
    if (bias === 'STRONG_BEARISH' || bias === 'MODERATE_BEARISH') {
      isConfluentWithTrade = true;
      scoreAdjustment = bias === 'STRONG_BEARISH' ? +6 : +3;
      rationale = `✓ PCR ${safePcr.toFixed(2)} confirms Call writing resistance above; supports PUT breakout.`;
    } else if (bias === 'STRONG_BULLISH') {
      isConfluentWithTrade = false;
      scoreAdjustment = -8;
      rationale = `⚠️ PCR ${safePcr.toFixed(2)} reflects strong Put floor support below; caution on PUT buys.`;
    } else {
      isConfluentWithTrade = true;
      scoreAdjustment = 0;
      rationale = `PCR ${safePcr.toFixed(2)} is neutral.`;
    }
  }

  return {
    pcr: safePcr,
    bias,
    isConfluentWithTrade,
    scoreAdjustment,
    rationale
  };
}

/**
 * Evaluates India VIX environment for options buying.
 * - VIX < 11.0: Low compression (option premiums are cheap, but intraday range expansion is limited).
 * - VIX 11.0 - 18.0: Optimal sweet spot for directional option buying.
 * - VIX 18.0 - 24.0: Elevated volatility (wide swings, wider stops required).
 * - VIX > 24.0: Extreme volatility (reduce lot sizing to 50% for risk preservation).
 */
export function evaluateVixRegime(vix: number): VixEvaluationResult {
  const safeVix = typeof vix === 'number' && !isNaN(vix) && vix > 0 ? vix : 14.0;

  if (safeVix < 11.0) {
    return {
      vix: safeVix,
      regime: 'LOW_COMPRESSION',
      scoreAdjustment: -3,
      sizingFactor: 1.0,
      rationale: `India VIX (${safeVix.toFixed(1)}) is compressed; expect tight intraday ranges.`
    };
  }

  if (safeVix <= 18.5) {
    return {
      vix: safeVix,
      regime: 'OPTIMAL_NORMAL',
      scoreAdjustment: +4,
      sizingFactor: 1.0,
      rationale: `India VIX (${safeVix.toFixed(1)}) is in optimal zone for directional options momentum.`
    };
  }

  if (safeVix <= 24.0) {
    return {
      vix: safeVix,
      regime: 'ELEVATED_VOLATILITY',
      scoreAdjustment: -2,
      sizingFactor: 0.75,
      rationale: `India VIX (${safeVix.toFixed(1)}) is elevated; widen SL buffer and size at 75%.`
    };
  }

  return {
    vix: safeVix,
    regime: 'EXTREME_DANGER',
    scoreAdjustment: -10,
    sizingFactor: 0.50,
    rationale: `India VIX (${safeVix.toFixed(1)}) is in extreme danger zone; reduce sizing to 50% max.`
  };
}

/**
 * Evaluates Implied Volatility (IV) percentile vs Historical Volatility.
 * Flags IV crush risk for options buying if IV is excessively inflated compared to 20-day historical volatility.
 */
export function evaluateIvContext(
  ivPct: number,
  dteDays: number = 3
): IvContextResult {
  const safeIv = typeof ivPct === 'number' && !isNaN(ivPct) ? ivPct : 15.0;
  
  // Benchmark expected IV for Indian index options is ~13-18%
  const estimatedIvRank = Math.min(100, Math.max(0, Math.round(((safeIv - 10) / 25) * 100)));
  const isIvCrushRisk = safeIv > 32.0 && dteDays <= 1.0;

  let scoreAdjustment = 0;
  let rationale = '';

  if (isIvCrushRisk) {
    scoreAdjustment = -12;
    rationale = `⚠️ High IV Crush Risk: IV (${safeIv.toFixed(1)}%) is inflated on near-expiry contract.`;
  } else if (safeIv >= 12.0 && safeIv <= 22.0) {
    scoreAdjustment = +2;
    rationale = `IV (${safeIv.toFixed(1)}%) is reasonable and priced fairly.`;
  } else if (safeIv < 10.0) {
    scoreAdjustment = 0;
    rationale = `IV (${safeIv.toFixed(1)}%) is low.`;
  } else {
    scoreAdjustment = -4;
    rationale = `IV (${safeIv.toFixed(1)}%) is somewhat high.`;
  }

  return {
    ivPct: safeIv,
    estimatedIvRank,
    isIvCrushRisk,
    scoreAdjustment,
    rationale
  };
}
