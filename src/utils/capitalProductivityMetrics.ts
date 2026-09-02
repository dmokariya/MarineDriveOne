import { ActivePosition, LiveTradeSignal } from '../types.js';

export type NullableNumber = number | null;

export interface CapitalProductivityMetrics {
  capitalDeployedINR: NullableNumber;
  capitalAtRiskINR: NullableNumber;
  holdingTimeMinutes: NullableNumber;
  netPnlINR: NullableNumber;
  returnOnCapitalPct: NullableNumber;
  returnOnCapitalPerHourPct: NullableNumber;
  netExpectancyContributionINR: NullableNumber;
  pnlPerMinuteINR: NullableNumber;
  pnlPerRiskINR: NullableNumber;
  MFE_INR: NullableNumber;
  MFE_PCT: NullableNumber;
  MFE_R: NullableNumber;
  MAE_INR: NullableNumber;
  MAE_PCT: NullableNumber;
  MAE_R: NullableNumber;
  timeToMFESeconds: NullableNumber;
  timeToMAESeconds: NullableNumber;
  timeToTargetSeconds: NullableNumber;
  realizedSlippageINR: NullableNumber;
  realizedSlippagePct: NullableNumber;
  totalFrictionINR: NullableNumber;
  capitalOccupancyMinutes: NullableNumber;
  verificationStatus: 'VERIFIED' | 'UNVERIFIED';
  unverifiableReason?: string;
}

export interface CandidateCapitalMetrics {
  expectedNetProfitINR: NullableNumber;
  requiredCapitalINR: NullableNumber;
  expectedHoldingMinutes: NullableNumber;
  expectedRiskINR: NullableNumber;
  expectedReturnOnCapitalPct: NullableNumber;
  expectedReturnOnCapitalPerHourPct: NullableNumber;
  expectedProfitPerRiskINR: NullableNumber;
  verificationStatus: 'OBSERVABLE' | 'UNVERIFIED';
  unverifiableReason?: string;
}

function finite(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function round(value: number | null, digits = 2): number | null {
  return value === null ? null : +value.toFixed(digits);
}

function nonZero(value: number | null): number | null {
  return value !== null && Math.abs(value) > 0 ? value : null;
}

export function calculateCompletedTradeCapitalProductivity(
  pos: ActivePosition,
  netPnlINR: number,
  totalFrictionINR: number
): CapitalProductivityMetrics {
  const entry = finite(pos.entryPrice);
  const qty = finite(pos.quantity);
  const openedAtMs = finite(pos.openedAtMs);
  const nowMs = Date.now();
  const holdingMinutes = openedAtMs && nowMs >= openedAtMs ? (nowMs - openedAtMs) / 60000 : finite(pos.holdingTimeMins);
  const capital = entry !== null && qty !== null ? Math.abs(entry * qty) : null;
  const risk = finite(pos.initialRiskINR) ??
    (entry !== null && qty !== null && finite(pos.stopLossPrice) !== null
      ? Math.abs(entry - Number(pos.stopLossPrice)) * qty
      : null);
  const mfeInr = finite(pos.mfe);
  const maeInr = finite(pos.mae);
  const targetPrice = finite(pos.targetPrice);
  const slippageInr = finite(pos.slippageIncurred);
  const hasRequiredActuals = capital !== null && holdingMinutes !== null && Number.isFinite(netPnlINR);

  return {
    capitalDeployedINR: round(capital),
    capitalAtRiskINR: round(risk),
    holdingTimeMinutes: round(holdingMinutes),
    netPnlINR: round(netPnlINR),
    returnOnCapitalPct: round(capital ? (netPnlINR / capital) * 100 : null),
    returnOnCapitalPerHourPct: round(capital && holdingMinutes && holdingMinutes > 0 ? (netPnlINR / capital) * 100 * (60 / holdingMinutes) : null),
    netExpectancyContributionINR: round(netPnlINR),
    pnlPerMinuteINR: round(holdingMinutes && holdingMinutes > 0 ? netPnlINR / holdingMinutes : null),
    pnlPerRiskINR: round(nonZero(risk) ? netPnlINR / Number(risk) : null),
    MFE_INR: round(mfeInr),
    MFE_PCT: round(finite(pos.mfePct)),
    MFE_R: round(finite(pos.mfeR)),
    MAE_INR: round(maeInr),
    MAE_PCT: round(finite(pos.maePct)),
    MAE_R: round(finite(pos.maeR)),
    timeToMFESeconds: finite((pos as any).timeToMFESeconds),
    timeToMAESeconds: finite((pos as any).timeToMAESeconds),
    timeToTargetSeconds: targetPrice !== null && entry !== null && mfeInr !== null && qty !== null &&
      ((pos.direction === 'BUY' && targetPrice > entry && mfeInr >= (targetPrice - entry) * qty) ||
        (pos.direction === 'SELL' && targetPrice < entry && mfeInr >= (entry - targetPrice) * qty))
      ? finite((pos as any).timeToTargetSeconds)
      : null,
    realizedSlippageINR: round(slippageInr),
    realizedSlippagePct: round(capital && slippageInr !== null ? (slippageInr / capital) * 100 : null),
    totalFrictionINR: round(totalFrictionINR),
    capitalOccupancyMinutes: round(holdingMinutes),
    verificationStatus: hasRequiredActuals ? 'VERIFIED' : 'UNVERIFIED',
    unverifiableReason: hasRequiredActuals ? undefined : 'Missing actual entry price, quantity, P&L or timestamp data.'
  };
}

export function calculateCandidateCapitalProductivity(signal: LiveTradeSignal): CandidateCapitalMetrics {
  const expectedNet = finite(signal.netExpectedValueINR ?? signal.likelihoodCalculation?.expectedValueINR);
  const requiredCapital = finite(signal.capitalRequiredINR ?? (signal.entryPrice * signal.zerodhaPayload?.quantity));
  const expectedRisk = finite(signal.maxRiskINR ?? (Math.abs(signal.entryPrice - signal.stopLossPrice) * signal.zerodhaPayload?.quantity));
  const expectedHolding = parseHoldingMinutes(signal.expectedTimeHorizon);
  const observable = expectedNet !== null && requiredCapital !== null && requiredCapital > 0;

  return {
    expectedNetProfitINR: round(expectedNet),
    requiredCapitalINR: round(requiredCapital),
    expectedHoldingMinutes: round(expectedHolding),
    expectedRiskINR: round(expectedRisk),
    expectedReturnOnCapitalPct: round(observable ? (Number(expectedNet) / Number(requiredCapital)) * 100 : null),
    expectedReturnOnCapitalPerHourPct: round(observable && expectedHolding && expectedHolding > 0
      ? (Number(expectedNet) / Number(requiredCapital)) * 100 * (60 / expectedHolding)
      : null),
    expectedProfitPerRiskINR: round(expectedRisk && expectedRisk > 0 && expectedNet !== null ? expectedNet / expectedRisk : null),
    verificationStatus: observable ? 'OBSERVABLE' : 'UNVERIFIED',
    unverifiableReason: observable ? undefined : 'Missing candidate expected profit or required capital.'
  };
}

function parseHoldingMinutes(text?: string): number | null {
  if (!text) return null;
  const matches = [...text.matchAll(/(\d+(?:\.\d+)?)/g)].map(m => Number(m[1])).filter(Number.isFinite);
  if (matches.length === 0) return null;
  return matches.reduce((a, b) => a + b, 0) / matches.length;
}
