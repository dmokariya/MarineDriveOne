// src/components/LiteBookPanel.tsx
// Read-only isolated LITE_V1 Shadow book (MD-LITE-01). It runs alongside the FULL
// Shadow book on the same market snapshot, keeps a separate durable doc and P&L, and
// never places LIVE orders or enters FULL learning. Every value comes from the Brain
// snapshot's liteBook payload; nothing here is recomputed into an execution decision.
import React from 'react';
import type { BrainSnapshot } from '../utils/marineDriveBrain.js';
import { formatDispositionFunnelLine } from '../utils/autoTraderDisposition.js';
import { MarketBiasBadge } from './MarketBiasBadge.js';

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
  return n > 0 ? 'text-emerald-300' : n < 0 ? 'text-rose-300' : 'text-slate-400';
}
function toneOf(n: number | null | undefined): string {
  return Number(n) > 0 ? 'text-emerald-300' : Number(n) < 0 ? 'text-rose-300' : 'text-slate-400';
}
function resultBadge(result: string): string {
  const r = String(result || '').toUpperCase();
  return r === 'WIN'
    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40'
    : r === 'LOSS'
      ? 'bg-rose-500/15 text-rose-300 border border-rose-500/40'
      : 'bg-amber-500/15 text-amber-300 border border-amber-500/40';
}
function quoteTone(source: string | undefined): string {
  return String(source || '').toUpperCase() === 'ALPACA_LIVE' ? 'text-emerald-300' : 'text-amber-300';
}
function winTone(pct: number | null | undefined): string {
  const v = Number(pct);
  return Number.isFinite(v) && v >= 50 ? 'text-emerald-300' : 'text-slate-300';
}

export const LiteBookPanel: React.FC<{ book: LiteBookView }> = ({ book }) => {
  const nowMs = Date.now();
  const compareRows: Array<{ label: string; full: string; lite: string; fullTone?: string; liteTone?: string }> = [
    { label: 'Trades', full: String(book.fullMetrics.trades), lite: String(book.metrics.trades) },
    { label: 'Win %', full: winPct(book.fullMetrics), lite: winPct(book.metrics), fullTone: winTone((book.fullMetrics.wins / Math.max(1, book.fullMetrics.trades)) * 100), liteTone: winTone((book.metrics.wins / Math.max(1, book.metrics.trades)) * 100) },
    { label: 'Net P&L', full: fmtUsd(book.fullMetrics.netPnlUSD), lite: fmtUsd(book.metrics.netPnlUSD), fullTone: toneOf(book.fullMetrics.netPnlUSD), liteTone: toneOf(book.metrics.netPnlUSD) },
    { label: 'Expectancy', full: fmtUsd(book.fullMetrics.netExpectancyUSD), lite: fmtUsd(book.metrics.netExpectancyUSD), fullTone: toneOf(book.fullMetrics.netExpectancyUSD), liteTone: toneOf(book.metrics.netExpectancyUSD) },
    { label: 'Profit factor', full: fmtPf(book.fullMetrics.profitFactor), lite: fmtPf(book.metrics.profitFactor), fullTone: toneOf((book.fullMetrics.profitFactor ?? 0) - 1), liteTone: toneOf((book.metrics.profitFactor ?? 0) - 1) },
    { label: 'Max drawdown', full: fmtUsd(book.fullMetrics.maxDrawdownUSD), lite: fmtUsd(book.metrics.maxDrawdownUSD), fullTone: 'text-rose-300', liteTone: 'text-rose-300' }
  ];
  const openCapital = book.positions.reduce((acc, p) => acc + (Number(p.entryPrice) || 0) * (Number(p.quantity) || 0), 0);
  return (
    <section className="rounded-xl border border-amber-600/50 bg-gradient-to-br from-amber-950/25 via-[#0B0F19] to-[#0B0F19] p-4 space-y-3 text-xs font-mono shadow-lg">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-800/40 pb-2">
        <div>
          <div className="text-xs text-amber-200 uppercase tracking-wider font-black flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
            LITE_V1 — Shadow book (runs alongside FULL)
          </div>
          <div className="text-[11px] text-slate-400">Same market snapshot · separate durable doc &amp; P&amp;L · never enters FULL learning · never places LIVE orders.</div>
        </div>
        <div className="text-[11px] text-slate-200 tabular-nums">
          <span className={`px-1.5 py-0.5 rounded font-bold ${book.running ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40' : book.enabled ? 'bg-amber-500/15 text-amber-300 border border-amber-500/40' : 'bg-slate-800 text-slate-400 border border-slate-700'}`}>
            {book.running ? 'RUNNING' : book.enabled ? 'ENABLED · waiting for FULL' : 'disabled'}
          </span>
          {' · '}open <span className="text-amber-300 font-bold">{book.openCount}</span>
          {' · '}closed <span className="text-slate-200 font-bold">{book.closedCount}</span>
          {' · '}last cycle {book.lastCycleAtMs ? new Date(book.lastCycleAtMs).toISOString().slice(11, 19) : '—'}
        </div>
      </div>

      {book.disposition && (
        <div className="text-[11px] text-slate-300 tabular-nums border-t border-amber-800/30 pt-2">
          LITE dispositions: {formatDispositionFunnelLine(book.disposition)}
        </div>
      )}

      <div className="overflow-x-auto rounded border border-slate-800">
        <table className="w-full text-[10px]">
          <thead className="bg-slate-900/80">
            <tr className="text-slate-500 uppercase text-left">
              <th className="px-2 py-1.5">Metric</th>
              <th className="px-2 py-1.5 text-purple-300">FULL (evidence)</th>
              <th className="px-2 py-1.5 text-amber-300">LITE (live book)</th>
            </tr>
          </thead>
          <tbody>
            {compareRows.map((row) => (
              <tr key={row.label} className="border-t border-slate-800/70 hover:bg-slate-900/40">
                <td className="px-2 py-1 text-slate-400">{row.label}</td>
                <td className={`px-2 py-1 tabular-nums font-bold ${row.fullTone || 'text-slate-200'}`}>{row.full}</td>
                <td className={`px-2 py-1 tabular-nums font-bold ${row.liteTone || 'text-slate-200'}`}>{row.lite}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px]">
        <div className="border border-emerald-700/50 bg-emerald-950/20 rounded p-1.5"><span className="text-emerald-400/80 uppercase">Both traded</span><div className="font-black text-emerald-300 tabular-nums">{book.buckets.bothTraded}</div></div>
        <div className="border border-purple-700/50 bg-purple-950/20 rounded p-1.5"><span className="text-purple-300/80 uppercase">Full only</span><div className="font-black text-purple-200 tabular-nums">{book.buckets.fullOnly}</div></div>
        <div className="border border-amber-700/50 bg-amber-950/20 rounded p-1.5"><span className="text-amber-300/80 uppercase">Lite only</span><div className="font-black text-amber-200 tabular-nums">{book.buckets.liteOnly}</div></div>
        <div className="border border-rose-700/50 bg-rose-950/20 rounded p-1.5"><span className="text-rose-300/80 uppercase">Both rejected</span><div className="font-black text-rose-200 tabular-nums">{book.buckets.bothRejected}</div></div>
      </div>

      <div>
        <div className="text-[10px] uppercase text-slate-400 font-bold mb-1">
          Open LITE positions ({book.positions.length}) · capital deployed <span className="text-amber-300">${openCapital.toFixed(2)}</span>
        </div>
        {book.positions.length === 0 ? (
          <div className="text-[11px] text-slate-500">No open LITE positions right now.</div>
        ) : (
          <div className="overflow-x-auto rounded border border-slate-800">
            <table className="w-full text-[10px]">
              <thead className="bg-slate-900/80">
                <tr className="text-slate-500 uppercase text-left">
                  {['Symbol', 'Strategy', 'Dir', 'Bias', 'Qty', 'Entry', 'Now', 'Unrealized', 'Capital', 'SL', 'Target', 'MFE / MAE', 'Running', 'Quote'].map((h) => <th key={h} className="px-1.5 py-1">{h}</th>)}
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
                    <tr key={p.id} className="border-t border-slate-800/70 hover:bg-slate-900/40">
                      <td className="px-1.5 py-1">
                        <div className="text-slate-100">{p.symbol}</div>
                        {p.openedAtMs > 0 && <div className="text-[9px] text-slate-500">open {new Date(p.openedAtMs).toISOString().slice(11, 19)}</div>}
                      </td>
                      <td className="px-1.5 py-1 text-slate-400">{p.strategyVersion}</td>
                      <td className="px-1.5 py-1 text-slate-300">{p.direction}</td>
                      <td className="px-1.5 py-1"><MarketBiasBadge symbol={p.symbol} direction={p.direction} /></td>
                      <td className="px-1.5 py-1 tabular-nums text-slate-200">{qty}</td>
                      <td className="px-1.5 py-1 tabular-nums">${entry.toFixed(2)}</td>
                      <td className="px-1.5 py-1 tabular-nums">${cur.toFixed(2)}</td>
                      <td className={`px-1.5 py-1 tabular-nums font-bold ${pnlTone(upnl)}`}>{fmtUsd(upnl)}</td>
                      <td className="px-1.5 py-1 tabular-nums text-slate-300">${(entry * qty).toFixed(2)}</td>
                      <td className="px-1.5 py-1 tabular-nums text-rose-300">{fmtUsd(p.stopLossPrice)}</td>
                      <td className="px-1.5 py-1 tabular-nums text-emerald-300">{fmtUsd(p.targetPrice)}</td>
                      <td className="px-1.5 py-1 tabular-nums">
                        <div className="text-emerald-300">MFE +{Number(p.mfePct).toFixed(1)}% ({Number(p.mfeR).toFixed(2)}R)</div>
                        <div className="text-rose-300">MAE {Number(p.maePct).toFixed(1)}% ({Number(p.maeR).toFixed(2)}R)</div>
                      </td>
                      <td className="px-1.5 py-1 tabular-nums text-amber-300">{running}</td>
                      <td className={`px-1.5 py-1 ${quoteTone(p.quoteSource)}`}>{p.quoteSource}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {book.byStrategy.length > 0 && (
        <div className="overflow-x-auto rounded border border-slate-800">
          <div className="text-[10px] font-bold uppercase text-slate-400 px-2 py-1 bg-slate-900/80">LITE by strategy</div>
          <table className="w-full text-[10px]">
            <thead><tr className="text-slate-500 uppercase text-left">{['Strategy', 'Trades', 'Win %', 'Net', 'Expectancy'].map((h) => <th key={h} className="px-2 py-1">{h}</th>)}</tr></thead>
            <tbody>
              {book.byStrategy.map((r) => (
                <tr key={r.strategyVersion} className="border-t border-slate-800/70 hover:bg-slate-900/40">
                  <td className="px-2 py-1 text-slate-300">{r.strategyVersion}</td>
                  <td className="px-2 py-1 tabular-nums">{r.metrics.trades}</td>
                  <td className={`px-2 py-1 tabular-nums ${winTone((r.metrics.wins / Math.max(1, r.metrics.trades)) * 100)}`}>{winPct(r.metrics)}</td>
                  <td className={`px-2 py-1 tabular-nums font-bold ${pnlTone(r.metrics.netPnlUSD)}`}>{fmtUsd(r.metrics.netPnlUSD)}</td>
                  <td className={`px-2 py-1 tabular-nums ${pnlTone(r.metrics.netExpectancyUSD)}`}>{fmtUsd(r.metrics.netExpectancyUSD)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div>
        <div className="text-[10px] font-bold uppercase text-slate-400 mb-1">Exited LITE trades ({book.closed.length})</div>
        {book.closed.length === 0 ? (
          <div className="text-[11px] text-slate-500">No closed LITE trades recorded yet.</div>
        ) : (
          <div className="overflow-x-auto max-h-72 rounded border border-slate-800">
            <table className="w-full text-[10px]">
              <thead className="bg-slate-900/80 sticky top-0">
                <tr className="text-slate-500 uppercase text-left">
                  {['Closed', 'Held', 'Symbol', 'Strategy', 'Dir', 'Bias', 'Qty', 'Entry', 'Exit', 'Gross', 'Costs', 'Net', 'R', 'Result', 'Exit reason', 'Quote'].map((h) => <th key={h} className="px-1.5 py-1">{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {book.closed.map((c) => {
                  const held = c.openedAtMs > 0 && c.closedAtMs > c.openedAtMs ? fmtDuration(c.closedAtMs - c.openedAtMs) : '—';
                  return (
                    <tr key={c.id} className="border-t border-slate-800/70 hover:bg-slate-900/40">
                      <td className="px-1.5 py-1 tabular-nums text-slate-400">{new Date(c.closedAtMs).toISOString().slice(11, 19)}</td>
                      <td className="px-1.5 py-1 tabular-nums text-amber-300">{held}</td>
                      <td className="px-1.5 py-1 text-slate-100">{c.symbol}</td>
                      <td className="px-1.5 py-1 text-slate-400">{c.strategyVersion}</td>
                      <td className="px-1.5 py-1 text-slate-300">{c.direction}</td>
                      <td className="px-1.5 py-1"><MarketBiasBadge symbol={c.symbol} direction={c.direction} /></td>
                      <td className="px-1.5 py-1 tabular-nums text-slate-300">{c.quantity}</td>
                      <td className="px-1.5 py-1 tabular-nums">${Number(c.entryPrice).toFixed(2)}</td>
                      <td className="px-1.5 py-1 tabular-nums">${Number(c.exitPrice).toFixed(2)}</td>
                      <td className={`px-1.5 py-1 tabular-nums ${pnlTone(Number(c.grossPnlUSD))}`}>{fmtUsd(c.grossPnlUSD)}</td>
                      <td className="px-1.5 py-1 tabular-nums text-amber-300">{fmtUsd(-Math.abs(c.costsUSD))}</td>
                      <td className={`px-1.5 py-1 tabular-nums font-bold ${pnlTone(c.netPnlUSD)}`}>{fmtUsd(c.netPnlUSD)}</td>
                      <td className={`px-1.5 py-1 tabular-nums ${pnlTone(Number(c.rMultiple))}`}>{Number(c.rMultiple).toFixed(2)}R</td>
                      <td className="px-1.5 py-1"><span className={`px-1.5 py-0.5 rounded text-[9px] font-black ${resultBadge(c.result)}`}>{c.result}</span></td>
                      <td className="px-1.5 py-1 text-slate-400">{c.exitReason}</td>
                      <td className={`px-1.5 py-1 ${quoteTone(c.quoteSource)}`}>{c.quoteSource}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {book.rejections.length > 0 && (
        <p className="text-[10px] text-slate-400">Skipped: {book.rejections.slice(0, 6).map((r) => `${r.symbol}:${r.reason}`).join(', ')}{book.rejections.length > 6 ? ' …' : ''}</p>
      )}
    </section>
  );
};

export default LiteBookPanel;
