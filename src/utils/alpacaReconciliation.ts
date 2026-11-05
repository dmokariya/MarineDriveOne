// src/utils/alpacaReconciliation.ts
// Pure mapping from raw Alpaca positions/orders into MarineDrive domain shapes.
// Broker-synced positions are explicitly unverified (no entry/exit evidence), so
// they never qualify as VERIFIED_SHADOW or trusted learning evidence on their own.

import type { ActivePosition, TradeOrder } from '../types';
import { isOptionSymbol } from './occOptionParser';

export function isAlpacaOptionSymbol(symbol: string): boolean {
  return isOptionSymbol(symbol);
}

export function mapAlpacaExchange(symbol: string, fallback?: string): ActivePosition['exchange'] {
  if (isAlpacaOptionSymbol(symbol)) return 'CBOE';
  const f = String(fallback || '').toUpperCase();
  if (f === 'NASDAQ' || f === 'NYSE' || f === 'NYSE_ARCA' || f === 'IEX' || f === 'CBOE') {
    return f as ActivePosition['exchange'];
  }
  return 'NASDAQ';
}

export function mapAlpacaPosition(
  p: Record<string, unknown>,
  environment: 'PAPER' | 'LIVE' = 'PAPER'
): ActivePosition | null {
  const qty = Number(p.qty ?? 0);
  if (!Number.isFinite(qty) || qty === 0) return null;
  const symbol = String(p.symbol ?? '').toUpperCase();
  if (!symbol) return null;
  const avgP = Number(p.avg_entry_price ?? 0);
  const curP = Number(p.current_price ?? avgP);
  const pnl = Number(p.unrealized_pl ?? 0);
  // Canonical quantity unit is SHARES: Alpaca reports option positions in
  // contracts (1 = 100 shares), so normalize to shares for consistent risk/P&L.
  const isOption = isAlpacaOptionSymbol(symbol);
  const quantity = isOption ? Math.abs(qty) * 100 : Math.abs(qty);
  return {
    id: `pos-${symbol}`,
    orderId: `ALPACA-${symbol}`,
    symbol,
    tradingsymbol: symbol,
    exchange: mapAlpacaExchange(symbol, String(p.exchange ?? '')),
    // Prefer the broker `side`; when it is absent, use the signed qty (Alpaca
    // reports short positions with negative qty) instead of silently assuming long.
    direction: (() => {
      const sideStr = String(p.side ?? '').toLowerCase();
      if (sideStr === 'short') return 'SELL';
      if (sideStr === 'long') return 'BUY';
      return qty < 0 ? 'SELL' : 'BUY';
    })(),
    quantity,
    lotSizeAtEntry: isOption ? 100 : 1,
    entryPrice: avgP,
    currentPrice: curP,
    unrealizedPnL: pnl,
    unrealizedPnLPct: avgP > 0 ? (pnl / (avgP * quantity)) * 100 : 0,
    timestamp: new Date().toLocaleTimeString(),
    status: 'OPEN',
    mode: 'LIVE',
    isPaper: environment === 'PAPER',
    expectedTimeHorizon: 'Broker-synced position (entry time and risk controls unverified)',
    autoTimeStopEnabled: false,
    autoTrailingStopEnabled: false
  };
}

export function mapAlpacaOrder(o: Record<string, unknown>): TradeOrder {
  const status = String(o.status ?? '').toLowerCase();
  const type = String(o.type ?? '').toUpperCase();
  const side = String(o.side ?? '').toLowerCase() === 'sell' ? 'SELL' : 'BUY';
  const submittedMs = Date.parse(String(o.submitted_at ?? ''));
  const filledMs = Date.parse(String(o.filled_at ?? ''));
  const hasSubmitted = Number.isFinite(submittedMs);
  const hasFilled = Number.isFinite(filledMs);
  const latencyMs = hasSubmitted && hasFilled && filledMs >= submittedMs ? filledMs - submittedMs : 0;
  const brokerMs = hasFilled ? filledMs : hasSubmitted ? submittedMs : undefined;
  const clientOrderId = String(o.client_order_id ?? '').trim().toLowerCase();
  return {
    id: String(o.id ?? `ord-${Date.now()}`),
    symbol: String(o.symbol ?? '').toUpperCase(),
    side,
    type: type.includes('LIMIT') ? 'LIMIT' : type.includes('STOP') ? 'SL_MARKET' : 'MARKET',
    price: Number(o.filled_avg_price ?? o.limit_price ?? o.average_price ?? 0),
    // Boundary note: order `quantity` is broker-native units (contracts for options,
    // shares for equities) as displayed in order history. Position `quantity`
    // (mapAlpacaPosition) is canonical SHARES. Do not compare the two directly.
    quantity: Number(o.filled_qty ?? o.qty ?? 0),
    status: status === 'filled' ? 'FILLED' : status === 'canceled' ? 'CANCELLED' : status === 'rejected' ? 'REJECTED' : status === 'expired' ? 'EXPIRED' : 'PENDING',
    timestamp: brokerMs !== undefined ? new Date(brokerMs).toLocaleTimeString() : new Date().toLocaleTimeString(),
    timestampMs: brokerMs,
    latencyMs,
    mode: 'LIVE',
    origin: 'UNKNOWN',
    // Shared-account provenance: only our md- client ids are MarineDrive orders.
    // Anything else (Butterfly OptionFlow/..., manual) is external and must not
    // be counted as MarineDrive order/learning evidence.
    ownership: clientOrderId.startsWith('md-') ? 'MD' : 'EXTERNAL',
    strategyVersion: 'BROKER_SYNC',
    verificationStatus: 'UNVERIFIED'
  };
}
