// src/components/swingLab/TodaysOpportunities.tsx
// SWING LAB — TODAY: the predictions frozen for the current session. Research only.

import React from 'react';
import { SwingPredictionRow } from './PredictionDetail.js';
import type { SwingPredictionRecord } from '../../swingLab/types.js';

export const TodaysOpportunities: React.FC<{
  records: SwingPredictionRecord[];
  sessionDate: string;
  scanning: boolean;
  lastError: string | null;
  onSelect: (id: string) => void;
}> = ({ records, sessionDate, scanning, lastError, onSelect }) => {
  const today = records;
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
      {today.map((r) => <SwingPredictionRow key={r.id} record={r} onSelect={onSelect} />)}
    </div>
  );
};
