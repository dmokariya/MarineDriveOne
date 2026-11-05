// src/utils/liveAuthorityReconciliation.ts
// S2/Part 9: the server's canonical LIVE book is authoritative. The browser may
// display LIVE positions but must not become trading truth: it must never
// resurrect a server-closed position, delete a server-open position, or claim a
// canonical LIVE book the server does not report.
//
// Pure helper (no I/O). Applied by the browser sync when the server book exists.

import type { ActivePosition } from '../types.js';

export interface ServerLiveAuthorityView {
  positions: Array<{ id: string; symbol: string; direction?: string; quantity?: number; entryPrice?: number; currentPrice?: number; unrealizedPnL?: number; ownership?: 'MD' | 'EXTERNAL' }>;
  closedByReconciliation: Array<{ id: string; symbol: string; ownership?: 'MD' | 'EXTERNAL' }>;
  /**
   * False until the server has completed a real broker reconcile. An UNVERIFIED
   * book is not authority: a cold server that has never looked at the broker
   * reports `positions: []`, which would otherwise erase valid LIVE positions.
   */
  verified?: boolean;
}

export interface BrowserAuthorityResult {
  positions: ActivePosition[];
  applied: boolean;
  /** Local LIVE positions removed because the server did not report them open. */
  removedIds: string[];
  /** Server positions the browser did not already have. */
  addedSymbols: string[];
}

/** True when the browser entry is a canonical LIVE position (not SHADOW). */
function isBrowserLive(p: ActivePosition): boolean {
  return p.mode === 'LIVE';
}

function mapServerPosition(sp: ServerLiveAuthorityView['positions'][number]): ActivePosition {
  const qty = Number(sp.quantity) || 0;
  return {
    id: sp.id,
    orderId: `SERVER-${sp.symbol}`,
    symbol: sp.symbol,
    tradingsymbol: sp.symbol,
    exchange: 'NASDAQ',
    direction: sp.direction === 'SELL' || String(sp.direction).toUpperCase() === 'SHORT' ? 'SELL' : 'BUY',
    quantity: qty,
    entryPrice: Number(sp.entryPrice) || 0,
    currentPrice: Number(sp.currentPrice) || Number(sp.entryPrice) || 0,
    unrealizedPnL: Number(sp.unrealizedPnL) || 0,
    unrealizedPnLPct: 0,
    status: 'OPEN',
    mode: 'LIVE',
    origin: 'AUTO',
    // Fail closed: a server-canonical position whose lineage the server did not
    // prove belongs to another app/manual trade → display-only on this desk.
    ownership: sp.ownership ?? 'EXTERNAL',
    expectedTimeHorizon: 'Server-canonical LIVE position (reconciled from Alpaca)',
    autoTimeStopEnabled: false,
    autoTrailingStopEnabled: false,
    quoteSource: 'ALPACA_LIVE'
  } as unknown as ActivePosition;
}

/**
 * Reconcile browser LIVE positions against the server canonical book. When
 * `server` is null (server unreachable) the browser keeps its display-only view
 * but `applied` is false — the server remains the authority the moment it is
 * reachable again. The same applies to an UNVERIFIED (never-reconciled) book:
 * "we have not looked yet" must never be applied as "the broker is flat".
 */
export function reconcileBrowserWithServerAuthority(
  local: ActivePosition[],
  server: ServerLiveAuthorityView | null
): BrowserAuthorityResult {
  if (!server) return { positions: local, applied: false, removedIds: [], addedSymbols: [] };
  if (server.verified === false) return { positions: local, applied: false, removedIds: [], addedSymbols: [] };

  const serverOpenSymbols = new Set(server.positions.map((p) => p.symbol.toUpperCase()));
  const serverClosedSymbols = new Set(server.closedByReconciliation.map((c) => c.symbol.toUpperCase()));
  const out: ActivePosition[] = [];
  const removedIds: string[] = [];

  for (const p of local) {
    if (!isBrowserLive(p)) { out.push(p); continue; }
    const sym = p.symbol.toUpperCase();
    if (serverOpenSymbols.has(sym)) {
      const source = server.positions.find((sp) => sp.symbol.toUpperCase() === sym)!;
      out.push({ ...p,
        // Server authority carries the proven ownership. Missing ownership is
        // EXTERNAL (fail closed), never silently treated as ours.
        ownership: source.ownership ?? 'EXTERNAL',
        direction: source.direction ? (source.direction === 'SELL' || source.direction.toUpperCase() === 'SHORT' ? 'SELL' : 'BUY') : p.direction,
        quantity: source.quantity ?? p.quantity,
        entryPrice: source.entryPrice ?? p.entryPrice,
        currentPrice: source.currentPrice ?? p.currentPrice,
        unrealizedPnL: source.unrealizedPnL ?? p.unrealizedPnL
      });
      continue;
    }
    // Server does not report this LIVE position open → it is closed/unknown at
    // the broker. Do not resurrect it from browser state.
    removedIds.push(p.id);
    void serverClosedSymbols; // (both closed and unknown are non-canonical)
  }

  const addedSymbols: string[] = [];
  const localLiveSymbols = new Set(out.filter(isBrowserLive).map((p) => p.symbol.toUpperCase()));
  for (const sp of server.positions) {
    const sym = sp.symbol.toUpperCase();
    if (localLiveSymbols.has(sym)) continue;
    out.push(mapServerPosition(sp));
    addedSymbols.push(sym);
  }

  return { positions: out, applied: true, removedIds, addedSymbols };
}
