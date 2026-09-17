// src/components/swingLab/PredictionDetail.tsx
// SWING LAB — read-only detail view. Research only. Never places trades.

import React from 'react';
import { computeThresholdLadder } from '../../swingLab/thresholds.js';
import type { SwingPredictionRecord } from '../../swingLab/types.js';

const fmt = (v: number | null | undefined, digits = 2): string =>
  v === null || v === undefined || !Number.isFinite(v) ? '—' : v.toFixed(digits);

export const SwingPredictionDetail: React.FC<{ record: SwingPredictionRecord; onClose: () => void }> = ({ record, onClose }) => {
  const p = record.prediction;
  const ladder = computeThresholdLadder(p, record.observations);
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-4" onClick={onClose}>
      <div className="mt-8 w-full max-w-3xl rounded-2xl border border-cyan-500/30 bg-slate-950 p-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-black text-cyan-200">{p.symbol} · {p.direction} · {p.modelVersion}</h3>
            <p className="text-[11px] text-slate-400">{p.name} · {p.sector} · session {p.sessionDate} · rank #{p.rank}</p>
          </div>
          <button type="button" onClick={onClose} className="rounded border border-slate-600 px-2 py-1 text-[10px] font-black text-slate-300">CLOSE</button>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-4">
          <Field label="Reference" value={fmt(p.referencePrice)} />
          <Field label="Score" value={fmt(p.swingScore, 1)} />
          <Field label="Confidence" value={fmt(p.confidence, 3)} />
          <Field label="Target" value={fmt(p.targetPrice)} />
          <Field label="Invalidation" value={fmt(p.invalidationPrice)} />
          <Field label="Expected move" value={`${fmt(p.expectedMovePct, 2)}%`} />
          <Field label="Move stage" value={p.moveStage ?? 'UNKNOWN'} />
          <Field label="Price source" value={p.referencePriceSource} />
          <Field label="Regime" value={p.marketContext.regime} />
          <Field label="Discovery" value={p.discovery?.sources.length ? p.discovery.sources.join(', ') : '—'} />
          <Field label="Discovery score" value={fmt(p.discovery?.discoveryScore ?? null, 1)} />
        </div>

        <Section title="Threshold ladder (+/−)">
          <div className="text-[10px] text-slate-400">
            UP: {ladder.up.map((h) => `${h.thresholdPct}%${h.reached ? `✓d${h.dayIndex}` : '·'}`).join('  ')}
          </div>
          <div className="text-[10px] text-slate-400">
            DOWN: {ladder.down.map((h) => `${h.thresholdPct}%${h.reached ? `✓d${h.dayIndex}` : '·'}`).join('  ')}
          </div>
          <div className="mt-1 text-[10px] text-slate-400">
            10d {fmt(ladder.return10dPct)}% · 20d {fmt(ladder.return20dPct)}% · R {fmt(ladder.rMultiple, 2)} · time-to-MFE d{fmt(ladder.timeToMfeDays, 0)} · time-to-MAE d{fmt(ladder.timeToMaeDays, 0)} · worst adverse {fmt(ladder.maxAdverseGapPct)}%
          </div>
        </Section>

        <Section title="Selection reasons">
          <ul className="list-disc pl-4 text-[11px] text-slate-300">{p.selectionReasons.map((r, i) => <li key={i}>{r}</li>)}</ul>
        </Section>

        <Section title="Frozen inputs (at selection)">
          <div className="grid grid-cols-2 gap-1 text-[10px] text-slate-400 sm:grid-cols-3">
            {Object.entries(p.inputs).map(([k, v]) => <div key={k}><span className="text-slate-500">{k}:</span> {String(v ?? '—')}</div>)}
          </div>
        </Section>

        <Section title={`Forward observations (${record.observations.length})`}>
          {record.observations.length === 0
            ? <p className="text-[11px] text-slate-500">No forward trading days observed yet.</p>
            : (
              <table className="w-full text-left text-[10px] text-slate-300">
                <thead><tr className="text-slate-500"><th>Day</th><th>Date</th><th>Close</th><th>Return</th><th>MFE</th><th>MAE</th><th>1st</th></tr></thead>
                <tbody>
                  {record.observations.map((o) => (
                    <tr key={o.tradingDate}>
                      <td>{o.dayIndex}</td><td>{o.tradingDate}</td><td>{fmt(o.close)}</td>
                      <td className={o.returnPct >= 0 ? 'text-emerald-300' : 'text-rose-300'}>{fmt(o.returnPct)}%</td>
                      <td>{fmt(o.mfePct)}%</td><td>{fmt(o.maePct)}%</td><td>{o.firstEvent}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
        </Section>

        <Section title="Outcomes">
          {record.outcomes.length === 0
            ? <p className="text-[11px] text-slate-500">No horizon completed yet.</p>
            : record.outcomes.map((o) => (
              <div key={o.horizon} className="mb-1 text-[11px] text-slate-300">
                <span className="font-black text-cyan-300">{o.horizon}-day</span>: {o.status} · return {fmt(o.returnPct)}% · MFE {fmt(o.mfePct)}% · MAE {fmt(o.maePct)}% · {o.result} · first {o.firstEvent}{o.timeToTargetDays ? ` (target day ${o.timeToTargetDays})` : ''}
              </div>
            ))}
        </Section>
      </div>
    </div>
  );
};

const Field: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="rounded border border-slate-700 bg-slate-900/50 p-2">
    <div className="text-[9px] font-black uppercase text-slate-500">{label}</div>
    <div className="text-slate-200">{value}</div>
  </div>
);

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <div className="mt-3">
    <div className="mb-1 text-[10px] font-black uppercase text-slate-500">{title}</div>
    {children}
  </div>
);

/** Compact row used by the TODAY / TRACKING / HISTORY lists. */
export const SwingPredictionRow: React.FC<{ record: SwingPredictionRecord; onSelect: (id: string) => void }> = ({ record, onSelect }) => {
  const p = record.prediction;
  const lastObs = record.observations[record.observations.length - 1];
  const fiveDay = record.outcomes.find((o) => o.horizon === 5);
  return (
    <button type="button" onClick={() => onSelect(record.id)} className="flex w-full items-center justify-between gap-2 rounded-xl border border-slate-700 bg-slate-950/60 p-3 text-left hover:border-cyan-500/40">
      <div className="min-w-0">
        <div className="flex items-center gap-2 text-xs font-black text-slate-100">
          <span className={`rounded px-1.5 py-0.5 text-[9px] ${p.direction === 'LONG' ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'}`}>{p.direction}</span>
          {p.symbol}
          <span className="text-[9px] font-bold text-slate-500">#{p.rank} · {p.sessionDate}</span>
          <span className="rounded bg-slate-800 px-1 py-0.5 text-[8px] font-bold text-slate-300">{p.moveStage ?? 'UNKNOWN'}</span>
        </div>
        <div className="mt-0.5 truncate text-[10px] text-slate-400">score {p.swingScore.toFixed(1)} · conf {p.confidence.toFixed(2)} · ref {p.referencePrice.toFixed(2)} · tgt {p.targetPrice?.toFixed(2) ?? '—'} · inv {p.invalidationPrice?.toFixed(2) ?? '—'}</div>
      </div>
      <div className="shrink-0 text-right text-[10px]">
        {lastObs && <div className={lastObs.returnPct >= 0 ? 'font-black text-emerald-300' : 'font-black text-rose-300'}>{lastObs.returnPct >= 0 ? '+' : ''}{lastObs.returnPct.toFixed(2)}% <span className="text-slate-500">d{lastObs.dayIndex}</span></div>}
        {fiveDay?.status === 'COMPLETED' && <div className="text-slate-400">5d {fiveDay.result}</div>}
      </div>
    </button>
  );
};
