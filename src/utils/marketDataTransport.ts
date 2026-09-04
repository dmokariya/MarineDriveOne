// src/utils/marketDataTransport.ts
// Broker-neutral market-data transport types. Extracted from Kite-specific
// kiteTickerManager so Alpaca and future brokers share the same UI contract
// without importing Kite internals. The Kite file re-exports these for compat.

export type MarketDataTransportStatus = 'WS_CONNECTED' | 'WS_DEGRADED' | 'HTTP_FALLBACK' | 'DISCONNECTED';
export type WebSocketConnectionStatus = MarketDataTransportStatus;

export interface MarketDataHealth {
  status: 'HEALTHY' | 'DEGRADED' | 'DISCONNECTED';
  transport: MarketDataTransportStatus;
  connectionStatus: MarketDataTransportStatus;
  latencyMs: number;
  lastHeartbeatMs: number;
  missedBeats: number;
  activeSubscriptionsCount: number;
}

export function transportLabel(s: MarketDataTransportStatus): string {
  switch (s) {
    case 'WS_CONNECTED': return 'WS: CONNECTED';
    case 'WS_DEGRADED': return 'WS: DEGRADED';
    case 'HTTP_FALLBACK': return 'HTTP FALLBACK';
    case 'DISCONNECTED': return 'DISCONNECTED';
  }
}
