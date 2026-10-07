// src/components/research/HistoricalResearchPanel.tsx
// Read-only DASHBOARD for the offline historical research report (after-cost
// strategy walk-forward + exit-policy study). RESEARCH ONLY — these numbers come
// from bar simulation, never live fills, and are a prioritisation filter, never
// proof and never a calibration/ranking input.

import React, { useCallback, useEffect, useState } from 'react';
import { getTerminalAuthHeaders } from '../../utils/authSession';

interface WalkForwardRow {
  strategyVersion: string;
  trainN: number;
  testN: number;
  trainExpectancyR: number;
  testExpectancyR: number;
  verdict: string;
}
interface RollingRow extends WalkForwardRow {
  evaluableWindows: number;
  positiveWindows: number;
}

interface HistReport {
  version: string;
  researchOnly: boolean;
  generatedAtMs: number;
  days: number;
  symbols: string[];
  exitPolicies: Array<{ policy: string; n: number; avgR: number; winRatePct: number; totalR: number }>;
  strategies: Array<{ strategyVersion: string; n: number; expectancyR: number; winRatePct: number; totalR: number }>;
  walkForward?: WalkForwardRow[];
  rollingWalkForward?: RollingRow[];
}

const VERDICT_TONE: Record<string, string> = {
  SURVIVOR: 'text-emerald-400',
  OVERFIT: 'text-amber-400',
  NO_EDGE: 'text-slate-500',
  INSUFFICIENT: 'text-slate-500'
};

function MiniBar({ value, max }: { value: number; max: number }) {
  const pct = max > 0 ? Math.min(100, Math.round((Math.abs(value) / max) * 100)) : 0;
  return (
    <span className="inline-flex items-center gap-1">
      <span className="inline-block h-1.5 rounded bg-slate-800 align-middle" style={{ width: 48 }}>
        <span
          className="block h-1.5 rounded"
          style={{ width: `${pct}%`, backgroundColor: value >= 0 ? '#34d399' : '#fb7185' }}
        />
      </span>
    </span>
  );
}

export const HistoricalResearchPanel: React.FC = () => {
  const [report, setReport] = useState<HistReport | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      const res = await fetch('/api/research/historical', { headers: { ...getTerminalAuthHeaders() }, signal });
      const body = await res.json().catch(() => null);
      setReport(body?.report ?? null);
      setMessage(body?.message ?? null);
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      setMessage(err?.message || 'Failed to load historical research');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const wf = report?.walkForward ?? [];
  const counts = {
    SURVIVOR: wf.filter((s) => s.verdict === 'SURVIVOR').length,
    OVERFIT: wf.filter((s) => s.verdict === 'OVERFIT').length,
    NO_EDGE: wf.filter((s) => s.verdict === 'NO_EDGE').length,
    INSUFFICIENT: wf.filter((s) => s.verdict === 'INSUFFICIENT').length
  };
  const survivors = wf.filter((s) => s.verdict === 'SURVIVOR').slice(0, 12);
  const overfit = wf.filter((s) => s.verdict === 'OVERFIT').slice(0, 8);
  const rollSurvivors = (report?.rollingWalkForward ?? []).filter((s) => s.verdict === 'SURVIVOR').slice(0, 12);
  const exitPolicies = [...(report?.exitPolicies ?? [])].sort((a, b) => b.avgR - a.avgR);
  const rankedStrategies = (report?.strategies ?? []).filter((s) => s.n >= 20).slice(0, 10);
  const maxAbs = Math.max(0.5, ...wf.map((s) => Math.max(Math.abs(s.trainExpectancyR), Math.abs(s.testExpectancyR))));

  return (
    <section className="rounded-lg border border-cyan-900/50 bg-cyan-950/10 p-3 space-y-3 text-[11px]">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="text-[11px] uppercase tracking-wider font-black text-cyan-300">Strategy Walk-Forward Dashboard</div>
          <div className="text-[9.5px] text-slate-500">
            real Alpaca 5m bars · after US costs · train vs unseen out-of-sample · research filter only · never feeds calibration or execution
          </div>
        </div>
        <button
          type="button"
          onClick={() => load()}
          disabled={loading}
          className="shrink-0 rounded border border-cyan-800 px-2 py-1 text-[10px] font-bold text-cyan-300 disabled:opacity-50"
        >
          {loading ? 'Loading…' : '↻ Refresh'}
        </button>
      </div>

      {!report && !loading && (
        <div className="text-slate-400">
          {message || 'No report yet.'} Run{' '}
          <code className="text-cyan-300">npm run historical-research</code> (env: <code className="text-cyan-300">HIST_SYMBOLS</code>,{' '}
          <code className="text-cyan-300">HIST_DAYS</code>).
        </div>
      )}

      {report && (
        <>
          <div className="text-slate-400">
            {report.days}d · {report.symbols?.length ?? 0} symbols · {wf.length} strategies · generated{' '}
            {new Date(report.generatedAtMs).toISOString().slice(0, 16)}Z
          </div>

          {/* Summary tiles */}
          <div className="grid grid-cols-4 gap-2">
            {(['SURVIVOR', 'OVERFIT', 'NO_EDGE', 'INSUFFICIENT'] as const).map((k) => (
              <div key={k} className="rounded border border-slate-800 bg-slate-950/40 px-2 py-1.5">
                <div className={`text-lg font-black tabular-nums ${VERDICT_TONE[k]}`}>{counts[k]}</div>
                <div className="text-[9px] uppercase tracking-wide text-slate-500">{k.replace('_', ' ')}</div>
              </div>
            ))}
          </div>

          {/* Survivors */}
          <div>
            <div className="text-[10px] uppercase text-slate-400 font-bold mb-1">
              ✅ Out-of-sample survivors (positive in-sample AND unseen test)
            </div>
            {survivors.length === 0 ? (
              <div className="text-slate-500">None on this sample — no strategy held up out-of-sample.</div>
            ) : (
              <div className="space-y-1">
                {survivors.map((s) => (
                  <div key={s.strategyVersion} className="flex items-center gap-2 rounded border border-emerald-900/40 bg-emerald-950/10 px-2 py-1">
                    <span className="w-56 truncate text-slate-100">{s.strategyVersion}</span>
                    <span className="w-20 tabular-nums text-slate-400">tr {s.trainExpectancyR}R</span>
                    <MiniBar value={s.trainExpectancyR} max={maxAbs} />
                    <span className="w-20 tabular-nums text-emerald-300">te {s.testExpectancyR}R</span>
                    <MiniBar value={s.testExpectancyR} max={maxAbs} />
                    <span className="ml-auto tabular-nums text-slate-500">n {s.trainN}/{s.testN}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Overfit */}
          {overfit.length > 0 && (
            <div>
              <div className="text-[10px] uppercase text-slate-400 font-bold mb-1">
                ⚠️ Overfit (positive in-sample, failed out-of-sample)
              </div>
              <table className="w-full">
                <thead><tr className="text-slate-500 uppercase text-left">{['Strategy', 'Train E(R)', 'Test E(R)', 'n tr/te'].map((h) => <th key={h} className="px-2 py-0.5">{h}</th>)}</tr></thead>
                <tbody>
                  {overfit.map((s) => (
                    <tr key={s.strategyVersion} className="border-t border-slate-800">
                      <td className="px-2 py-0.5 text-slate-200">{s.strategyVersion}</td>
                      <td className="px-2 py-0.5 tabular-nums text-slate-400">{s.trainExpectancyR}</td>
                      <td className="px-2 py-0.5 tabular-nums text-rose-400">{s.testExpectancyR}</td>
                      <td className="px-2 py-0.5 tabular-nums text-slate-500">{s.trainN}/{s.testN}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Multi-window */}
          <div>
            <div className="text-[10px] uppercase text-slate-400 font-bold mb-1">
              🔁 Multi-window survival (positive every unseen window)
            </div>
            {rollSurvivors.length === 0 ? (
              <div className="text-slate-500">None — no strategy is robust across every window on this sample.</div>
            ) : (
              <table className="w-full">
                <thead><tr className="text-slate-500 uppercase text-left">{['Strategy', 'Train E(R)', 'Test E(R)', 'Windows', 'n tr/te'].map((h) => <th key={h} className="px-2 py-0.5">{h}</th>)}</tr></thead>
                <tbody>
                  {rollSurvivors.map((s) => (
                    <tr key={s.strategyVersion} className="border-t border-slate-800">
                      <td className="px-2 py-0.5 text-slate-200">{s.strategyVersion}</td>
                      <td className="px-2 py-0.5 tabular-nums text-slate-400">{s.trainExpectancyR}</td>
                      <td className="px-2 py-0.5 tabular-nums text-emerald-400">{s.testExpectancyR}</td>
                      <td className="px-2 py-0.5 tabular-nums text-slate-300">{s.positiveWindows}/{s.evaluableWindows}</td>
                      <td className="px-2 py-0.5 tabular-nums text-slate-500">{s.trainN}/{s.testN}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {/* Exit policies + in-sample ranking */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div>
              <div className="text-[10px] uppercase text-slate-400 font-bold mb-1">Exit policies (historical avg R, after costs)</div>
              <table className="w-full">
                <thead><tr className="text-slate-500 uppercase text-left">{['Policy', 'N', 'AvgR', 'Win%'].map((h) => <th key={h} className="px-2 py-0.5">{h}</th>)}</tr></thead>
                <tbody>
                  {exitPolicies.map((p) => (
                    <tr key={p.policy} className="border-t border-slate-800">
                      <td className="px-2 py-0.5 text-slate-200">{p.policy}</td>
                      <td className="px-2 py-0.5 tabular-nums text-slate-400">{p.n}</td>
                      <td className={`px-2 py-0.5 tabular-nums ${p.avgR >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>{p.avgR}</td>
                      <td className="px-2 py-0.5 tabular-nums text-slate-300">{p.winRatePct}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div>
              <div className="text-[10px] uppercase text-slate-400 font-bold mb-1">In-sample screen (n≥20, after costs)</div>
              <table className="w-full">
                <thead><tr className="text-slate-500 uppercase text-left">{['Strategy', 'N', 'E(R)', 'Win%'].map((h) => <th key={h} className="px-2 py-0.5">{h}</th>)}</tr></thead>
                <tbody>
                  {rankedStrategies.map((s) => (
                    <tr key={s.strategyVersion} className="border-t border-slate-800">
                      <td className="px-2 py-0.5 text-slate-200">{s.strategyVersion}</td>
                      <td className="px-2 py-0.5 tabular-nums text-slate-400">{s.n}</td>
                      <td className={`px-2 py-0.5 tabular-nums ${s.expectancyR >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>{s.expectancyR}</td>
                      <td className="px-2 py-0.5 tabular-nums text-slate-300">{s.winRatePct}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </section>
  );
};
