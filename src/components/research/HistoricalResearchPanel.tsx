// src/components/research/HistoricalResearchPanel.tsx
// Read-only view of the OFFLINE historical research report (exit-policy study +
// strategy screen). RESEARCH ONLY — these numbers are idealised (no live fills
// or costs) and are a prioritisation filter, never proof or calibration input.

import React, { useEffect, useState } from 'react';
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

export const HistoricalResearchPanel: React.FC = () => {
  const [report, setReport] = useState<HistReport | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    setLoading(true);
    (async () => {
      try {
        const res = await fetch('/api/research/historical', { headers: { ...getTerminalAuthHeaders() }, signal: controller.signal });
        const body = await res.json().catch(() => null);
        if (cancelled) return;
        setReport(body?.report ?? null);
        setMessage(body?.message ?? null);
      } catch (err: any) {
        if (cancelled || err?.name === 'AbortError') return;
        setMessage(err?.message || 'Failed to load historical research');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; controller.abort(); };
  }, []);

  const rankedStrategies = (report?.strategies ?? []).filter((s) => s.n >= 20).slice(0, 12);
  const exitPolicies = [...(report?.exitPolicies ?? [])].sort((a, b) => b.avgR - a.avgR);
  const wf = report?.walkForward ?? [];
  const wfSurvivors = wf.filter((s) => s.verdict === 'SURVIVOR').slice(0, 12);
  const wfOverfit = wf.filter((s) => s.verdict === 'OVERFIT').slice(0, 12);
  const rollSurvivors = (report?.rollingWalkForward ?? []).filter((s) => s.verdict === 'SURVIVOR').slice(0, 12);

  return (
    <section className="rounded border border-cyan-900/50 bg-cyan-950/10 p-3 space-y-2 text-[11px]">
      <div className="flex items-center justify-between">
        <div className="text-[10px] uppercase tracking-wider font-black text-cyan-300">Historical Research (read-only)</div>
        <div className="text-[9.5px] text-slate-500">after US costs · train/test walk-forward · research filter only · never feeds calibration</div>
      </div>

      {loading && <div className="text-slate-400">Loading…</div>}
      {!loading && !report && (
        <div className="text-slate-400">{message || 'No report yet.'} Run <code className="text-cyan-300">npm run historical-research</code>.</div>
      )}

      {report && (
        <>
          <div className="text-slate-400">
            {report.days}d · {report.symbols?.length ?? 0} symbols · generated {new Date(report.generatedAtMs).toISOString().slice(0, 16)}Z
          </div>

          <div>
            <div className="text-[10px] uppercase text-slate-400 font-bold mb-1">Exit policies (historical expectancy R)</div>
            <table className="w-full">
              <thead><tr className="text-slate-500 uppercase text-left">{['Policy', 'N', 'AvgR', 'Win%', 'TotalR'].map((h) => <th key={h} className="px-2 py-0.5">{h}</th>)}</tr></thead>
              <tbody>
                {exitPolicies.map((p) => (
                  <tr key={p.policy} className="border-t border-slate-800">
                    <td className="px-2 py-0.5 text-slate-200">{p.policy}</td>
                    <td className="px-2 py-0.5 tabular-nums text-slate-400">{p.n}</td>
                    <td className={`px-2 py-0.5 tabular-nums ${p.avgR >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>{p.avgR}</td>
                    <td className="px-2 py-0.5 tabular-nums text-slate-300">{p.winRatePct}</td>
                    <td className="px-2 py-0.5 tabular-nums text-slate-400">{p.totalR}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div>
            <div className="text-[10px] uppercase text-slate-400 font-bold mb-1">Strategy screen (n≥20, historical E(R))</div>
            {rankedStrategies.length === 0 ? (
              <div className="text-slate-500">No strategy reached n≥20 historically.</div>
            ) : (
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
            )}
          </div>

          {(wfSurvivors.length > 0 || wfOverfit.length > 0) && (
            <div>
              <div className="text-[10px] uppercase text-slate-400 font-bold mb-1">Walk-forward OOS (train vs unseen test split)</div>
              <table className="w-full">
                <thead><tr className="text-slate-500 uppercase text-left">{['Strategy', 'Train E(R)', 'Test E(R)', 'n tr/te', 'Verdict'].map((h) => <th key={h} className="px-2 py-0.5">{h}</th>)}</tr></thead>
                <tbody>
                  {[...wfSurvivors, ...wfOverfit].map((s) => (
                    <tr key={s.strategyVersion} className="border-t border-slate-800">
                      <td className="px-2 py-0.5 text-slate-200">{s.strategyVersion}</td>
                      <td className="px-2 py-0.5 tabular-nums text-slate-400">{s.trainExpectancyR}</td>
                      <td className={`px-2 py-0.5 tabular-nums ${s.testExpectancyR >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>{s.testExpectancyR}</td>
                      <td className="px-2 py-0.5 tabular-nums text-slate-500">{s.trainN}/{s.testN}</td>
                      <td className={`px-2 py-0.5 ${s.verdict === 'SURVIVOR' ? 'text-emerald-400' : 'text-amber-400'}`}>{s.verdict}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {rollSurvivors.length > 0 && (
            <div>
              <div className="text-[10px] uppercase text-slate-400 font-bold mb-1">Multi-window survival (positive every unseen window)</div>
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
            </div>
          )}
        </>
      )}
    </section>
  );
};
