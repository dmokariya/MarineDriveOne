// src/hooks/useServerLiveBook.ts
// S2: read the SERVER's canonical LIVE book (Alpaca-reconciled) instead of
// reconstructing LIVE truth in the browser. Read-only; never places orders.
import { useCallback, useEffect, useRef, useState } from 'react';
import { getTerminalAuthHeaders } from '../utils/authSession';

export interface ServerLiveBookView {
  positions: Array<{
    id: string;
    symbol: string;
    direction: string;
    quantity: number;
    entryPrice: number;
    currentPrice: number;
    unrealizedPnL: number;
    isPaper?: boolean;
    ownership?: 'MD' | 'EXTERNAL';
  }>;
  unmanaged: Array<{ symbol: string; direction: string; quantity: number; reason: string; ownership?: 'MD' | 'EXTERNAL' }>;
  closedByReconciliation: Array<{ symbol: string; closedAtMs: number; reason: string; ownership?: 'MD' | 'EXTERNAL' }>;
  updatedAtMs: number;
  lastReconcileAtMs: number;
  lastReconcileError: string | null;
  reconcileCount: number;
  /** False until the server has completed a real broker reconcile. */
  verified?: boolean;
  isPaper: boolean;
}

const POLL_MS = 30_000;

export function useServerLiveBook(): {
  book: ServerLiveBookView | null;
  loading: boolean;
  error: string | null;
  reconcile: () => Promise<void>;
} {
  const [book, setBook] = useState<ServerLiveBookView | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    try {
      const res = await fetch('/api/alpaca/live-book', { headers: { ...getTerminalAuthHeaders() } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json().catch(() => null);
      if (data?.book) { setBook(data.book as ServerLiveBookView); setError(null); }
      else throw new Error('malformed live book');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  }, []);

  const reconcile = useCallback(async () => {
    try {
      await fetch('/api/alpaca/live-book/reconcile', { method: 'POST', headers: { ...getTerminalAuthHeaders() } });
    } catch {
      // reconciliation failure is surfaced on the next poll's lastReconcileError
    }
    await refresh();
  }, [refresh]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void refresh();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  return { book, loading, error, reconcile };
}
