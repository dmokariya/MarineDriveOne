import type { ActivePosition } from '../types';
import { mapAlpacaExchange } from './alpacaReconciliation';

export interface BrokerPositionItem {
  tradingsymbol: string;
  exchange: string;
  instrument_token?: number;
  product: string;
  quantity: number;
  average_price: number;
  last_price: number;
  pnl: number;
  m2m?: number;
  value?: number;
}

export interface RestartRecoveryDiscrepancy {
  type: 'ORPHAN_BROKER_POSITION' | 'PHANTOM_LOCAL_POSITION' | 'QUANTITY_MISMATCH';
  symbol: string;
  details: string;
}

export interface ReconstructedPositionsResult {
  positions: ActivePosition[];
  discrepancies: RestartRecoveryDiscrepancy[];
  tradingPermitted: boolean;
  summary: string;
}

/**
 * Reconstructs active positions from broker truth during startup / restart recovery.
 * Guarantees that broker truth wins, and unmanaged broker imports have risk automations disabled.
 */
export function reconstructPositionsFromBrokerSnapshot(
  localPositions: ActivePosition[],
  brokerNetPositions: BrokerPositionItem[]
): ReconstructedPositionsResult {
  const discrepancies: RestartRecoveryDiscrepancy[] = [];
  const openBrokerPositions = brokerNetPositions.filter((p) => p.quantity !== 0);
  const openLocalLivePositions = localPositions.filter(
    (p) => p.status === 'OPEN' && p.mode === 'LIVE'
  );

  // Index local positions by tradingsymbol
  const localMap = new Map<string, ActivePosition>();
  for (const pos of localPositions) {
    localMap.set((pos.tradingsymbol || pos.symbol).toUpperCase(), pos);
  }

  const reconstructed: ActivePosition[] = [];

  // 1. Process broker open positions
  for (const bp of openBrokerPositions) {
    const sym = bp.tradingsymbol.toUpperCase();
    const local = localMap.get(sym);

    if (local && local.mode === 'LIVE') {
      // Position was known locally; verify quantity
      if (Math.abs(local.quantity) !== Math.abs(bp.quantity)) {
        discrepancies.push({
          type: 'QUANTITY_MISMATCH',
          symbol: sym,
          details: `Local quantity (${local.quantity}) does not match broker quantity (${bp.quantity}).`
        });
      }
      reconstructed.push({
        ...local,
        currentPrice: bp.last_price || local.currentPrice,
        unrealizedPnL: bp.pnl,
        unrealizedPnLPct: bp.average_price > 0 ? +((bp.pnl / (bp.average_price * Math.abs(bp.quantity))) * 100).toFixed(2) : 0
      });
    } else {
      // Position exists on broker but was not locally tracked in this session (cold startup / crash recovery)
      discrepancies.push({
        type: 'ORPHAN_BROKER_POSITION',
        symbol: sym,
        details: `Broker position (${sym}, qty: ${bp.quantity}) has no active local parent state.`
      });

      const isBuy = bp.quantity > 0;
      reconstructed.push({
        id: `BROKER_IMPORT_${sym}_${Date.now()}`,
        orderId: `BROKER_ORD_${sym}_${Date.now()}`,
        symbol: sym,
        tradingsymbol: sym,
        exchange: mapAlpacaExchange(sym, bp.exchange),
        direction: isBuy ? 'BUY' : 'SELL',
        quantity: Math.abs(bp.quantity),
        entryPrice: bp.average_price,
        currentPrice: bp.last_price || bp.average_price,
        unrealizedPnL: bp.pnl,
        unrealizedPnLPct: bp.average_price > 0 ? +((bp.pnl / (bp.average_price * Math.abs(bp.quantity))) * 100).toFixed(2) : 0,
        timestamp: new Date().toLocaleTimeString(),
        status: 'OPEN',
        mode: 'LIVE',
        isPaper: false,
        // Cold-start orphan: no local md- lineage, so another app or manual.
        ownership: 'EXTERNAL',
        expectedTimeHorizon: 'Broker-synced position (entry time and risk controls unverified)',
        autoTimeStopEnabled: false,
        autoTrailingStopEnabled: false
      });
    }
  }

  // 2. Check for phantom local positions (open in local state, but missing / closed on broker)
  for (const lp of openLocalLivePositions) {
    const sym = (lp.tradingsymbol || lp.symbol).toUpperCase();
    const existsOnBroker = openBrokerPositions.some((bp) => bp.tradingsymbol.toUpperCase() === sym);
    if (!existsOnBroker) {
      discrepancies.push({
        type: 'PHANTOM_LOCAL_POSITION',
        symbol: sym,
        details: `Local open position (${sym}) does not exist in open broker positions.`
      });
    }
  }

  // Preserve shadow / closed positions without alteration
  for (const pos of localPositions) {
    if (pos.mode === 'SHADOW' || pos.status === 'CLOSED') {
      reconstructed.push(pos);
    }
  }

  const tradingPermitted = discrepancies.length === 0;
  const summary = tradingPermitted
    ? `Reconciliation passed: ${openBrokerPositions.length} broker positions aligned.`
    : `Reconciliation found ${discrepancies.length} discrepancies: ${discrepancies.map((d) => d.type).join(', ')}.`;

  return {
    positions: reconstructed,
    discrepancies,
    tradingPermitted,
    summary
  };
}
