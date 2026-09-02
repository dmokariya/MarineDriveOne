/**
 * Analytical Black-Scholes Formula & Exact Greeks Calculation for Indian Markets
 */

export interface BSParams {
  spot: number;            // Spot Index / Stock price (S)
  strike: number;          // Strike price (K)
  timeToExpiryYears: number; // Time to expiration T in years (e.g. 5 days = 5 / 365.25)
  riskFreeRate: number;    // Risk-free interest rate r (e.g. 0.065 for India 6.5%)
  iv: number;              // Implied Volatility sigma (e.g. 0.15 for 15%)
  isCall: boolean;         // true for Call, false for Put
}

/**
 * Standard Normal Probability Density Function: phi(x) = (1 / sqrt(2 * pi)) * exp(-x^2 / 2)
 */
export function normPdf(x: number): number {
  return (1 / Math.sqrt(2 * Math.PI)) * Math.exp(-0.5 * x * x);
}

/**
 * Cumulative Standard Normal Distribution Function: Phi(x)
 * Accurate approximation using standard Abramowitz and Stegun polynomial
 */
export function normCdf(x: number): number {
  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const p = 0.3275911;

  const sign = x < 0 ? -1 : 1;
  const absX = Math.abs(x) / Math.SQRT2;

  const t = 1.0 / (1.0 + p * absX);
  const erf = 1.0 - (((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t) * Math.exp(-absX * absX);

  return 0.5 * (1.0 + sign * erf);
}

/**
 * Analytical Black-Scholes Formula & Exact Greeks Calculation
 */
export function calculateBlackScholes(params: BSParams): {
  theoreticalPrice: number;
  delta: number;
  gamma: number;
  thetaPerDay: number;
  vegaPer1Pct: number;
  inTheMoneyProbability: number;
  d1: number;
  d2: number;
} {
  const { spot, strike, timeToExpiryYears, riskFreeRate, iv, isCall } = params;
  if (Number.isFinite(timeToExpiryYears) && timeToExpiryYears <= 0) {
    // Expired contracts have intrinsic payoff, not invented remaining time value.
    const callDelta = spot > strike ? 1 : spot < strike ? 0 : 0.5;
    return {
      theoreticalPrice: Math.max(0, isCall ? spot - strike : strike - spot),
      delta: isCall ? callDelta : callDelta - 1,
      gamma: 0, thetaPerDay: 0, vegaPer1Pct: 0,
      inTheMoneyProbability: isCall ? callDelta : 1 - callDelta,
      d1: 0, d2: 0
    };
  }
  const S = Math.max(0.01, spot);
  const K = Math.max(0.01, strike);
  const T = Math.max(Number.EPSILON, timeToExpiryYears);
  const r = riskFreeRate;
  const sigma = Math.max(0.01, iv);

  const sqrtT = Math.sqrt(T);
  const d1 = (Math.log(S / K) + (r + 0.5 * sigma * sigma) * T) / (sigma * sqrtT);
  const d2 = d1 - sigma * sqrtT;

  const Nd1 = normCdf(d1);
  const Nd2 = normCdf(d2);
  const N_minus_d1 = normCdf(-d1);
  const N_minus_d2 = normCdf(-d2);
  const npd1 = normPdf(d1);

  // Theoretical Price
  const discount = Math.exp(-r * T);
  let theoreticalPrice = 0;
  if (isCall) {
    theoreticalPrice = S * Nd1 - K * discount * Nd2;
  } else {
    theoreticalPrice = K * discount * N_minus_d2 - S * N_minus_d1;
  }
  theoreticalPrice = Math.max(0.05, theoreticalPrice);

  // Delta
  const delta = isCall ? Nd1 : (Nd1 - 1);

  // Gamma: N'(d1) / (S * sigma * sqrt(T))
  const gamma = npd1 / (S * sigma * sqrtT);

  // Theta (Per Calendar Day)
  let annualTheta = 0;
  if (isCall) {
    annualTheta = -(S * npd1 * sigma) / (2 * sqrtT) - r * K * discount * Nd2;
  } else {
    annualTheta = -(S * npd1 * sigma) / (2 * sqrtT) + r * K * discount * N_minus_d2;
  }
  const thetaPerDay = +(annualTheta / 365.25).toFixed(2);

  // Vega (Per 1% volatility point change) = (S * sqrt(T) * N'(d1)) / 100
  const vegaPer1Pct = +((S * sqrtT * npd1) / 100).toFixed(2);

  // Probability of finishing In-The-Money: N(d2) for Call, N(-d2) for Put
  const inTheMoneyProbability = isCall ? Nd2 : N_minus_d2;

  return {
    theoreticalPrice: +theoreticalPrice.toFixed(2),
    delta: +delta.toFixed(3),
    gamma: +gamma.toFixed(5),
    thetaPerDay,
    vegaPer1Pct,
    inTheMoneyProbability: +inTheMoneyProbability.toFixed(4),
    d1: +d1.toFixed(3),
    d2: +d2.toFixed(3)
  };
}

/**
 * Invert Black-Scholes formula using Newton-Raphson to solve for actual Implied Volatility (IV)
 */
export function solveImpliedVolatility(
  marketPrice: number,
  spot: number,
  strike: number,
  timeToExpiryYears: number,
  riskFreeRate: number,
  isCall: boolean
): number {
  if (marketPrice <= 0.05) return 0.15;
  const S = Math.max(0.01, spot);
  const K = Math.max(0.01, strike);
  const T = Math.max(0.0001, timeToExpiryYears);
  const r = riskFreeRate;

  let sigma = Math.sqrt((2 * Math.PI) / T) * (marketPrice / S);
  sigma = Math.min(1.5, Math.max(0.05, sigma));

  for (let i = 0; i < 8; i++) {
    const bs = calculateBlackScholes({ spot: S, strike: K, timeToExpiryYears: T, riskFreeRate: r, iv: sigma, isCall });
    const diff = bs.theoreticalPrice - marketPrice;
    if (Math.abs(diff) < 0.05) break;
    const vega = Math.max(0.01, bs.vegaPer1Pct * 100);
    const step = diff / vega;
    sigma = sigma - step;
    if (sigma <= 0.01) { sigma = 0.05; break; }
    if (sigma >= 2.50) { sigma = 2.00; break; }
  }

  return Math.min(2.0, Math.max(0.05, sigma));
}
