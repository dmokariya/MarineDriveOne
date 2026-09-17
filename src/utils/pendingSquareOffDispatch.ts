// src/utils/pendingSquareOffDispatch.ts
// Dispatch pending square-off orders on broker reconnect

import { getTerminalAuthHeaders } from './authSession.js';

export interface PendingSquareOffEntry {
  symbol: string;
  tradingsymbol: string;
  quantity: number;
  side: 'buy' | 'sell';
  entryPrice: number;
  stopLossPrice: number;
  targetPrice: number;
  orderId?: string;
  positionId?: string;
  mode: 'LIVE';
  timestampMs: number;
  reason: 'EMERGENCY_STOP' | 'DISCONNECT' | 'MANUAL' | 'RECONCILIATION_MISMATCH';
}

async function fetchPendingSquareOffs(): Promise<PendingSquareOffEntry[]> {
  try {
    const res = await fetch('/api/pending-squareoff', {
      headers: { ...getTerminalAuthHeaders() }
    });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data?.entries) ? data.entries : [];
  } catch {
    return [];
  }
}

async function deletePendingSquareOff(positionId: string): Promise<boolean> {
  try {
    const res = await fetch('/api/pending-squareoff', {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        ...getTerminalAuthHeaders()
      },
      body: JSON.stringify({ positionId })
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function dispatchPendingSquareOffs(
  placeOrderFn: (signal: any, origin?: 'MANUAL' | 'AUTO') => Promise<boolean>,
  addLog: (type: string, message: string, symbol?: string) => void,
  addToast: (type: 'SUCCESS' | 'ERROR' | 'INFO' | 'WARNING', title: string, message: string) => void
): Promise<{ dispatched: number; failed: number }> {
  const entries = await fetchPendingSquareOffs();
  if (entries.length === 0) return { dispatched: 0, failed: 0 };

  let dispatched = 0;
  let failed = 0;

  for (const entry of entries) {
    // Create a signal-like object for the square-off (opposite side)
    const squareOffSignal = {
      id: `sqoff_${entry.positionId}_${Date.now()}`,
      symbol: entry.tradingsymbol,
      tradingsymbol: entry.tradingsymbol,
      direction: entry.side === 'buy' ? 'SELL' : 'BUY', // Opposite to close
      entryPrice: entry.entryPrice,
      stopLossPrice: entry.stopLossPrice,
      targetPrice: entry.targetPrice,
      quantity: entry.quantity,
      optionStyle: entry.tradingsymbol.includes('CE') ? 'CALL' : entry.tradingsymbol.includes('PE') ? 'PUT' : 'EQUITY',
      strategyVersion: 'PENDING_SQUAREOFF',
      goldenGateScore: 100,
      zerodhaPayload: {
        tradingsymbol: entry.tradingsymbol,
        exchange: 'CBOE',
        quantity: entry.quantity,
        price: entry.entryPrice
      }
    };

    try {
      const result = await placeOrderFn(squareOffSignal);
      if (result) {
        dispatched++;
        // GGMD-035: do NOT delete the manifest on order submission — a refresh
        // mid-exit would drop the exit. The entry is retained until reconciliation
        // confirms the position is flat (see clearFlatPendingSquareOffs).
        addLog('SYSTEM', `🔄 PENDING SQUARE-OFF SUBMITTED (awaiting broker confirmation): ${entry.tradingsymbol} ${entry.side.toUpperCase()} x${entry.quantity} (${entry.reason})`, entry.symbol);
        addToast('SUCCESS', 'Square-Off Submitted', `${entry.tradingsymbol} ${entry.side} x${entry.quantity} — awaiting broker confirmation.`);
      } else {
        failed++;
        addLog('ERROR', `❌ PENDING SQUARE-OFF FAILED: ${entry.tradingsymbol} ${entry.side} x${entry.quantity}`, entry.symbol);
        addToast('ERROR', 'Square-Off Failed', `${entry.tradingsymbol} ${entry.side} x${entry.quantity}`);
      }
    } catch (err: any) {
      failed++;
      addLog('ERROR', `❌ PENDING SQUARE-OFF ERROR: ${entry.tradingsymbol} ${err?.message}`, entry.symbol);
    }
  }

  return { dispatched, failed };
}

/**
 * GGMD-035: remove pending square-off entries whose position is now CONFIRMED flat
 * by broker reconciliation. Reconciliation truth (not order submission) is what
 * finalizes a square-off. `openSymbols` is the set of still-open symbols (upper).
 */
export async function clearFlatPendingSquareOffs(openSymbols: Set<string>): Promise<number> {
  const entries = await fetchPendingSquareOffs();
  if (entries.length === 0) return 0;
  let cleared = 0;
  for (const entry of entries) {
    const sym = String(entry.tradingsymbol || entry.symbol || '').toUpperCase();
    if (sym && !openSymbols.has(sym)) {
      const ok = await deletePendingSquareOff(entry.positionId || entry.symbol);
      if (ok) cleared++;
    }
  }
  return cleared;
}