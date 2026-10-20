import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw, Download, Activity, BookOpen, GitBranch, FileText } from 'lucide-react';
import { getTerminalAuthHeaders } from '../../utils/authSession';
import { HistoricalResearchPanel } from './HistoricalResearchPanel';
import { RegimeInstrumentPanel } from './RegimeInstrumentPanel.js';
import { getQuantTradeJournal } from '../../utils/quantMemory';
import { mapServerOutcomeToJournalRecord, mergeJournalWithServerOutcomes } from '../../utils/serverEvidenceJournal';
import { buildLiveDiagnostics, type LiveDiagnosticsReport } from '../../utils/liveDiagnostics';
import { buildSessionExport, type SessionExportReport } from '../../utils/sessionExport';
import { selectExitRoutinePolicy, type ExitRoutinePolicy } from '../../utils/exitRoutinePolicy';
import { classifyProfitGiveback, type ProfitGivebackLearning } from '../../utils/profitGivebackLearning';
import { LEARNING_PROVENANCE_VERSION, LEARNING_MODULE_VERSIONS } from '../../utils/learningProvenance';
import { getAllOpportunityExpressions, type OpportunityExpressionRecord } from '../../utils/opportunityExpressions';
import { classifyLegacyRegime } from '../../utils/marketRegimeClassifier';
import { createBenchmarkKeepalive } from '../../utils/benchmarkKeepalive';
import { compareExitPolicies, type ReplayTrade } from '../../utils/entryExitReplay';
import { evaluateCounterfactualExitBenchmarks, type BenchmarkTick } from '../../utils/counterfactualExitBenchmarks';
import { getOpportunityReplays, getCounterfactualExits, type OpportunityReplayObservation, type CounterfactualExitObservation } from '../../utils/opportunityReplay';
import { matchCounterfactualRiskBasis, type TradeRiskBasis } from '../../utils/counterfactualRiskBasis';
import { EdgeResearchSection } from './EdgeResearchSection';
import { etDateKey } from '../../utils/etClock';

interface EvidenceResearchLabProps {
  quotes: Record<string, any>;
  positions: Array<{ orderId?: string; symbol?: string; status?: string }>;
  tradingMode: 'LIVE' | 'SHADOW';
  addToast?: (type: 'SUCCESS' | 'ERROR' | 'INFO' | 'WARNING', title: string, message: string) => void;
}

interface OutcomeLike {
  id?: string;
  symbol?: string;
  strategyVersion?: string;
  marketRegime?: string;
  result?: 'WIN' | 'LOSS' | 'BREAKEVEN';
  netPnlUSD?: number;
  costsUSD?: number;
  timestampMs?: number;
  entryPrice?: number;
  exitPrice?: number;
  quantity?: number;
  tradingMode?: 'SHADOW' | 'LIVE';
  origin?: 'MANUAL' | 'AUTO';
  isExecutionVerified?: boolean | number;
  exitReason?: string;
  peakProfitPct?: number | null;
  realizedPnLPct?: number | null;
  strategyMandate?: string | null;
}

interface BenchmarkSnapshot {
  sessionDate: string;
  verified: number;
  winRatePct: number;
  netPnl: number;
  capturedAtMs: number;
}

interface EvidenceWindowSummary {
  available: boolean; storedRows: number | null; scannedRows: number;
  canonicalTrustedInWindow: number; excludedInWindow: number;
  executionVerifiedOutsideWindow: number | null;
  trustedStrategyCount: number; trustedSessionCount: number;
}

const statusColor = (s: string) =>
  s === 'PASS' ? 'text-emerald-400' : s === 'FAIL' ? 'text-rose-400' : s === 'WARN' ? 'text-amber-400' : 'text-slate-400';

function download(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export const EvidenceResearchLab: React.FC<EvidenceResearchLabProps> = ({
  quotes,
  positions,
  tradingMode,
  addToast
}) => {
  const [outcomes, setOutcomes] = useState<OutcomeLike[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const [serverPaths, setServerPaths] = useState<{
    replays: OpportunityReplayObservation[]; counterfactualExits: CounterfactualExitObservation[];
    riskBases: TradeRiskBasis[]; status: string; evidenceWindow?: EvidenceWindowSummary;
  }>({ replays: [], counterfactualExits: [], riskBases: [], status: 'Loading path evidence' });

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const res = await fetch('/api/trade-evidence/outcomes?scope=canonical&limit=200', {
          headers: { ...getTerminalAuthHeaders() },
          signal: controller.signal
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (cancelled) return;
        setOutcomes(Array.isArray(data?.outcomes) ? data.outcomes : []);
        try {
          const response = await fetch('/api/evidence/exit-research-inputs', {
            headers: getTerminalAuthHeaders(), signal: controller.signal
          });
          if (!response.ok) throw new Error('Path evidence unavailable');
          const paths = await response.json();
          if (!cancelled) setServerPaths({
            replays: Array.isArray(paths.replays) ? paths.replays.slice(0, 20) : [],
            counterfactualExits: Array.isArray(paths.counterfactualExits) ? paths.counterfactualExits.slice(0, 20) : [],
            riskBases: Array.isArray(paths.riskBases) ? paths.riskBases.slice(0, 20) : [],
            status: paths.status || 'Path evidence unavailable', evidenceWindow: paths.evidenceWindow
          });
        } catch {
          if (!cancelled) setServerPaths({ replays: [], counterfactualExits: [], riskBases: [], status: 'Path evidence unavailable' });
        }
      } catch (err: any) {
        if (cancelled || err?.name === 'AbortError') return;
        setError(err?.message || 'Failed to load outcomes');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [nonce]);

  const quoteSource = useMemo(() => {
    for (const q of Object.values(quotes || {})) {
      const src = (q as any)?.source;
      if (typeof src === 'string' && src) return src;
    }
    return '';
  }, [quotes]);

  const diagnostics: LiveDiagnosticsReport = useMemo(() => {
    const journal = (() => {
      try {
        return mergeJournalWithServerOutcomes(
          getQuantTradeJournal(),
          (outcomes as any[]).map(mapServerOutcomeToJournalRecord)
        );
      } catch {
        return [];
      }
    })();
    return buildLiveDiagnostics({
      journal,
      outcomes: outcomes as any,
      orders: [],
      openPositions: positions,
      server: null,
      firestore: { status: 'UNKNOWN', pendingWrites: 0, lastSyncMs: 0, lastError: null },
      alpaca: {
        connected: Object.keys(quotes || {}).length > 0,
        quoteSource,
        quoteCount: Object.keys(quotes || {}).length
      },
      risk: { killSwitchActive: null, riskStateAvailable: false },
      reconciliation: { tradingAllowed: null, reportPresent: false }
    });
  }, [outcomes, positions, quotes, quoteSource]);

  const sessionExport: SessionExportReport = useMemo(() => {
    const dateKey = etDateKey();
    const sessionRows = outcomes.filter((o) => {
      const ts = Number(o.timestampMs);
      return Number.isFinite(ts) && ts > 0 && etDateKey(ts) === dateKey;
    });
    return buildSessionExport({
      dateKey,
      rows: sessionRows.map((o) => ({ kind: 'VERIFIED_OUTCOME' as const, ...o })),
      verifiedOutcomes: sessionRows
        .filter((o) => !!o.isExecutionVerified)
        .map((o) => ({
          id: String(o.id || ''),
          symbol: String(o.symbol || ''),
          strategyVersion: String(o.strategyVersion || 'UNKNOWN'),
          marketRegime: String(o.marketRegime || 'UNKNOWN'),
          result: (o.result || 'BREAKEVEN') as 'WIN' | 'LOSS' | 'BREAKEVEN',
          netPnlUSD: Number(o.netPnlUSD) || 0,
          costsUSD: Number(o.costsUSD) || 0,
          timestampMs: Number(o.timestampMs) || 0,
          tradingMode: o.tradingMode,
          origin: o.origin,
          isExecutionVerified: o.isExecutionVerified
        }))
    });
  }, [outcomes]);

  const exitResearch = useMemo(() => {
    return outcomes.slice(0, 12).map((o) => {
      const policy: ExitRoutinePolicy = selectExitRoutinePolicy({
        marketRegime: o.marketRegime ?? null,
        volatilityRegime: o.marketRegime === 'HIGH_VOLATILITY' ? 'HIGH' : null,
        strategyMandate: o.strategyMandate ?? null,
        currentR: null,
        peakR: null,
        liquidityQuality: 'UNKNOWN'
      });
      const giveback: ProfitGivebackLearning = classifyProfitGiveback({
        exitReason: String(o.exitReason || ''),
        peakProfitPct: o.peakProfitPct ?? null,
        peakProfitR: null,
        exitPnlPct: o.realizedPnLPct ?? null,
        exitPnlR: null
      });
      const regime6Way = classifyLegacyRegime(o.marketRegime ?? undefined).regime6Way;
      return { outcome: o, policy, giveback, regime6Way };
    });
  }, [outcomes]);

  const opportunityHistory: OpportunityExpressionRecord[] = useMemo(() => {
    try {
      return getAllOpportunityExpressions();
    } catch {
      return [];
    }
  }, [nonce]);

  // Same-entry exit-policy replay over REAL observed tick paths (research-only).
  const exitReplay = useMemo(() => {
    try {
      return [...serverPaths.replays, ...getOpportunityReplays()]
        .filter((r) => r.observedTicks && r.observedTicks.length >= 2 && Number.isFinite(r.entryPrice) && Number.isFinite(r.stopLoss))
        .slice(0, 10)
        .map((r) => {
          const trade: ReplayTrade = {
            tradeId: r.id,
            direction: r.direction,
            entryPrice: r.entryPrice,
            initialRisk: Math.abs(r.entryPrice - r.stopLoss),
            samples: r.observedTicks.map((t) => ({ timestampMs: t.timestampMs, price: t.price }))
          };
          return { replay: r, comparison: compareExitPolicies(trade) };
        })
        .filter((x) => x.comparison.bestPolicy);
    } catch {
      return [];
    }
  }, [nonce, serverPaths]);

  // Post-exit counterfactual benchmarks over REAL post-exit tick paths.
  const counterfactualBenchmarks = useMemo(() => {
    try {
      const replays = getOpportunityReplays();
      return [...serverPaths.counterfactualExits, ...getCounterfactualExits()]
        .filter((c) => c.postExitPrices && c.postExitPrices.length >= 1)
        .slice(0, 10)
        .map((c) => {
          const stopSource = matchCounterfactualRiskBasis(c, [...serverPaths.riskBases, ...replays.map((r) => ({
            tradeId: r.id, symbol: r.symbol, direction: r.direction,
            entryPrice: r.entryPrice, initialStopLossPrice: r.stopLoss
          }))]);
          const ticks: BenchmarkTick[] = c.postExitPrices.map((p) => ({ timestampMs: p.timestampMs, price: p.price }));
          const benchmarks = evaluateCounterfactualExitBenchmarks(
            {
              entryPrice: c.actualEntryPrice,
              direction: (c.direction || 'BUY') as 'BUY' | 'SELL',
              initialStopLossPrice: stopSource?.initialStopLossPrice
            },
            ticks
          );
          return { counterfactual: c, benchmarks, hasRiskBasis: !!stopSource };
        });
    } catch {
      return [];
    }
  }, [nonce, serverPaths]);

  // Bounded keepalive so research benchmarks survive a browser reload (cap 30).
  const benchmarkQueue = useMemo(
    () => createBenchmarkKeepalive<BenchmarkSnapshot>('session_export', { maxQueue: 30 }),
    []
  );
  const [benchmarkCount, setBenchmarkCount] = useState(0);
  useEffect(() => {
    if (sessionExport.summary.rowCount <= 0) return;
    benchmarkQueue.enqueue({
      sessionDate: sessionExport.summary.sessionDate,
      verified: sessionExport.summary.verifiedOutcomeCount,
      winRatePct: sessionExport.summary.winRatePct,
      netPnl: sessionExport.summary.totalNetPnlUSD,
      capturedAtMs: Date.now()
    });
    setBenchmarkCount(benchmarkQueue.size());
  }, [sessionExport, benchmarkQueue]);

  const handleExport = useCallback(
    (kind: 'csv' | 'json') => {
      const content = kind === 'csv' ? sessionExport.csv : sessionExport.json;
      download(`marinedrive_session_${sessionExport.summary.sessionDate}.${kind}`, content, kind === 'csv' ? 'text/csv' : 'application/json');
      addToast?.('SUCCESS', 'Session export ready', `Downloaded ${kind.toUpperCase()} for ${sessionExport.summary.sessionDate}.`);
    },
    [sessionExport, addToast]
  );

  const card = 'bg-[#111827] border border-[#1F2937] rounded-sm p-4 space-y-3';
  const sectionTitle = 'text-[11px] font-black uppercase tracking-widest text-slate-300 flex items-center gap-2';

  return (
    <div className="space-y-5 font-mono text-xs text-slate-200">
      <HistoricalResearchPanel />
      <RegimeInstrumentPanel />
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <FileText className="w-4 h-4 text-cyan-400" />
          <h2 className="text-sm font-black uppercase tracking-widest text-white">Evidence &amp; Exit Research Lab</h2>
          <span className="text-[9px] px-2 py-0.5 rounded bg-cyan-500/20 text-cyan-300 border border-cyan-500/30">
            RESEARCH ONLY · mayAlterTrading:false
          </span>
        </div>
        <button
          onClick={() => setNonce((n) => n + 1)}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-300"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      <div className="text-[11px] text-slate-400 space-y-1">
        <div>Exit path evidence: {serverPaths.status}</div>
        {serverPaths.evidenceWindow?.available && <>
          <div>Stored: {serverPaths.evidenceWindow.storedRows} · Scanned: {serverPaths.evidenceWindow.scannedRows} · Trusted in sample: {serverPaths.evidenceWindow.canonicalTrustedInWindow} · Excluded: {serverPaths.evidenceWindow.excludedInWindow}</div>
          <div>Trusted coverage: {serverPaths.evidenceWindow.trustedStrategyCount} strategies · {serverPaths.evidenceWindow.trustedSessionCount} US sessions</div>
          <div>Execution-verified records outside sample: {serverPaths.evidenceWindow.executionVerifiedOutsideWindow}. Their canonical learning eligibility has not been scanned.</div>
        </>}
      </div>

      {error && (
        <div className="bg-rose-950/40 border border-rose-500/40 text-rose-200 rounded p-3">
          Outcome evidence unavailable: {error}. Nothing is fabricated.
        </div>
      )}

      {/* Live Session Diagnostics */}
      <div className={card}>
        <div className={sectionTitle}>
          <Activity className="w-4 h-4 text-emerald-400" />
          <span>Live Session Diagnostics</span>
          <span className={`ml-auto font-black ${statusColor(diagnostics.result === 'READY' ? 'PASS' : diagnostics.result === 'NOT_READY' ? 'FAIL' : 'WARN')}`}>
            {diagnostics.result}
          </span>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {diagnostics.sections.map((section) => (
            <div key={section.id} className="bg-[#0A0B0E] border border-[#1F2937] rounded p-3 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-300">{section.title}</span>
                <span className={`font-black ${statusColor(section.status)}`}>{section.status}</span>
              </div>
              {section.checks.slice(0, 4).map((c) => (
                <div key={c.id} className="text-[10px] text-slate-400">
                  <span className={`font-bold ${statusColor(c.status)}`}>{c.status}</span> · {c.label}: {c.detail}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>

      {/* Session Export */}
      <div className={card}>
        <div className={sectionTitle}>
          <Download className="w-4 h-4 text-sky-400" />
          <span>Session Export</span>
          <span className="ml-auto text-[10px] text-slate-400">{sessionExport.summary.sessionDate}</span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px]">
          <Stat label="Rows" value={sessionExport.summary.rowCount} />
          <Stat label="Verified" value={sessionExport.summary.verifiedOutcomeCount} />
          <Stat label="Win Rate" value={`${sessionExport.summary.winRatePct}%`} />
          <Stat label="Net PnL" value={`$${sessionExport.summary.totalNetPnlUSD.toFixed(2)}`} />
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => handleExport('csv')} className="px-3 py-1.5 rounded border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-200">
            Download CSV
          </button>
          <button onClick={() => handleExport('json')} className="px-3 py-1.5 rounded border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-200">
            Download JSON
          </button>
          <span className="ml-auto text-[10px] text-slate-500">{benchmarkCount} benchmark snapshot(s) retained</span>
        </div>
      </div>

      {/* Exit Routine Research */}
      <div className={card}>
        <div className={sectionTitle}>
          <GitBranch className="w-4 h-4 text-amber-400" />
          <span>Exit Routine &amp; Profit-Giveback Research</span>
        </div>
        {exitResearch.length === 0 ? (
          <div className="text-slate-500 text-[11px]">No recorded outcomes to analyse.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[10px]">
              <thead className="text-slate-400 uppercase">
                <tr>
                  <th className="text-left py-1">Symbol</th>
                  <th className="text-left py-1">Regime</th>
                  <th className="text-left py-1">6-Way</th>
                  <th className="text-left py-1">Routine</th>
                  <th className="text-left py-1">Giveback</th>
                  <th className="text-left py-1">Lesson</th>
                </tr>
              </thead>
              <tbody>
                {exitResearch.map(({ outcome, policy, giveback, regime6Way }) => (
                  <tr key={String(outcome.id)} className="border-t border-[#1F2937]">
                    <td className="py-1 font-bold text-white">{outcome.symbol}</td>
                    <td className="py-1 text-slate-400">{outcome.marketRegime}</td>
                    <td className="py-1 text-teal-300">{regime6Way}</td>
                    <td className="py-1 text-amber-300">{policy.routineName}</td>
                    <td className="py-1 text-slate-300">{giveback.exitQuality}</td>
                    <td className="py-1 text-slate-500 max-w-[280px]">{giveback.lesson}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Same-entry exit-policy replay */}
      <div className={card}>
        <div className={sectionTitle}>
          <GitBranch className="w-4 h-4 text-rose-400" />
          <span>Same-Entry Exit-Policy Replay</span>
          <span className="ml-auto text-[10px] text-slate-400">{exitReplay.length} real tick path(s)</span>
        </div>
        {exitReplay.length === 0 ? (
          <div className="text-slate-500 text-[11px]">No completed opportunity replays with a real tick path yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[10px]">
              <thead className="text-slate-400 uppercase">
                <tr>
                  <th className="text-left py-1">Symbol</th>
                  <th className="text-left py-1">Best Policy</th>
                  <th className="text-left py-1">Best Net PnL</th>
                  <th className="text-left py-1">Ticks</th>
                </tr>
              </thead>
              <tbody>
                {exitReplay.map(({ replay, comparison }) => {
                  const best = comparison.bestPolicy!;
                  const bestResult = comparison.results[best];
                  return (
                    <tr key={replay.id} className="border-t border-[#1F2937]">
                      <td className="py-1 font-bold text-white">{replay.symbol}</td>
                      <td className="py-1 text-rose-300">{best}</td>
                      <td className="py-1 text-slate-200">{bestResult.netPnL != null ? `$${bestResult.netPnL.toFixed(2)}` : '—'}</td>
                      <td className="py-1 text-slate-400">{replay.observedTicks.length}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Post-exit counterfactual benchmarks */}
      <div className={card}>
        <div className={sectionTitle}>
          <GitBranch className="w-4 h-4 text-indigo-400" />
          <span>Post-Exit Counterfactual Benchmarks</span>
          <span className="ml-auto text-[10px] text-slate-400">{counterfactualBenchmarks.length} observed</span>
        </div>
        {counterfactualBenchmarks.length === 0 ? (
          <div className="text-slate-500 text-[11px]">No completed counterfactual exits with post-exit ticks yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[10px]">
              <thead className="text-slate-400 uppercase">
                <tr>
                  <th className="text-left py-1">Symbol</th>
                  <th className="text-left py-1">FIXED_1R</th>
                  <th className="text-left py-1">FIXED_2R</th>
                  <th className="text-left py-1">TRAIL_ATR</th>
                  <th className="text-left py-1">Risk Basis</th>
                </tr>
              </thead>
              <tbody>
                {counterfactualBenchmarks.map(({ counterfactual, benchmarks, hasRiskBasis }) => (
                  <tr key={counterfactual.id} className="border-t border-[#1F2937]">
                    <td className="py-1 font-bold text-white">{counterfactual.symbol}</td>
                    <td className="py-1 text-slate-300">{benchmarks.fixed1R.reached ? `${benchmarks.fixed1R.simulatedR?.toFixed(2)}R` : 'not reached'}</td>
                    <td className="py-1 text-slate-300">{benchmarks.fixed2R.reached ? `${benchmarks.fixed2R.simulatedR?.toFixed(2)}R` : 'not reached'}</td>
                    <td className="py-1 text-slate-300">{benchmarks.trailingAtr.reached ? `${benchmarks.trailingAtr.simulatedR?.toFixed(2)}R` : 'not reached'}</td>
                    <td className="py-1 text-slate-500">{hasRiskBasis ? 'verified' : 'missing stop (safe-fail)'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Edge / regime / walk-forward research */}
      <EdgeResearchSection quotes={quotes} />

      {/* Learning Provenance */}
      <div className={card}>
        <div className={sectionTitle}>
          <BookOpen className="w-4 h-4 text-violet-400" />
          <span>Learning Provenance Registry</span>
          <span className="ml-auto text-[10px] text-slate-400">{LEARNING_PROVENANCE_VERSION}</span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 text-[10px]">
          {Object.entries(LEARNING_MODULE_VERSIONS).map(([k, v]) => (
            <div key={k} className="bg-[#0A0B0E] border border-[#1F2937] rounded px-2 py-1 flex justify-between gap-2">
              <span className="text-slate-400">{k}</span>
              <span className="text-slate-200 font-bold truncate">{v}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Opportunity Expressions */}
      <div className={card}>
        <div className={sectionTitle}>
          <GitBranch className="w-4 h-4 text-teal-400" />
          <span>Opportunity Expression History</span>
          <span className="ml-auto text-[10px] text-slate-400">{opportunityHistory.length} record(s)</span>
        </div>
        {opportunityHistory.length === 0 ? (
          <div className="text-slate-500 text-[11px]">No opportunity expressions recorded yet (append-only observer).</div>
        ) : (
          <div className="space-y-1 max-h-56 overflow-y-auto">
            {opportunityHistory.slice(0, 30).map((rec) => (
              <div key={rec.expressionId} className="bg-[#0A0B0E] border border-[#1F2937] rounded px-2 py-1 text-[10px] flex justify-between gap-2">
                <span className="text-slate-300">{rec.symbol} · {rec.instrument}</span>
                <span className={rec.chosen ? 'text-emerald-400' : 'text-slate-500'}>{rec.chosen ? 'CHOSEN' : 'counterfactual'}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

const Stat: React.FC<{ label: string; value: React.ReactNode }> = ({ label, value }) => (
  <div className="bg-[#0A0B0E] border border-[#1F2937] rounded p-2 text-center">
    <div className="text-slate-500 uppercase">{label}</div>
    <div className="text-white font-bold">{value}</div>
  </div>
);
