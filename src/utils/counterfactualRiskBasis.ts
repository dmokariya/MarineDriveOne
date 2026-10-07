import type { CounterfactualExitObservation } from './opportunityReplay';

export interface TradeRiskBasis {
  tradeId: string;
  symbol: string;
  direction: 'BUY' | 'SELL';
  entryPrice: number;
  initialStopLossPrice: number;
}

/** A symbol alone never identifies a trade's original risk. Legacy gaps stay unknown. */
export function matchCounterfactualRiskBasis(
  observation: CounterfactualExitObservation,
  sources: readonly TradeRiskBasis[]
): TradeRiskBasis | undefined {
  const matches = sources.filter((source) => source.tradeId === observation.tradeId &&
    source.symbol === observation.symbol && source.direction === observation.direction &&
    source.entryPrice === observation.actualEntryPrice &&
    Number.isFinite(source.initialStopLossPrice) && source.initialStopLossPrice > 0 &&
    source.initialStopLossPrice !== source.entryPrice);
  return matches.length === 1 ? matches[0] : undefined;
}
