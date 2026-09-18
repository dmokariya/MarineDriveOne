// src/components/swingLab/SwingLabPage.tsx
// SWING LAB — isolated research section. RESEARCH ONLY.
// Identifies 5–10 day swing candidates, freezes each daily prediction, tracks what
// happened, and measures prospective performance. It NEVER places trades.

import React, { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useSwingLab } from '../../hooks/useSwingLab.js';
import { etDateKey } from '../../utils/etClock.js';
import { SWING_MODEL_VERSION } from '../../swingLab/config.js';
import { TodaysOpportunities } from './TodaysOpportunities.js';
import { TrackingPredictions } from './TrackingPredictions.js';
import { CompletedPredictions } from './CompletedPredictions.js';
import { SwingPerformance } from './SwingPerformance.js';
import { SwingPredictionDetail } from './PredictionDetail.js';
import { classifySwingRecords } from '../../swingLab/metrics.js';

type SwingTab = 'TODAY' | 'TRACKING' | 'HISTORY' | 'PERFORMANCE';

export const SwingLabPage: React.FC<{ quotes: Record<string, any> }> = ({ quotes }) => {
  const [tab, setTab] = useState<SwingTab>('TODAY');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const { records, metrics, scanning, lastScanAtMs, lastError, diagnostics, scanNow } = useSwingLab({ enabled: true, quotes });
  const sessionDate = etDateKey();
  const selected = records.find((r) => r.id === selectedId) ?? null;
  const classified = classifySwingRecords(records, sessionDate);

  const tabs: SwingTab[] = ['TODAY', 'TRACKING', 'HISTORY', 'PERFORMANCE'];

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-cyan-500/30 bg-gradient-to-r from-cyan-950/30 via-slate-950 to-violet-950/30 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-black text-cyan-200">SWING LAB — 5–20 Day Prospective Selection</h3>
            <p className="mt-1 max-w-3xl text-[11px] text-slate-400">
              RESEARCH ONLY. Broad US discovery (Alpaca screener + snapshots) nominates unusual names for deep analysis; every day the system freezes its strongest swing predictions, then measures what actually happened over 5/10/20 trading days. A prediction is not a trade and never places an order.
            </p>
            <p className="mt-1 text-[10px] text-slate-500">Model: {SWING_MODEL_VERSION} · {records.length} prediction(s) on record{lastScanAtMs ? ` · last run ${new Date(lastScanAtMs).toLocaleTimeString()}` : ''}</p>
            {diagnostics && (
              <p className="mt-1 text-[10px] text-slate-500">
                Scan: {diagnostics.symbolsWithData}/{diagnostics.symbolsTried} symbols with data · {diagnostics.features} features · {diagnostics.eligible} eligible · top score {diagnostics.topScore ?? '—'} (publish ≥ {diagnostics.minScore}) · {diagnostics.published} published
                {diagnostics.barError && (
                  <span className="ml-1 text-amber-300">· data: {diagnostics.barError}</span>
                )}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => void scanNow()}
            disabled={scanning}
            className="flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-950/50 px-2.5 py-1.5 text-[10px] font-black text-cyan-200 disabled:opacity-50"
          >
            <RefreshCw size={13} className={scanning ? 'animate-spin' : ''} /> {scanning ? 'Scanning…' : 'Run scan'}
          </button>
        </div>

        <div className="mt-3 flex flex-wrap gap-1.5">
          {tabs.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`rounded border px-2.5 py-1 text-[10px] font-black ${tab === t ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200' : 'border-slate-700 text-slate-400 hover:text-slate-200'}`}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      {tab === 'TODAY' && (
        <TodaysOpportunities records={classified.today} sessionDate={sessionDate} scanning={scanning} lastError={lastError} diagnostics={diagnostics} onSelect={setSelectedId} />
      )}
      {tab === 'TRACKING' && <TrackingPredictions records={classified.tracking} sessionDate={sessionDate} onSelect={setSelectedId} />}
      {tab === 'HISTORY' && <CompletedPredictions records={classified.history} onSelect={setSelectedId} />}
      {tab === 'PERFORMANCE' && <SwingPerformance metrics={metrics} />}

      {selected && <SwingPredictionDetail record={selected} onClose={() => setSelectedId(null)} />}
    </div>
  );
};
