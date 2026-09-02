import React, { useSyncExternalStore, useState } from 'react';
import { getWorkerHealth, subscribeWorkerHealth, WorkerName, WorkerHealth } from '../utils/automationHealth.js';
import { useStableInterval } from '../hooks/useStableInterval.js';
import { validEntryLevels } from '../utils/signalActionLevels.js';
import type { ActivePosition } from '../types.js';

export function AutomationHealthPanel({ positions }: { positions: ActivePosition[] }) {
  const state = useSyncExternalStore(subscribeWorkerHealth, getWorkerHealth, getWorkerHealth);
  const [now, setNow] = useState(Date.now());
  useStableInterval(() => setNow(Date.now()), 1000);
  const invalid = positions.filter(p => p.status === 'OPEN' && !validEntryLevels(p.direction, p.entryPrice, p.initialStopLossPrice || p.stopLossPrice, p.targetPrice));
  return <section className="rounded border border-slate-700 p-3 text-xs space-y-2" aria-label="Automation health">
    <h3 className="font-bold">Automation health — browser workers, not an always-on server</h3>
    {(Object.entries(state) as [WorkerName, WorkerHealth][]).map(([name, status]) => <p key={name} className="break-words">
      <strong>{name}: </strong>{status.message} <span className="text-amber-300">{status.at ? `(${Math.floor((now-status.at)/1000)}s since tick)` : '(no tick yet)'}</span>
    </p>)}
    {invalid.length > 0 && <p role="alert" className="text-rose-300">REVIEW {invalid.length} existing positions with invalid original target/stop geometry: {invalid.slice(0,20).map(p=>p.symbol).join(', ')}. Stored levels have not been rewritten.</p>}
  </section>;
}
