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
  const { enabled, symbols } = options;
  const [streamStatus, setStreamStatus] = useState<MarketDataTransportStatus>('DISCONNECTED');
  const optionsRef = useRef(options);
  optionsRef.current = options;
  // callback identity changes every render from most callers; read headers via ref
  // so a churning getAuthHeaders cannot restart a healthy subscriber (GG-MD-WS-002).
  const getAuthHeadersRef = useRef(options.getAuthHeaders);
  getAuthHeadersRef.current = options.getAuthHeaders;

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
        getAuthHeaders: () => getAuthHeadersRef.current(),
        onQuotes: (quotes) => optionsRef.current.onQuotes?.(quotes),
        onStatus: (status) => setStreamStatus(status),
      });
      clientRef.current = client;
      client.start();
    } else {
      clientRef.current.updateSymbols(symbols);
    }
    // Re-run on the symbol-set change or enabled-state only; callback identity and
    // array identity churn must not force disconnects, so callbacks, headers, and
    // symbols are read through optionsRef at dispatch time (symbolSet drives the
    // closure's effective set via symbolKey, GG-MD-WS-002).
  }, [enabled, symbolKey]);

  useEffect(() => {
    const handleAuth = () => {
      if (clientRef.current) {
        clientRef.current.restart();
      }
    };
    window.addEventListener('marinedrive:authenticated', handleAuth);
    return () => window.removeEventListener('marinedrive:authenticated', handleAuth);
  }, []);

  useEffect(() => {
    return () => {
      if (clientRef.current) { clientRef.current.disconnect(); clientRef.current = null; }
    };
  }, []);

  return { streamStatus };
}