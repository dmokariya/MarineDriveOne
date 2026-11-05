// src/components/LiveBookStrip.tsx
// S2: compact READ-ONLY view of the server's canonical Alpaca-reconciled LIVE book.
// The browser displays server truth; it never reconstructs or mutates it here.
import React from 'react';
import { useServerLiveBook } from '../hooks/useServerLiveBook.js';
import { MarketBiasBadge } from './MarketBiasBadge.js';

export const LiveBookStrip: React.FC = () => {
  const { book, loading, error, reconcile } = useServerLiveBook();
  if (error && !book) {
    return <div className="rounded-xl border border-slate-700 bg-slate-950/70 p-3 text-[11px] text-slate-400">LIVE (server canonical): unavailable — {error}</div>;
  }
  if (!book) return null;
  const status = book.lastReconcileError ? `ERROR: ${book.lastReconcileError}` : 'RECONCILED';
  const tone = book.lastReconcileError ? 'text-amber-300' : 'text-emerald-300';
  const verified = book.verified !== false;
  return (
    <section className="rounded-xl border border-slate-700 bg-slate-950/70 p-3 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-xs text-slate-400 uppercase tracking-wider">LIVE — server canonical book (Alpaca reconciliation)</div>
          <div className="text-[11px] text-slate-500">Read-only. Browser is not the canonical owner of LIVE positions.</div>
        </div>
        <div className="flex items-center gap-2 text-[11px]">
          <span className={verified ? tone : 'text-amber-300'}>{verified ? status : 'UNVERIFIED — never reconciled'}</span>
          <span className="text-slate-500">{book.isPaper ? 'PAPER' : 'LIVE'} · cycles {book.reconcileCount}</span>
          <button type="button" onClick={() => void reconcile()} className="px-2 py-1 border border-slate-700 rounded uppercase text-[10px]" disabled={loading}>
            {loading ? 'RECONCILING…' : 'RECONCILE'}
          </button>
        </div>
      </div>
      {book.positions.length === 0 ? (
        <div className="text-[11px] text-slate-500">{verified ? 'No open LIVE positions reported by Alpaca.' : 'No broker read yet — this is NOT a statement that the account is flat.'}</div>
      ) : (
        <div className="grid gap-1 text-[11px]">
          {book.positions.map((p) => (
            <div key={p.id} className="flex justify-between rounded border border-slate-800 bg-slate-900 px-2 py-1">
              <span className="font-bold text-slate-200 flex items-center gap-1">
                {p.symbol} <span className="text-slate-500">{p.direction}</span>
                {p.ownership === 'EXTERNAL' && (
                  <span className="rounded border border-slate-600 bg-slate-800 px-1 text-[8px] font-black text-slate-300" title="Shared-account position not opened by MarineDrive; display-only and excluded from learning.">
                    EXTERNAL
                  </span>
                )}
                <MarketBiasBadge symbol={p.symbol} direction={p.direction} />
              </span>
              <span className="tabular-nums text-slate-300">qty {p.quantity} · {p.entryPrice} → {p.currentPrice} · <span className={p.unrealizedPnL >= 0 ? 'text-emerald-300' : 'text-rose-300'}>${p.unrealizedPnL.toFixed(2)}</span></span>
            </div>
          ))}
        </div>
      )}
      {book.unmanaged.length > 0 && (
        <div className="text-[10px] text-amber-300">Unmanaged broker positions: {book.unmanaged.slice(0, 5).map((u) => `${u.symbol} ${u.direction} ${u.quantity}`).join(', ')}{book.unmanaged.length > 5 ? ' …' : ''}</div>
      )}
      {book.closedByReconciliation.length > 0 && (
        <div className="text-[10px] text-slate-500">
          Reconciled-closed: {book.closedByReconciliation.slice(-5).map((c) => `${c.symbol}${c.ownership === 'EXTERNAL' ? ' (external)' : ''}`).join(', ')}
        </div>
      )}
    </section>
  );
};

export default LiveBookStrip;
