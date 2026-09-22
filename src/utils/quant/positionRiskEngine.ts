// src/utils/quant/positionRiskEngine.ts
// Dynamic Trail-to-Cost, Auto-Breakeven, and Capital Allocation Sizing Engine
// Protects capital by locking in zero-friction breakeven once +1.0R is achieved.

export interface TrailingStopParams {
  entryPrice: number;
  currentPrice: number;
  highestPriceReached: number;
  initialStopLoss: number;
  targetPrice: number;
  estimatedFrictionPerUnit?: number; // Brokerage + STT + Turnover fees per option unit
  isLong?: boolean;
}

export interface TrailingStopResult {
  trailingStopPrice: number;
  isAtBreakevenOrBetter: boolean;
  isTarget1Hit: boolean;
  currentRMultiple: number;
  stopType: 'INITIAL_SL' | 'BREAKEVEN_COST_LOCKED' | 'PROFIT_TRAILED_50' | 'PROFIT_TRAILED_80';
  rationale: string;
}

export interface SizingParams {
  accountCapitalUSD: number;
  riskPercentage: number; // e.g. 1.5% = 0.015
  entryPrice: number;
  stopLossPrice: number;
  lotSize: number;
  maxLotsAllowed?: number;
  maxCapitalAllocationUSD?: number;
}

export interface SizingResult {
  recommendedLots: number;
  recommendedQuantity: number;
  capitalAtRiskUSD: number;
  totalPremiumRequiredUSD: number;
  isCappedByLotLimit: boolean;
  isCappedByCapital: boolean;
  riskPerShareUSD: number;
  explanation: string;
}

/**
 * Computes Dynamic Trailing Stop Loss for active positions:
 * - If Price < Entry + 1.0R: Keeps initial stop loss.
 * - If Price >= Entry + 1.0R (Target 1 hit): Immediately moves stop loss to `Entry + Estimated Friction Per Unit` (Risk-Free Breakeven).
 * - If Price >= Entry + 1.5R: Trails stop to lock in 50% of peak unrealized profit.
 * - If Price >= Entry + 2.0R: Trails stop to lock in 75% of peak unrealized profit.
 */
export function calculateTrailingStopLoss(params: TrailingStopParams): TrailingStopResult {
  const {
    entryPrice,
    currentPrice,
    highestPriceReached,
    initialStopLoss,
    targetPrice,
    estimatedFrictionPerUnit = 0, // GGMD-28: no tuned default; callers must supply US per-unit costs (was an India-specific 0.85)
    isLong = true
  } = params;

  if (entryPrice <= 0 || initialStopLoss <= 0) {
    return {
      trailingStopPrice: initialStopLoss,
      isAtBreakevenOrBetter: false,
      isTarget1Hit: false,
      currentRMultiple: 0,
      stopType: 'INITIAL_SL',
      rationale: 'Invalid entry or stop loss price.'
    };
  }

  const initialRiskPerUnit = Math.max(0.1, Math.abs(entryPrice - initialStopLoss));
  const peakFavorablePrice = isLong ? Math.max(currentPrice, highestPriceReached) : Math.min(currentPrice, highestPriceReached);
  const peakFavorableMove = isLong ? (peakFavorablePrice - entryPrice) : (entryPrice - peakFavorablePrice);
  const currentFavorableMove = isLong ? (currentPrice - entryPrice) : (entryPrice - currentPrice);

  const currentRMultiple = +(currentFavorableMove / initialRiskPerUnit).toFixed(2);
  const peakRMultiple = +(peakFavorableMove / initialRiskPerUnit).toFixed(2);

  // Cost-padded breakeven level ensuring trader doesn't pay taxes out of pocket
  const breakevenLevel = isLong
    ? +(entryPrice + estimatedFrictionPerUnit).toFixed(2)
    : +(entryPrice - estimatedFrictionPerUnit).toFixed(2);

  // Condition 1: Peak price reached +2.0R (Lock in 75% of gains)
  if (peakRMultiple >= 2.0) {
    const lockInGain = peakFavorableMove * 0.75;
    const trailed = isLong
      ? +(entryPrice + lockInGain).toFixed(2)
      : +(entryPrice - lockInGain).toFixed(2);
    
    return {
      trailingStopPrice: Math.max(trailed, breakevenLevel),
      isAtBreakevenOrBetter: true,
      isTarget1Hit: true,
      currentRMultiple,
      stopType: 'PROFIT_TRAILED_80',
      rationale: `Locked 75% of peak gains (+${peakRMultiple}R reached). Trailing SL: $${trailed}`
    };
  }

  // Condition 2: Peak price reached +1.5R (Lock in 50% of gains)
  if (peakRMultiple >= 1.5) {
    const lockInGain = peakFavorableMove * 0.50;
    const trailed = isLong
      ? +(entryPrice + lockInGain).toFixed(2)
      : +(entryPrice - lockInGain).toFixed(2);

    return {
      trailingStopPrice: Math.max(trailed, breakevenLevel),
      isAtBreakevenOrBetter: true,
      isTarget1Hit: true,
      currentRMultiple,
      stopType: 'PROFIT_TRAILED_50',
      rationale: `Locked 50% of peak gains (+${peakRMultiple}R reached). Trailing SL: $${trailed}`
    };
  }

  // Condition 3: Peak price reached +1.0R (Auto-Breakeven + Friction Lock)
  if (peakRMultiple >= 1.0) {
    return {
      trailingStopPrice: breakevenLevel,
      isAtBreakevenOrBetter: true,
      isTarget1Hit: true,
      currentRMultiple,
      stopType: 'BREAKEVEN_COST_LOCKED',
      rationale: `Target 1 (+1.0R) reached. Stop-Loss auto-trailed to cost breakeven $${breakevenLevel} (risk-free).`
    };
  }

  // Condition 4: Below 1R, maintain initial stop
  return {
    trailingStopPrice: initialStopLoss,
    isAtBreakevenOrBetter: false,
    isTarget1Hit: false,
    currentRMultiple,
    stopType: 'INITIAL_SL',
    rationale: `Standard stop loss $${initialStopLoss} active (${currentRMultiple}R current).`
  };
}

/**
 * Computes exact lot sizing based on capital risk limits and Indian F&O lot sizes.
 * Sizing Formula: Lots = Floor( (Capital * RiskPct) / (RiskPerShare * LotSize) )
 */
export function calculateCapitalRiskSizing(params: SizingParams): SizingResult {
  const {
    accountCapitalUSD,
    riskPercentage,
    entryPrice,
    stopLossPrice,
    lotSize,
    maxLotsAllowed = 10,
    maxCapitalAllocationUSD
  } = params;

  const validCapital = Math.max(1000, accountCapitalUSD);
  const maxRiskUSD = validCapital * Math.max(0.005, Math.min(0.05, riskPercentage));
  const riskPerShare = Math.max(0.5, Math.abs(entryPrice - stopLossPrice));
  const riskPerLot = riskPerShare * Math.max(1, lotSize);

  let calculatedLots = Math.floor(maxRiskUSD / riskPerLot);
  if (calculatedLots < 1) calculatedLots = 1; // Minimum 1 lot

  let isCappedByLotLimit = false;
  if (calculatedLots > maxLotsAllowed) {
    calculatedLots = maxLotsAllowed;
    isCappedByLotLimit = true;
  }

  let isCappedByCapital = false;
  const maxAllowedCapital = maxCapitalAllocationUSD || (validCapital * 0.40); // Max 40% of capital in one option trade
  const premiumPerLot = entryPrice * lotSize;
  
  while (calculatedLots > 1 && (calculatedLots * premiumPerLot) > maxAllowedCapital) {
    calculatedLots--;
    isCappedByCapital = true;
  }

  const recommendedQuantity = calculatedLots * lotSize;
  const capitalAtRiskUSD = Math.round(calculatedLots * riskPerLot);
  const totalPremiumRequiredUSD = Math.round(recommendedQuantity * entryPrice);

  return {
    recommendedLots: calculatedLots,
    recommendedQuantity,
    capitalAtRiskUSD,
    totalPremiumRequiredUSD,
    isCappedByLotLimit,
    isCappedByCapital,
    riskPerShareUSD: +riskPerShare.toFixed(2),
    explanation: `${calculatedLots} Lot${calculatedLots > 1 ? 's' : ''} (${recommendedQuantity} qty) risks $${capitalAtRiskUSD} (${((capitalAtRiskUSD / validCapital) * 100).toFixed(1)}% of capital) for $${totalPremiumRequiredUSD} margin.`
  };
}
