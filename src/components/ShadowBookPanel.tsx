// src/components/ShadowBookPanel.tsx
// Read-only "SHADOW — Paper Exploration" book: the server executor's simulated
// positions and its closed outcomes (verified PnL). This is NOT the real broker
// book — it exists even when no broker key is configured, and it never places an
// order. Clearly labelled so it is never confused with the Alpaca account book.
import React, { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { getTerminalAuthHeaders } from '../utils/authSession.js';
import { getISTDateStr } from '../utils/quantMemory.js';
import { buildTradeEvidenceCsv } from '../utils/serverEvidenceJournal.js';
import type { ServerExecutorStatus, ServerSelectionLedger } from '../hooks/useAutoTraderServerState.js';

interface ClosedShadowRow {
  id: string;
  symbol: string;
  strategyVersion: string;
  direction: string;
  entryPrice: number;
  exitPrice: number;
  netPnlUSD: number;
  result: string;
  timestampMs: number;
  executionQuality: string;
  quoteSource: string;
}

function fmtUsd(n: number | null | undefined): string {
  return n === null || n === undefined || !Number.isFinite(n) ? '—' : `${n >= 0 ? '+' : ''}$${n.toFixed(2)}`;
}
function pnlTone(n: number): string {
  return n > 0 ? 'text-emerald-400' : n < 0 ? 'text-rose-400' : 'text-slate-300';
}

export const ShadowBookPanel: React.FC<{
  serverExecutor?: ServerExecutorStatus | null;
  selectionLedger?: ServerSelectionLedger | null;
}> = ({ serverExecutor, selectionLedger }) => {
  const [closed, setClosed] = useState<ClosedShadowRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch('/api/trade-evidence/outcomes?limit=200', { headers: { ...getTerminalAuthHeaders() } });
        const body = await res.json().catch(() => null);
        if (!res.ok || !body?.success) throw new Error(body?.message || `HTTP ${res.status}`);
        const rows: ClosedShadowRow[] = (Array.isArray(body.outcomes) ? body.outcomes : [])
          .filter((o: any) => String(o?.tradingMode || '').toUpperCase() === 'SHADOW')
          .map((o: any) => ({
            id: String(o.id || ''),
            symbol: String(o.symbol || ''),
            strategyVersion: String(o.strategyVersion || ''),
            direction: String(o.positionSide || o.evidenceProof?.direction || ''),
            entryPrice: Number(o.entryPrice) || 0,
            exitPrice: Number(o.exitPrice) || 0,
            netPnlUSD: Number(o.netPnlUSD) || 0,
            result: String(o.result || ''),
            timestampMs: Number(o.timestampMs) || 0,
            executionQuality: String(o.executionQuality || ''),
            quoteSource: String(o.quoteSource || '')
          }))
          .sort((a: ClosedShadowRow, b: ClosedShadowRow) => b.timestampMs - a.timestampMs)
          .slice(0, 50);
        if (!cancelled) setClosed(rows);
      } catch (e: any) {
        if (!cancelled) setError(e?.message || 'Failed to load closed Shadow trades.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    const timer = setInterval(() => { void load(); }, 15_000);
    return () => { cancelled = true; clearInterval(timer); };
  }, []);

  const handleDownloadToday = async () => {
    setDownloading(true);
    setError(null);
    try {
      const res = await fetch('/api/trade-evidence/outcomes?limit=1000', { headers: { ...getTerminalAuthHeaders() } });
      const body = await res.json().catch(() => null);
      const outcomes = Array.isArray(body?.outcomes) ? body.outcomes : [];
      const today = getISTDateStr();
      const todays = outcomes.filter((o: any) => getISTDateStr(Number(o.timestampMs)) === today);
      const csv = buildTradeEvidenceCsv(todays);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `trade-evidence-${today}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (e: any) {
      setError(e?.message || 'Download failed');
    } finally {
      setDownloading(false);
    }
  };

  const open = serverExecutor?.openPositions ?? [];
  const openPnl = open.reduce((acc, p) => {
    const entry = Number(p.entryPrice) || 0;
    const cur = Number(p.currentPrice) || 0;
    const qty = Number(p.quantity) || 0;
    if (!entry || !cur || !qty) return acc;
    return acc + (String(p.direction).toUpperCase() === 'SELL' ? entry - cur : cur - entry) * qty;
  }, 0);
  const closedNet = closed.reduce((acc, r) => acc + r.netPnlUSD, 0);
  const verifiedClosed = closed.filter((r) => r.executionQuality === 'VERIFIED_SHADOW' && r.quoteSource === 'ALPACA_LIVE').length;

  return (
    <section className="rounded-xl border border-fuchsia-800/60 bg-fuchsia-950/10 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-xs text-fuchsia-300 uppercase tracking-wider font-black">Shadow — Paper Exploration</div>
          <div className="text-[11px] text-slate-400">SIMULATED fills from live quotes. No real order is ever sent to Alpaca. Exists with or without a broker key.</div>
        </div>
        <div className="text-[11px] text-slate-300 tabular-nums">
          open {open.length} ({fmtUsd(openPnl)} unrealized) · closed {closed.length} ({fmtUsd(closedNet)} realized) · verified {verifiedClosed}
        </div>
        <button
          type="button"
          onClick={handleDownloadToday}
          disabled={downloading}
          className="flex items-center gap-1 px-2 py-1 rounded border border-fuchsia-500/50 bg-fuchsia-900/30 hover:bg-fuchsia-800/40 text-fuchsia-200 text-[11px] font-bold disabled:opacity-60"
          title="Download today's closed trades as CSV (symbol, strategy, MFE/MAE, P&L, eligibility)"
        >
          <Download className="w-3 h-3" />
          {downloading ? 'Downloading…' : 'Download today\'s CSV'}
        </button>
      </div>

      <div>
        <div className="text-[10px] uppercase text-slate-400 font-bold mb-1">Current Shadow positions ({open.length})</div>
        {open.length === 0 ? (
          <div className="text-[11px] text-slate-500">No open Shadow positions right now.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[11px]">
              <thead>
                <tr className="text-slate-500 uppercase text-left">
                  {['Symbol', 'Strategy', 'Dir', 'Qty', 'Entry', 'Now', 'Unrealized'].map((h) => <th key={h} className="px-2 py-1">{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {open.map((p, i) => {
                  const entry = Number(p.entryPrice) || 0;
                  const cur = Number(p.currentPrice) || 0;
                  const qty = Number(p.quantity) || 0;
                  const upnl = entry && cur && qty ? (String(p.direction).toUpperCase() === 'SELL' ? entry - cur : cur - entry) * qty : 0;
                  return (
                    <tr key={p.id || `${p.symbol}-${i}`} className="border-t border-slate-800">
                      <td className="px-2 py-1 text-slate-100">{p.symbol}</td>
                      <td className="px-2 py-1 text-slate-400">{p.strategyVersion}</td>
                      <td className="px-2 py-1 text-slate-300">{p.direction}</td>
                      <td className="px-2 py-1 tabular-nums">{qty}</td>
                      <td className="px-2 py-1 tabular-nums">${entry.toFixed(2)}</td>
                      <td className="px-2 py-1 tabular-nums">${cur.toFixed(2)}</td>
                      <td className={`px-2 py-1 tabular-nums ${pnlTone(upnl)}`}>{fmtUsd(upnl)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div>
        <div className="text-[10px] uppercase text-slate-400 font-bold mb-1">Exited Shadow trades ({closed.length})</div>
        {error && <div className="text-[11px] text-rose-300">{error}</div>}
        {!error && closed.length === 0 && <div className="text-[11px] text-slate-500">{loading ? 'Loading…' : 'No closed Shadow trades recorded yet.'}</div>}
        {closed.length > 0 && (
          <div className="overflow-x-auto max-h-72">
            <table className="w-full text-[11px]">
              <thead>
                <tr className="text-slate-500 uppercase text-left">
                  {['Time', 'Symbol', 'Strategy', 'Dir', 'Entry', 'Exit', 'Net P&L', 'Result', 'Verified'].map((h) => <th key={h} className="px-2 py-1">{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {closed.map((r) => (
                  <tr key={r.id} className="border-t border-slate-800">
                    <td className="px-2 py-1 tabular-nums text-slate-400">{new Date(r.timestampMs).toISOString().slice(11, 19)}</td>
                    <td className="px-2 py-1 text-slate-100">{r.symbol}</td>
                    <td className="px-2 py-1 text-slate-400">{r.strategyVersion}</td>
                    <td className="px-2 py-1 text-slate-300">{r.direction}</td>
                    <td className="px-2 py-1 tabular-nums">${r.entryPrice.toFixed(2)}</td>
                    <td className="px-2 py-1 tabular-nums">${r.exitPrice.toFixed(2)}</td>
                    <td className={`px-2 py-1 tabular-nums ${pnlTone(r.netPnlUSD)}`}>{fmtUsd(r.netPnlUSD)}</td>
                    <td className="px-2 py-1 text-slate-300">{r.result}</td>
                    <td className="px-2 py-1">
                      {r.executionQuality === 'VERIFIED_SHADOW' && r.quoteSource === 'ALPACA_LIVE'
                        ? <span className="text-emerald-400">VERIFIED</span>
                        : <span className="text-amber-400">{r.executionQuality || 'UNVERIFIED'}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {serverExecutor?.lastSummary && (
        <div className="text-[11px] text-slate-300 tabular-nums border-t border-slate-800 pt-2">
          Last cycle funnel: scanned {serverExecutor.lastSummary.candidatesScanned ?? '—'} → eligible {serverExecutor.lastSummary.candidatesEligible ?? '—'} → entered {serverExecutor.lastSummary.entriesExecuted ?? '—'} · exits {serverExecutor.lastSummary.exitsTriggered ?? '—'} · trusted quotes {serverExecutor.lastSummary.quotesTrusted ?? '—'}/{serverExecutor.lastSummary.quotesRequested ?? '—'}
        </div>
      )}

      {(serverExecutor?.lastSummary?.errors?.length ?? 0) > 0 && (
        <div className="text-[11px] text-amber-300 border-t border-slate-800 pt-2">
          Last cycle server errors: {serverExecutor!.lastSummary!.errors!.slice(0, 3).join(' · ')}
        </div>
      )}

      <div>
        <div className="text-[10px] uppercase text-slate-400 font-bold mb-1">
          Server decisions — what existed and what didn&apos;t
          {selectionLedger ? ` (${selectionLedger.counts.accepted} accepted / ${selectionLedger.counts.rejected} rejected)` : ''}
        </div>
        {!selectionLedger || selectionLedger.decisions.length === 0 ? (
          <div className="text-[11px] text-slate-500">No server selection decisions recorded yet.</div>
        ) : (
          <div className="overflow-x-auto max-h-72">
            <table className="w-full text-[11px]">
              <thead>
                <tr className="text-slate-500 uppercase text-left">
                  {['Time', 'Symbol', 'Strategy', 'Dir', 'Decision', 'Reason', 'Counterfactual'].map((h) => <th key={h} className="px-2 py-1">{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {selectionLedger.decisions.map((d, i) => (
                  <tr key={`${d.symbol}-${d.atMs}-${i}`} className="border-t border-slate-800">
                    <td className="px-2 py-1 tabular-nums text-slate-400">{new Date(d.atMs).toISOString().slice(11, 19)}</td>
                    <td className="px-2 py-1 text-slate-100">{d.symbol}</td>
                    <td className="px-2 py-1 text-slate-400">{d.strategyVersion}</td>
                    <td className="px-2 py-1 text-slate-300">{d.direction}</td>
                    <td className={`px-2 py-1 font-bold ${d.outcome === 'ACCEPTED' ? 'text-emerald-400' : 'text-slate-400'}`}>{d.outcome}</td>
                    <td className="px-2 py-1 text-slate-400">{d.reasonCode}</td>
                    <td className="px-2 py-1 text-slate-400">
                      {d.label ? `${d.label}${d.paperNetPnlUSD === null ? '' : ` (${fmtUsd(d.paperNetPnlUSD)})`}` : d.status}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
};

export default ShadowBookPanel;
