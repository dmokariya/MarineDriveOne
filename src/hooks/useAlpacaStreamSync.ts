// src/hooks/useAlpacaStreamSync.ts
// React host for AlpacaStreamClient (GG-MD-WS-001). Owns client lifecycle:
// auto-connect when enabled, restart only when the symbol SET actually changes,
// honest DISCONNECTED status while disabled or after retries are exhausted.

import { useEffect, useRef, useState } from 'react';
import { AlpacaStreamClient, AlpacaStreamQuote } from '../utils/alpacaStreamManager.js';
import type { MarketDataTransportStatus } from '../utils/marketDataTransport.js';

export interface UseAlpacaStreamSyncOptions {
  enabled: boolean;
  symbols: string[];
  getAuthHeaders: () => Record<string, string>;
  onQuotes?: (quotes: AlpacaStreamQuote[]) => void;
}

export function useAlpacaStreamSync(options: UseAlpacaStreamSyncOptions): { streamStatus: MarketDataTransportStatus } {
  const { enabled, symbols, getAuthHeaders } = options;
  const [streamStatus, setStreamStatus] = useState<MarketDataTransportStatus>('DISCONNECTED');
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const symbolKey = symbols.slice().sort().join(',');
  const clientRef = useRef<AlpacaStreamClient | null>(null);

  useEffect(() => {
    if (!enabled) {
      if (clientRef.current) { clientRef.current.disconnect(); clientRef.current = null; }
      setStreamStatus('DISCONNECTED');
      return;
    }
    if (!clientRef.current) {
      const client = new AlpacaStreamClient({
        symbols,
        getAuthHeaders,
        onQuotes: (quotes) => optionsRef.current.onQuotes?.(quotes),
        onStatus: (status) => setStreamStatus(status),
      });
      clientRef.current = client;
      client.start();
    } else {
      clientRef.current.updateSymbols(symbols);
    }
    // Re-run on symbol-set change only; callback identity churn must not force
    // disconnects, so options callbacks are read through optionsRef above.
  }, [enabled, symbolKey, getAuthHeaders, symbols]);

  useEffect(() => {
    return () => {
      if (clientRef.current) { clientRef.current.disconnect(); clientRef.current = null; }
    };
  }, []);

  return { streamStatus };
}