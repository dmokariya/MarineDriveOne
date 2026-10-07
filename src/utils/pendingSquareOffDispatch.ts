// src/utils/pendingSquareOffDispatch.ts
// Dispatch pending square-off orders on broker reconnect.
//
// A pending square-off is a MANAGEMENT action (close existing exposure), NOT a new
// entry. It must go through the canonical exit path (`handleExitPosition`), which
// is reduce-only and position-aware. Routing it through the entry executor opened
// underlying stock for US OCC options (whose symbols contain neither CE nor PE),
// could be blocked by the portfolio risk governor, and could book a phantom
// position. It is never routed through the entry path again.

import { getTerminalAuthHeaders } from './authSession.js';
import type { ActivePosition } from '../types.js';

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

/**
 * Close each pending square-off through the reduce-only exit path.
 *
 * `exitFn` is the canonical `handleExitPosition`. `openPositions` is the current
 * tracked live book; the entry is matched to the actual position so the correct
 * instrument (OCC option vs equity), direction, and quantity are used. An entry
 * with no tracked open position is skipped rather than fabricated — broker
 * reconciliation is the recovery mechanism and will surface any still-held
 * position back into `openPositions`.
 */
export async function dispatchPendingSquareOffs(
  exitFn: (pos: ActivePosition, reason: string) => Promise<void>,
  openPositions: readonly ActivePosition[],
  addLog: (type: string, message: string, symbol?: string) => void,
  addToast: (type: 'SUCCESS' | 'ERROR' | 'INFO' | 'WARNING', title: string, message: string) => void
): Promise<{ dispatched: number; failed: number }> {
  const entries = await fetchPendingSquareOffs();
  if (entries.length === 0) return { dispatched: 0, failed: 0 };

  let dispatched = 0;
  let failed = 0;

  for (const entry of entries) {
    const wanted = String(entry.tradingsymbol || entry.symbol || '').toUpperCase();
    const pos = openPositions.find(
      (p) => String(p.symbol || '').toUpperCase() === wanted
        || String((p as any).tradingsymbol || '').toUpperCase() === wanted
    );
    if (!pos) {
      // No tracked open position: either already flat (the flat sweeper clears the
      // manifest on reconciliation) or not yet reconciled. Never invent an entry.
      addLog('SYSTEM', `⏭️ PENDING SQUARE-OFF SKIPPED (no open position tracked): ${wanted}`, entry.symbol);
      continue;
    }

    try {
      await exitFn(pos, `PENDING_SQUAREOFF_${entry.reason}`);
      dispatched++;
      addLog('SYSTEM', `🔄 PENDING SQUARE-OFF DISPATCHED via reduce-only exit: ${wanted} (${entry.reason})`, entry.symbol);
      addToast('SUCCESS', 'Square-Off Submitted', `${wanted} — closing order submitted via the exit path.`);
    } catch (err: any) {
      failed++;
      addLog('ERROR', `❌ PENDING SQUARE-OFF ERROR: ${wanted} ${err?.message}`, entry.symbol);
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
