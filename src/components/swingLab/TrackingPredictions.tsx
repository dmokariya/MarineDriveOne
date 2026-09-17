// src/components/swingLab/TrackingPredictions.tsx
// SWING LAB — TRACKING: previous selections whose 5/10-day evaluation is still running.

import React from 'react';
import { SwingPredictionRow } from './PredictionDetail.js';
import type { SwingPredictionRecord } from '../../swingLab/types.js';

export const TrackingPredictions: React.FC<{
  records: SwingPredictionRecord[];
  sessionDate: string;
  onSelect: (id: string) => void;
}> = ({ records, sessionDate, onSelect }) => {
  const tracking = records;
  return (
    <div className="space-y-3">
      <div className="text-[11px] text-slate-400">Predictions still inside their 5/10-day window (as of {sessionDate}). Observations append automatically from real daily bars.</div>
      {tracking.length === 0
        ? <div className="rounded-xl border border-slate-700 bg-slate-950/50 p-3 text-[11px] text-slate-400">Nothing tracking yet.</div>
        : tracking.map((r) => <SwingPredictionRow key={r.id} record={r} onSelect={onSelect} />)}
    </div>
  );
};
