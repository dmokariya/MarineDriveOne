// src/components/LiteBookPanel.tsx
// Read-only isolated LITE_V1 Shadow book (MD-LITE-01). It runs alongside the FULL
// Shadow book on the same market snapshot, keeps a separate durable doc and P&L, and
// never places LIVE orders or enters FULL learning. Every value comes from the Brain
// snapshot's liteBook payload; nothing here is recomputed into an execution decision.
import React from 'react';
import type { BrainSnapshot } from '../utils/marineDriveBrain.js';
import { formatDispositionFunnelLine } from '../utils/autoTraderDisposition.js';

export type LiteBookView = NonNullable<BrainSnapshot['liteBook']>;

function fmtUsd(n: number | null | undefined): string {
  return n === null || n === undefined || !Number.isFinite(n) ? '—' : `${n >= 0 ? '+' : ''}$${n.toFixed(2)}`;
}
function fmtPct(n: number | null | undefined): string {
  return n === null || n === undefined || !Number.isFinite(n) ? '—' : `${n.toFixed(1)}%`;
}
function fmtPf(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—';
  if (!Number.isFinite(n)) return '∞';
  return n.toFixed(2);
}
function winPct(m: { trades: number; wins: number }): string {
  return m.trades > 0 ? fmtPct((m.wins / m.trades) * 100) : '—';
}
function fmtDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  const totalMins = Math.floor(ms / 60_000);
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}
function pnlTone(n: number): string {
  return n > 0 ? 'text-positive' : n < 0 ? 'text-negative' : 'text-muted';
}

export const LiteBookPanel: React.FC<{ book: LiteBookView }> = ({ book }) => {
  const nowMs = Date.now();
  const compareRows: Array<[string, string, string]> = [
    ['Trades', String(book.fullMetrics.trades), String(book.metrics.trades)],
    ['Win %', winPct(book.fullMetrics), winPct(book.metrics)],
    ['Net P&L', fmtUsd(book.fullMetrics.netPnlUSD), fmtUsd(book.metrics.netPnlUSD)],
    ['Expectancy', fmtUsd(book.fullMetrics.netExpectancyUSD), fmtUsd(book.metrics.netExpectancyUSD)],
    ['Profit factor', fmtPf(book.fullMetrics.profitFactor), fmtPf(book.metrics.profitFactor)],
    ['Max drawdown', fmtUsd(book.fullMetrics.maxDrawdownUSD), fmtUsd(book.metrics.maxDrawdownUSD)]
  ];
  const openCapital = book.positions.reduce((acc, p) => acc + (Number(p.entryPrice) || 0) * (Number(p.quantity) || 0), 0);
  return (
    <section className="rounded-xl border border-amber-700/60 bg-amber-950/10 p-4 space-y-3 text-xs font-mono">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-xs text-amber-300 uppercase tracking-wider font-black">LITE_V1 — Shadow book (runs alongside FULL)</div>
          <div className="text-[11px] text-slate-400">Same market snapshot · separate durable doc &amp; P&amp;L · never enters FULL learning · never places LIVE orders.</div>
        </div>
        <div className="text-[11px] text-slate-300 tabular-nums">
          {book.running ? 'RUNNING' : book.enabled ? 'ENABLED · waiting for FULL' : 'disabled (set MARINEDRIVE_LITE_BOOK=1 to enable)'} · open {book.openCount} · closed {book.closedCount} · last cycle {book.lastCycleAtMs ? new Date(book.lastCycleAtMs).toISOString().slice(11, 19) : '—'}
        </div>
      </div>

      {book.disposition && (
        <div className="text-[11px] text-slate-300 tabular-nums border-t border-amber-800/40 pt-2">
          LITE dispositions: {formatDispositionFunnelLine(book.disposition)}
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-[10px]">
          <thead>
            <tr className="text-muted uppercase text-left"><th className="px-1 py-1">Metric</th><th className="px-1 py-1">FULL (evidence)</th><th className="px-1 py-1">LITE (live book)</th></tr>
          </thead>
          <tbody>
            {compareRows.map(([label, f, l]) => (
              <tr key={label} className="border-t border-border/60"><td className="px-1 py-1 text-muted">{label}</td><td className="px-1 py-1 tabular-nums">{f}</td><td className="px-1 py-1 tabular-nums">{l}</td></tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px]">
        <div className="border border-border rounded p-1"><span className="text-muted uppercase">Both traded</span><div className="font-bold tabular-nums">{book.buckets.bothTraded}</div></div>
        <div className="border border-border rounded p-1"><span className="text-muted uppercase">Full only</span><div className="font-bold tabular-nums">{book.buckets.fullOnly}</div></div>
        <div className="border border-border rounded p-1"><span className="text-muted uppercase">Lite only</span><div className="font-bold tabular-nums">{book.buckets.liteOnly}</div></div>
        <div className="border border-border rounded p-1"><span className="text-muted uppercase">Both rejected</span><div className="font-bold tabular-nums">{book.buckets.bothRejected}</div></div>
      </div>

      <div>
        <div className="text-[10px] uppercase text-muted font-bold mb-1">
          Open LITE positions ({book.positions.length}) · capital deployed ${openCapital.toFixed(2)}
        </div>
        {book.positions.length === 0 ? (
          <div className="text-[11px] text-slate-500">No open LITE positions right now.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[10px]">
              <thead>
                <tr className="text-muted uppercase text-left">
                  {['Symbol', 'Strategy', 'Dir', 'Qty', 'Entry', 'Now', 'Unrealized', 'Capital', 'SL', 'Target', 'MFE / MAE', 'Running', 'Quote'].map((h) => <th key={h} className="px-1 py-1">{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {book.positions.map((p) => {
                  const entry = Number(p.entryPrice) || 0;
                  const cur = Number(p.currentPrice) || 0;
                  const qty = Number(p.quantity) || 0;
                  const upnl = entry && cur && qty ? (String(p.direction).toUpperCase() === 'SELL' ? entry - cur : cur - entry) * qty : 0;
                  const running = p.openedAtMs > 0 ? fmtDuration(nowMs - p.openedAtMs) : '—';
                  return (
                    <tr key={p.id} className="border-t border-border/60">
                      <td className="px-1 py-1">
                        <div>{p.symbol}</div>
                        {p.openedAtMs > 0 && <div className="text-[9px] text-muted">open {new Date(p.openedAtMs).toISOString().slice(11, 19)}</div>}
                      </td>
                      <td className="px-1 py-1">{p.strategyVersion}</td>
                      <td className="px-1 py-1">{p.direction}</td>
                      <td className="px-1 py-1 tabular-nums">{qty}</td>
                      <td className="px-1 py-1 tabular-nums">{fmtUsd(entry)}</td>
                      <td className="px-1 py-1 tabular-nums">{fmtUsd(cur)}</td>
                      <td className={`px-1 py-1 tabular-nums ${pnlTone(upnl)}`}>{fmtUsd(upnl)}</td>
                      <td className="px-1 py-1 tabular-nums">${(entry * qty).toFixed(2)}</td>
                      <td className="px-1 py-1 tabular-nums">{fmtUsd(p.stopLossPrice)}</td>
                      <td className="px-1 py-1 tabular-nums">{fmtUsd(p.targetPrice)}</td>
                      <td className="px-1 py-1 tabular-nums">
                        <div className="text-positive">MFE +{Number(p.mfePct).toFixed(1)}% ({Number(p.mfeR).toFixed(2)}R)</div>
                        <div className="text-negative">MAE {Number(p.maePct).toFixed(1)}% ({Number(p.maeR).toFixed(2)}R)</div>
                      </td>
                      <td className="px-1 py-1 tabular-nums">{running}</td>
                      <td className="px-1 py-1 text-muted">{p.quoteSource}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {book.byStrategy.length > 0 && (
        <div className="overflow-x-auto">
          <div className="text-[10px] font-bold uppercase">LITE by strategy</div>
          <table className="w-full text-[10px]">
            <thead><tr className="text-muted uppercase text-left">{['Strategy', 'Trades', 'Win %', 'Net', 'Expectancy'].map((h) => <th key={h} className="px-1">{h}</th>)}</tr></thead>
            <tbody>
              {book.byStrategy.map((r) => (
                <tr key={r.strategyVersion} className="border-t border-border/60"><td className="px-1">{r.strategyVersion}</td><td className="px-1 tabular-nums">{r.metrics.trades}</td><td className="px-1 tabular-nums">{winPct(r.metrics)}</td><td className="px-1 tabular-nums">{fmtUsd(r.metrics.netPnlUSD)}</td><td className="px-1 tabular-nums">{fmtUsd(r.metrics.netExpectancyUSD)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div>
        <div className="text-[10px] font-bold uppercase mb-1">Exited LITE trades ({book.closed.length})</div>
        {book.closed.length === 0 ? (
          <div className="text-[11px] text-slate-500">No closed LITE trades recorded yet.</div>
        ) : (
          <div className="overflow-x-auto max-h-72">
            <table className="w-full text-[10px]">
              <thead>
                <tr className="text-muted uppercase text-left">
                  {['Closed', 'Held', 'Symbol', 'Strategy', 'Dir', 'Qty', 'Entry', 'Exit', 'Gross', 'Costs', 'Net', 'R', 'Result', 'Exit reason', 'Quote'].map((h) => <th key={h} className="px-1 py-1">{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {book.closed.map((c) => {
                  const held = c.openedAtMs > 0 && c.closedAtMs > c.openedAtMs ? fmtDuration(c.closedAtMs - c.openedAtMs) : '—';
                  return (
                    <tr key={c.id} className="border-t border-border/60">
                      <td className="px-1 py-1 tabular-nums">{new Date(c.closedAtMs).toISOString().slice(11, 19)}</td>
                      <td className="px-1 py-1 tabular-nums">{held}</td>
                      <td className="px-1 py-1">{c.symbol}</td>
                      <td className="px-1 py-1">{c.strategyVersion}</td>
                      <td className="px-1 py-1">{c.direction}</td>
                      <td className="px-1 py-1 tabular-nums">{c.quantity}</td>
                      <td className="px-1 py-1 tabular-nums">{fmtUsd(c.entryPrice)}</td>
                      <td className="px-1 py-1 tabular-nums">{fmtUsd(c.exitPrice)}</td>
                      <td className="px-1 py-1 tabular-nums">{fmtUsd(c.grossPnlUSD)}</td>
                      <td className="px-1 py-1 tabular-nums">{fmtUsd(-Math.abs(c.costsUSD))}</td>
                      <td className={`px-1 py-1 tabular-nums ${pnlTone(c.netPnlUSD)}`}>{fmtUsd(c.netPnlUSD)}</td>
                      <td className="px-1 py-1 tabular-nums">{Number(c.rMultiple).toFixed(2)}R</td>
                      <td className="px-1 py-1">{c.result}</td>
                      <td className="px-1 py-1 text-muted">{c.exitReason}</td>
                      <td className="px-1 py-1 text-muted">{c.quoteSource}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {book.rejections.length > 0 && (
        <p className="text-[10px] text-muted">Skipped: {book.rejections.slice(0, 6).map((r) => `${r.symbol}:${r.reason}`).join(', ')}{book.rejections.length > 6 ? ' …' : ''}</p>
      )}
    </section>
  );
};

export default LiteBookPanel;
