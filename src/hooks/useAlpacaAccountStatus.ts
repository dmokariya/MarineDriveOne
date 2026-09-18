// src/hooks/useAlpacaAccountStatus.ts
// Lightweight Alpaca Paper connection status polled from the terminal-auth'd
// /api/alpaca/account endpoint. Used to gate LIVE mode (and future broker
// selection) without storing broker keys in the browser.

import { useState, useEffect } from 'react';
import { fetchAlpacaAccountShared } from '../utils/apiClient';

export interface AlpacaAccountStatus {
  isConnected: boolean;
  account: Record<string, any> | null;
}

export function useAlpacaAccountStatus(): AlpacaAccountStatus {
  const [isConnected, setIsConnected] = useState(false);
  const [account, setAccount] = useState<Record<string, any> | null>(null);

  useEffect(() => {
    let cancelled = false;
    const check = async () => {
      try {
        // Shared with AlpacaConnectionHeader so one 30s cycle issues one request.
        const res = await fetchAlpacaAccountShared();
        if (!res.ok) {
          if (!cancelled) setIsConnected(false);
          return;
        }
        const acct = (res.data?.account ?? res.data?.raw ?? res.data) as Record<string, any>;
        if (cancelled) return;
        setAccount(acct);
        setIsConnected(Boolean(acct && acct.status === 'ACTIVE'));
      } catch {
        if (!cancelled) setIsConnected(false);
      }
    };
    check();
    const timer = setInterval(() => {
      // PERF-007: don't poll the broker from a hidden tab.
      if (typeof document !== 'undefined' && document.hidden) return;
      check();
    }, 30000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  return { isConnected, account };
}
