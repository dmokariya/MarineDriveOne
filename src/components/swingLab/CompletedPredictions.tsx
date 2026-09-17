// src/components/swingLab/CompletedPredictions.tsx
// SWING LAB — HISTORY: completed predictions and their actual outcomes.

import React from 'react';
import { SwingPredictionRow } from './PredictionDetail.js';
import type { SwingPredictionRecord } from '../../swingLab/types.js';

export const CompletedPredictions: React.FC<{
  records: SwingPredictionRecord[];
  onSelect: (id: string) => void;
}> = ({ records, onSelect }) => {
  const completed = records;
  return (
    <div className="space-y-3">
      <div className="text-[11px] text-slate-400">A prediction never disappears when a new trading day begins — completed predictions remain here permanently.</div>
      {completed.length === 0
        ? <div className="rounded-xl border border-slate-700 bg-slate-950/50 p-3 text-[11px] text-slate-400">No completed predictions yet. History accumulates as horizons (5/10 trading days) finish.</div>
        : completed.map((r) => <SwingPredictionRow key={r.id} record={r} onSelect={onSelect} />)}
    </div>
  );
};
