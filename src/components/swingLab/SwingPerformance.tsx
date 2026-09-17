// src/components/swingLab/SwingPerformance.tsx
// SWING LAB — PERFORMANCE: aggregate prospective performance. Research only.
// Small samples are labelled; no predictive-accuracy claim is made.

import React from 'react';
import { SWING_MIN_SAMPLE_FOR_RATE } from '../../swingLab/metrics.js';
import type { SwingBucketMetrics, SwingHorizonMetrics, SwingMetrics } from '../../swingLab/metrics.js';

const pct = (v: number | null): string => (v === null ? '—' : `${v.toFixed(1)}%`);
const num = (v: number | null): string => (v === null ? '—' : v.toFixed(2));

const Stat: React.FC<{ label: string; value: string; hint?: string }> = ({ label, value, hint }) => (
  <div className="rounded-lg border border-slate-700 bg-slate-950/60 p-2">
    <div className="text-[9px] font-black uppercase text-slate-500">{label}</div>
    <div className="text-sm font-black text-slate-100">{value}</div>
    {hint && <div className="text-[9px] text-slate-500">{hint}</div>}
  </div>
);

const HorizonBlock: React.FC<{ title: string; m: SwingHorizonMetrics }> = ({ title, m }) => (
  <div className="rounded-xl border border-slate-700 bg-slate-950/50 p-3">
    <div className="mb-2 text-[11px] font-black text-cyan-300">{title} <span className="text-slate-500">· n={m.n}{m.insufficientSample ? ` · INSUFFICIENT SAMPLE (<${SWING_MIN_SAMPLE_FOR_RATE})` : ''}</span></div>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      <Stat label="Positive rate" value={pct(m.positiveRatePct)} />
      <Stat label="Negative rate" value={pct(m.negativeRatePct)} />
      <Stat label="Target before downside" value={pct(m.targetBeforeDownsideRatePct)} />
      <Stat label="Avg return" value={`${num(m.avgReturnPct)}%`} />
      <Stat label="Median return" value={`${num(m.medianReturnPct)}%`} />
      <Stat label="Avg MFE" value={`${num(m.avgMfePct)}%`} />
      <Stat label="Avg MAE" value={`${num(m.avgMaePct)}%`} />
    </div>
  </div>
);

const BucketTable: React.FC<{ title: string; rows: SwingBucketMetrics[] }> = ({ title, rows }) => (
  <div className="rounded-xl border border-slate-700 bg-slate-950/50 p-3">
    <div className="mb-2 text-[11px] font-black text-cyan-300">{title}</div>
    {rows.length === 0
      ? <div className="text-[10px] text-slate-500">No completed samples yet.</div>
      : (
        <table className="w-full text-left text-[10px] text-slate-300">
          <thead><tr className="text-slate-500"><th>Group</th><th>n</th><th>Positive</th><th>Avg return</th><th>Sample</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td>{r.key}</td><td>{r.n}</td><td>{pct(r.positiveRatePct)}</td><td>{num(r.avgReturnPct)}%</td>
                <td>{r.insufficientSample ? <span className="text-amber-400">LOW</span> : <span className="text-emerald-400">OK</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
  </div>
);

export const SwingPerformance: React.FC<{ metrics: SwingMetrics }> = ({ metrics }) => (
  <div className="space-y-3">
    <div className="grid grid-cols-3 gap-2">
      <Stat label="Total predictions" value={String(metrics.totalPredictions)} />
      <Stat label="Completed" value={String(metrics.completedPredictions)} />
      <Stat label="Currently tracking" value={String(metrics.trackingPredictions)} />
    </div>
    <HorizonBlock title="5-day performance" m={metrics.horizons['5']} />
    <HorizonBlock title="10-day performance" m={metrics.horizons['10']} />
    <HorizonBlock title="20-day performance" m={metrics.horizons['20']} />
    <BucketTable title="By move stage at selection" rows={metrics.byMoveStage} />
    <BucketTable title="By confidence" rows={metrics.byConfidence} />
    <BucketTable title="By score / rank" rows={metrics.byScore} />
    <BucketTable title="By market regime" rows={metrics.byRegime} />
    <BucketTable title="By model version" rows={metrics.byModelVersion} />
    <div className="rounded-xl border border-slate-700 bg-slate-950/40 p-3 text-[10px] text-slate-500">
      Prospective measurement only. Rates are labelled INSUFFICIENT below {SWING_MIN_SAMPLE_FOR_RATE} completed samples; no predictive-accuracy claim is made from small samples.
    </div>
  </div>
);
