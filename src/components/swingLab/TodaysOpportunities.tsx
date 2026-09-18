// src/components/swingLab/TodaysOpportunities.tsx
// SWING LAB — TODAY: the predictions frozen for the current session. Research only.

import React from 'react';
import { SwingPredictionRow } from './PredictionDetail.js';
import type { SwingPredictionRecord } from '../../swingLab/types.js';
import type { SwingScanDiagnostics } from '../../hooks/useSwingLab.js';

export const TodaysOpportunities: React.FC<{
  records: SwingPredictionRecord[];
  sessionDate: string;
  scanning: boolean;
  lastError: string | null;
  diagnostics?: SwingScanDiagnostics | null;
  onSelect: (id: string) => void;
}> = ({ records, sessionDate, scanning, lastError, diagnostics, onSelect }) => {
  const today = records;
  const watchlist = diagnostics?.watchlist ?? [];
  return (
    <div className="space-y-3">
      <div className="text-[11px] text-slate-400">
        Selections frozen for <span className="font-black text-cyan-300">{sessionDate}</span>. A selection is not a trade — it is a research prediction.
      </div>
      {scanning && <div className="rounded-xl border border-slate-700 bg-slate-950/50 p-3 text-[11px] text-slate-300">Scanning the universe…</div>}
      {!scanning && lastError && <div className="rounded-xl border border-amber-500/40 bg-amber-950/20 p-3 text-[11px] text-amber-300">{lastError}</div>}
      {!scanning && today.length === 0 && !lastError && (
        <div className="rounded-xl border border-slate-700 bg-slate-950/50 p-3 text-[11px] text-slate-400">
          No selections today — the system does not force a pick when quality is poor.
        </div>
      )}
      {!scanning && today.length === 0 && watchlist.length > 0 && (
        <div className="rounded-xl border border-slate-700 bg-slate-950/50 p-3">
          <div className="text-[10px] font-black uppercase tracking-wider text-slate-400">
            Research watchlist — below the publish threshold ({diagnostics?.minScore ?? '—'})
          </div>
          <div className="mt-1 text-[10px] text-slate-500">
            The strongest setups the scan ranked today. Not published predictions and never trades.
          </div>
          <div className="mt-2 space-y-1">
            {watchlist.map((w) => (
              <div key={w.symbol} className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="font-black text-slate-200">{w.symbol}</span>
                <span className={`rounded px-1 text-[10px] font-bold ${w.direction === 'LONG' ? 'bg-emerald-500/15 text-emerald-300' : 'bg-rose-500/15 text-rose-300'}`}>
                  {w.direction}
                </span>
                <span className="text-slate-400">score {w.score.toFixed(0)} · conf {w.confidence.toFixed(0)}</span>
                {w.reasons.length > 0 && <span className="text-slate-500">{w.reasons.join(' · ')}</span>}
              </div>
            ))}
          </div>
        </div>
      )}
      {today.map((r) => <SwingPredictionRow key={r.id} record={r} onSelect={onSelect} />)}
    </div>
  );
};
