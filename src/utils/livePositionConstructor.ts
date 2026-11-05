import { ActivePosition, LiveTradeSignal } from '../types.js';
import { buildExceptionalManagementPolicy, classifyOpportunity } from './exceptionalOpportunity.js';
import { buildDecisionTimeSnapshot } from './decisionTimeSnapshot.js';
import { resolveStrategyVersion } from './strategyAttribution.js';
import { isOptionSymbol } from './occOptionParser.js';

export interface ConstructLivePositionParams {
  orderId: string;
  signal: LiveTradeSignal;
  tradingsymbol: string;
  exchange: ActivePosition['exchange'] | string;
  transactionType: 'BUY' | 'SELL';
  filledQty: number;
  executedAvgPrice: number;
  origin: 'MANUAL' | 'AUTO';
  signalId?: string;
  decisionId?: string;
}

export function constructLivePosition({
  orderId,
  signal,
  tradingsymbol,
  exchange,
  transactionType,
  filledQty,
  executedAvgPrice,
  origin,
  signalId,
  decisionId
}: ConstructLivePositionParams): ActivePosition {
  const initialStopLoss = signal.stopLossPrice || +(executedAvgPrice * 0.90).toFixed(2);
  const initialTrailingSL = +(executedAvgPrice * 0.95).toFixed(2);
  // Canonical quantity unit is SHARES: Alpaca reports option fills in contracts
  // (1 contract = 100 shares), so normalize to shares here for consistent risk/P&L
  // math across the whole stack.
  const isOption = signal.optionStyle === 'CALL' || signal.optionStyle === 'PUT'
    || isOptionSymbol(tradingsymbol || signal.symbol);
  const normalizedQty = isOption ? filledQty * 100 : filledQty;
  const opportunityClassification = classifyOpportunity({
    rvol: signal.priceAction?.rvol,
    goldenGateScore: signal.goldenGateScore,
    spreadPct: signal.spreadPct,
    marketRegime: signal.marketRegime,
    volatilityRegime: signal.volatilityRegime,
    persistenceScore: signal.persistenceScore,
    breakoutStrengthPct: signal.breakoutStrengthPct,
    relativeStrengthRatio: signal.relativeStrengthRatio,
    breadthScore: signal.breadthScore,
    eventState: signal.eventState,
    eventContext: signal.eventContext,
    isExecutionVerified: true,
    liquidityVerified: Number(signal.spreadPct || 0) <= 0.8
  });
  const exceptionalPolicy = buildExceptionalManagementPolicy({
    classification: opportunityClassification.classification,
    exceptionalManagementAllowed: opportunityClassification.exceptionalManagementAllowed,
    stopLossPrice: initialStopLoss,
    maxAllowedMins: 12
  });

  const position: ActivePosition = {
    id: `pos-${Date.now()}`,
    orderId,
    signalId: signalId ?? signal.id,
    decisionId,
    brokerOrderId: orderId,
    fillPrice: executedAvgPrice,
    quoteSource: 'ALPACA_LIVE',
    symbol: signal.symbol,
    tradingsymbol,
    exchange: (exchange || 'CBOE') as ActivePosition['exchange'],
    direction: transactionType,
    quantity: normalizedQty,
    lotSizeAtEntry: isOption ? 100 : 1,
    entryPrice: executedAvgPrice,
    currentPrice: executedAvgPrice,
    highestPriceReached: executedAvgPrice,
    lowestPriceReached: executedAvgPrice,
    trailingStopLossPrice: initialTrailingSL,
    trailingDistancePct: 5.0,
    targetPrice: signal.targetPrice,
    stopLossPrice: initialStopLoss,
    unrealizedPnL: 0,
    unrealizedPnLPct: 0,
    mfe: 0,
    mae: 0,
    mfePct: 0,
    maePct: 0,
    mfeR: 0,
    maeR: 0,
    timestamp: new Date().toLocaleTimeString(),
    openedAtMs: Date.now(),
    status: 'OPEN',
    mode: 'LIVE',
    isPaper: false,
    // This constructor only runs for a fill this app just submitted.
    ownership: 'MD',
    origin,
    strategyVersion: resolveStrategyVersion(signal.strategyVersion),
    executionStrategyTag: signal.executionStrategyTag || 'SINGLE_DIRECTIONAL',
    legRoleTag: signal.legRoleTag,
    comboGroupId: signal.comboGroupId,
    isDualLeg: signal.executionStrategyTag === 'DUAL_STRANGLE_COMBO',
    expectedTimeHorizon: signal.expectedTimeHorizon || '15 - 30 Mins',
    winProbabilityPct: typeof signal.winProbabilityPct === 'number' && Number.isFinite(signal.winProbabilityPct)
      ? signal.winProbabilityPct
      : 0,
    holdingTimeMins: 0,
    maxAllowedMins: 12,
    autoTimeStopEnabled: true,
    autoTrailingStopEnabled: true,
    entryTimeContext: {
      marketRegime: signal.marketRegime,
      rvol: signal.priceAction?.rvol,
      vwap: signal.likelihoodCalculation?.technicalIndicatorsBreakdown?.vwap,
      rsi: signal.likelihoodCalculation?.technicalIndicatorsBreakdown?.rsi,
      atr: signal.atr,
      spreadPct: signal.spreadPct,
      goldenGateScore: signal.goldenGateScore,
      confidenceLevel: signal.confidenceLevel,
      keyMarketLevels: signal.keyMarketLevels,
      opportunityClassification: opportunityClassification.classification,
      opportunityClassificationReasons: opportunityClassification.reasons,
      eventState: opportunityClassification.eventState,
      exceptionalManagementActivated: exceptionalPolicy.enabled,
      exceptionalRunnerPolicy: exceptionalPolicy
    },
    decisionTimeSnapshot: buildDecisionTimeSnapshot({
      symbol: signal.symbol,
      marketRegime: signal.marketRegime,
      rvol: signal.priceAction?.rvol,
      atr: signal.atr,
      strategyVersion: resolveStrategyVersion(signal.strategyVersion),
      quoteSource: 'ALPACA_LIVE'
    })
  };
  Object.assign(position, {
    opportunityClassification: opportunityClassification.classification,
    opportunityClassificationReasons: opportunityClassification.reasons,
    eventState: opportunityClassification.eventState,
    exceptionalManagementActivated: exceptionalPolicy.enabled,
    exceptionalRunnerPolicy: exceptionalPolicy
  });
  return position;
}
