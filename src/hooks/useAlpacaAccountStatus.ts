// src/hooks/useAlpacaAccountStatus.ts
// Lightweight Alpaca Paper connection status polled from the terminal-auth'd
// /api/alpaca/account endpoint. Used to gate LIVE mode (and future broker
// selection) without storing broker keys in the browser.

import { useState, useEffect } from 'react';
import { getTerminalAuthHeaders } from '../utils/authSession';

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
        const res = await fetch('/api/alpaca/account', { headers: { ...getTerminalAuthHeaders() } });
        if (!res.ok) {
          if (!cancelled) setIsConnected(false);
          return;
        }
        const raw = await res.json();
        const acct = (raw.account ?? raw.raw ?? raw) as Record<string, any>;
        if (cancelled) return;
        setAccount(acct);
        setIsConnected(Boolean(acct && acct.status === 'ACTIVE'));
      } catch {
        if (!cancelled) setIsConnected(false);
      }
    };
    check();
    const timer = setInterval(check, 30000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  return { isConnected, account };
}
