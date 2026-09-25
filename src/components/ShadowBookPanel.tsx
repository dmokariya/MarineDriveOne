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
import { TradeBadges, deriveActivePositionBadges, type TradeBadgeModel } from './positions/TradeBadges.js';
import type { ServerExecutorStatus, ServerSelectionLedger } from '../hooks/useAutoTraderServerState.js';
import { formatDispositionFunnelLine } from '../utils/autoTraderDisposition.js';

interface ClosedShadowRow {
  id: string;
  symbol: string;
  strategyVersion: string;
  direction: string;
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  netPnlUSD: number;
  result: string;
  timestampMs: number;
  openedAtMs: number | null;
  executionQuality: string;
  quoteSource: string;
  origin: string;
  marketRegime: string;
  mfeUsd: number | null;
  mfePct: number | null;
  mfeR: number | null;
  maeUsd: number | null;
  maePct: number | null;
  maeR: number | null;
}

function numOrNull(v: unknown): number | null {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// Mirrors deriveActivePositionBadges / originCanLearn: verified SHADOW proof,
// learning-eligible origin, and a known regime.
function serverRowLearningEligible(row: {
  executionQuality: string;
  quoteSource: string;
  origin: string;
  marketRegime: string;
}): boolean {
  const verified = row.executionQuality === 'VERIFIED_SHADOW' && row.quoteSource === 'ALPACA_LIVE';
  const regime = String(row.marketRegime || '').toUpperCase();
  const knownRegime = regime !== '' && regime !== 'UNKNOWN';
  const originOk = row.origin === 'AUTO' || row.origin === 'MANUAL';
  return verified && originOk && knownRegime;
}

function fmtDuration(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return '—';
  const totalMins = Math.floor(ms / 60_000);
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function fmtExcursion(v: number | null, prefix = '', suffix = ''): string {
  return v === null ? 'N/A' : `${prefix}${v.toFixed(2)}${suffix}`;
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
          .map((o: any) => {
            const cpm = (o.capitalProductivityMetrics && typeof o.capitalProductivityMetrics === 'object')
              ? o.capitalProductivityMetrics as Record<string, unknown>
              : {};
            const openedAtMs = numOrNull(o.evidenceProof?.openedAtMs ?? o.openedAtMs);
            return {
              id: String(o.id || ''),
              symbol: String(o.symbol || ''),
              strategyVersion: String(o.strategyVersion || ''),
              direction: String(o.positionSide || o.evidenceProof?.direction || ''),
              entryPrice: Number(o.entryPrice) || 0,
              exitPrice: Number(o.exitPrice) || 0,
              quantity: Number(o.quantity) || 0,
              netPnlUSD: Number(o.netPnlUSD) || 0,
              result: String(o.result || ''),
              timestampMs: Number(o.timestampMs) || 0,
              openedAtMs,
              executionQuality: String(o.executionQuality || ''),
              quoteSource: String(o.quoteSource || ''),
              origin: String(o.origin || ''),
              marketRegime: String(o.marketRegime || ''),
              mfeUsd: numOrNull(cpm.MFE_INR),
              mfePct: numOrNull(cpm.MFE_PCT),
              mfeR: numOrNull(cpm.MFE_R),
              maeUsd: numOrNull(cpm.MAE_INR),
              maePct: numOrNull(cpm.MAE_PCT),
              maeR: numOrNull(cpm.MAE_R)
            };
          })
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
  const nowMs = Date.now();
  const openPnl = open.reduce((acc, p) => {
    const entry = Number(p.entryPrice) || 0;
    const cur = Number(p.currentPrice) || 0;
    const qty = Number(p.quantity) || 0;
    if (!entry || !cur || !qty) return acc;
    return acc + (String(p.direction).toUpperCase() === 'SELL' ? entry - cur : cur - entry) * qty;
  }, 0);
  // Total capital deployed across all running Shadow trades (entry premium × qty).
  const runningCapital = open.reduce((acc, p) => acc + (Number(p.entryPrice) || 0) * (Number(p.quantity) || 0), 0);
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
          open {open.length} ({fmtUsd(openPnl)} unrealized) · running capital ${runningCapital.toFixed(2)} · closed {closed.length} ({fmtUsd(closedNet)} realized) · verified {verifiedClosed}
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
        <div className="text-[10px] uppercase text-slate-400 font-bold mb-1">
          Current Shadow positions ({open.length}) · total capital invested in running trades: <span className="text-fuchsia-200">${runningCapital.toFixed(2)}</span>
        </div>
        {open.length === 0 ? (
          <div className="text-[11px] text-slate-500">No open Shadow positions right now.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[11px]">
              <thead>
                <tr className="text-slate-500 uppercase text-left">
                  {['Symbol', 'Strategy', 'Dir', 'Qty', 'Capital', 'Entry', 'Now', 'Unrealized', 'MFE / MAE', 'Running', 'Learning'].map((h) => <th key={h} className="px-2 py-1">{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {open.map((p, i) => {
                  const entry = Number(p.entryPrice) || 0;
                  const cur = Number(p.currentPrice) || 0;
                  const qty = Number(p.quantity) || 0;
                  const upnl = entry && cur && qty ? (String(p.direction).toUpperCase() === 'SELL' ? entry - cur : cur - entry) * qty : 0;
                  const capital = entry * qty;
                  const openedAt = Number(p.openedAtMs) || 0;
                  const running = openedAt > 0 ? fmtDuration(nowMs - openedAt) : '—';
                  const badges = deriveActivePositionBadges(p as any, nowMs);
                  return (
                    <tr key={p.id || `${p.symbol}-${i}`} className="border-t border-slate-800">
                      <td className="px-2 py-1 text-slate-100">
                        <div>{p.symbol}</div>
                        {openedAt > 0 && <div className="text-[9px] text-slate-500">open {new Date(openedAt).toLocaleTimeString('en-US', { hour12: false })}</div>}
                      </td>
                      <td className="px-2 py-1 text-slate-400">{p.strategyVersion}</td>
                      <td className="px-2 py-1 text-slate-300">{p.direction}</td>
                      <td className="px-2 py-1 tabular-nums">{qty}</td>
                      <td className="px-2 py-1 tabular-nums text-slate-200">${capital.toFixed(2)}</td>
                      <td className="px-2 py-1 tabular-nums">${entry.toFixed(2)}</td>
                      <td className="px-2 py-1 tabular-nums">${cur.toFixed(2)}</td>
                      <td className={`px-2 py-1 tabular-nums ${pnlTone(upnl)}`}>{fmtUsd(upnl)}</td>
                      <td className="px-2 py-1 tabular-nums">
                        <div className="text-emerald-400">MFE {p.mfePct != null ? `+${Number(p.mfePct).toFixed(1)}%` : 'N/A'}{p.mfeR != null ? ` (${Number(p.mfeR).toFixed(2)}R)` : ''}</div>
                        <div className="text-rose-400">MAE {p.maePct != null ? `${Number(p.maePct).toFixed(1)}%` : 'N/A'}{p.maeR != null ? ` (${Number(p.maeR).toFixed(2)}R)` : ''}</div>
                      </td>
                      <td className="px-2 py-1 tabular-nums text-amber-300">{running}</td>
                      <td className="px-2 py-1"><TradeBadges model={badges} /></td>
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
                  {['Closed', 'Held', 'Symbol', 'Strategy', 'Dir', 'Entry', 'Exit', 'Net P&L', 'MFE / MAE', 'Result', 'Learning', 'Verified'].map((h) => <th key={h} className="px-2 py-1">{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {closed.map((r) => {
                  const held = r.openedAtMs !== null && r.timestampMs > r.openedAtMs ? fmtDuration(r.timestampMs - r.openedAtMs) : '—';
                  const badgeModel: TradeBadgeModel = {
                    verifiedShadow: r.executionQuality === 'VERIFIED_SHADOW' && r.quoteSource === 'ALPACA_LIVE',
                    learningEligible: serverRowLearningEligible(r),
                    marketRegime: r.marketRegime && r.marketRegime.toUpperCase() !== 'UNKNOWN' ? r.marketRegime : undefined
                  };
                  return (
                    <tr key={r.id} className="border-t border-slate-800">
                      <td className="px-2 py-1 tabular-nums text-slate-400">{new Date(r.timestampMs).toISOString().slice(11, 19)}</td>
                      <td className="px-2 py-1 tabular-nums text-amber-300">{held}</td>
                      <td className="px-2 py-1 text-slate-100">{r.symbol}</td>
                      <td className="px-2 py-1 text-slate-400">{r.strategyVersion}</td>
                      <td className="px-2 py-1 text-slate-300">{r.direction}</td>
                      <td className="px-2 py-1 tabular-nums">${r.entryPrice.toFixed(2)}</td>
                      <td className="px-2 py-1 tabular-nums">${r.exitPrice.toFixed(2)}</td>
                      <td className={`px-2 py-1 tabular-nums ${pnlTone(r.netPnlUSD)}`}>{fmtUsd(r.netPnlUSD)}</td>
                      <td className="px-2 py-1 tabular-nums">
                        <div className="text-emerald-400">MFE {fmtExcursion(r.mfePct, '', '%')}{r.mfeR !== null ? ` (${fmtExcursion(r.mfeR, '', 'R')})` : ''}</div>
                        <div className="text-rose-400">MAE {fmtExcursion(r.maePct, '', '%')}{r.maeR !== null ? ` (${fmtExcursion(r.maeR, '', 'R')})` : ''}</div>
                      </td>
                      <td className="px-2 py-1 text-slate-300">{r.result}</td>
                      <td className="px-2 py-1"><TradeBadges model={badgeModel} /></td>
                      <td className="px-2 py-1">
                        {r.executionQuality === 'VERIFIED_SHADOW' && r.quoteSource === 'ALPACA_LIVE'
                          ? <span className="text-emerald-400">VERIFIED</span>
                          : <span className="text-amber-400">{r.executionQuality || 'UNVERIFIED'}</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {serverExecutor && (serverExecutor.strategyAttribution || serverExecutor.cohortEdgeGates || serverExecutor.exitPathCount !== undefined) && (() => {
        const a = serverExecutor.strategyAttribution;
        const gates = Object.entries(serverExecutor.cohortEdgeGates || {});
        return (
          <div className="text-[11px] tabular-nums border-t border-slate-800 pt-2 space-y-0.5">
            {a && (
              <div>
                <span className="text-slate-400">Strategy attribution (last scan): </span>
                <span className={a.gap === 'STRICT_RULES' ? 'text-amber-300' : a.gap === 'DATA_GAP' ? 'text-rose-300' : a.gap === 'NONE' ? 'text-emerald-300' : 'text-slate-300'}>gap {a.gap}</span>
                <span className="text-slate-400"> · strategized {a.strategizedCandidates}/{a.candidates} · valid candles {a.validCandleCandidates}</span>
                <span className="text-slate-500"> (unstrategized: {a.unstrategizedWithValidCandles} rules / {a.unstrategizedWithoutCandles} no-candles)</span>
              </div>
            )}
            <div>
              <span className="text-slate-400">Cohort edge gates: </span>
              {gates.length === 0
                ? <span className="text-slate-500">none (no confidently-negative cohort) · exit paths captured: {serverExecutor.exitPathCount ?? 0}</span>
                : <span className="text-amber-300">{gates.map(([k, v]) => `${k} ${v}`).join(' · ')} · exit paths captured: {serverExecutor.exitPathCount ?? 0}</span>}
            </div>
          </div>
        );
      })()}

      {serverExecutor?.lastSummary && (
        <div className="text-[11px] text-slate-300 tabular-nums border-t border-slate-800 pt-2">
          Last cycle funnel: scanned {serverExecutor.lastSummary.candidatesScanned ?? '—'} → eligible {serverExecutor.lastSummary.candidatesEligible ?? '—'} → entered {serverExecutor.lastSummary.entriesExecuted ?? '—'} · exits {serverExecutor.lastSummary.exitsTriggered ?? '—'} · trusted quotes {serverExecutor.lastSummary.quotesTrusted ?? '—'}/{serverExecutor.lastSummary.quotesRequested ?? '—'}
        </div>
      )}

      {serverExecutor?.lastDisposition && (
        <div className="text-[11px] text-slate-300 tabular-nums border-t border-slate-800 pt-2">
          FULL dispositions: {formatDispositionFunnelLine(serverExecutor.lastDisposition)}
        </div>
      )}

      {serverExecutor?.lastHydration && !serverExecutor.lastHydration.skipped &&
        (serverExecutor.lastHydration.restoredPositions > 0 || serverExecutor.lastHydration.expiredContracts > 0 || serverExecutor.lastHydration.alreadyClosed > 0) && (
        <div className="text-[11px] text-slate-400 tabular-nums border-t border-slate-800 pt-2">
          Recovery: restored {serverExecutor.lastHydration.restoredPositions} open
          {serverExecutor.lastHydration.persistedAgeMs !== null ? ` (state age ${(serverExecutor.lastHydration.persistedAgeMs / 3_600_000).toFixed(1)}h)` : ''}
          {serverExecutor.lastHydration.expiredContracts > 0 ? ` · ${serverExecutor.lastHydration.expiredContracts} expired contract(s) classified` : ''}
          {serverExecutor.lastHydration.alreadyClosed > 0 ? ` · ${serverExecutor.lastHydration.alreadyClosed} already-closed skipped` : ''}
        </div>
      )}

      {(() => {
        const brain = serverExecutor?.brain;
        if (!brain) return null;
        const healthy = brain.health === 'HEALTHY';
        return (
          <div className={`text-[11px] tabular-nums border-t border-slate-800 pt-2 ${healthy ? 'text-slate-400' : 'text-amber-300'}`}>
            Brain: {brain.health}
            {brain.healthReason ? ` — ${brain.healthReason}` : ''} · trusted outcomes {brain.trustedOutcomes}
            {!healthy ? ' · ranking hints degraded, execution unaffected' : ''}
          </div>
        );
      })()}

      {(() => {
        const own = serverExecutor?.ownership;
        if (!own) return null;
        const label = own.role === 'LEADER' ? 'Leader' : own.role === 'FOLLOWER' ? 'Standby' : 'Ownership unavailable';
        const tone = own.role === 'LEADER' ? 'text-slate-400' : 'text-amber-300';
        return (
          <div className={`text-[11px] tabular-nums border-t border-slate-800 pt-2 ${tone}`}>
            Executor: {label}
            {own.ownerIdAbbrev ? ` (${own.ownerIdAbbrev}${own.generation ? ` · gen ${own.generation}` : ''})` : ''}
            {own.role !== 'LEADER' && own.lastError ? ` — ${own.lastError}` : ''}
          </div>
        );
      })()}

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
