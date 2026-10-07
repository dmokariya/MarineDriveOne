import React, { useSyncExternalStore, useState } from 'react';
import { getWorkerHealth, subscribeWorkerHealth, WorkerName, WorkerHealth } from '../utils/automationHealth.js';
import { useStableInterval } from '../hooks/useStableInterval.js';
import { validEntryLevels } from '../utils/signalActionLevels.js';
import type { ActivePosition } from '../types.js';

/**
 * True invalid geometry = all three levels are present but on the wrong side of
 * the entry. A position MISSING a stop/target (e.g. a broker-held LIVE position,
 * whose stop/target are not stored) is NOT invalid geometry — it is simply
 * unprotected, which is reported separately so the two are never conflated.
 */
export function classifyPositionLevels(p: ActivePosition): 'VALID' | 'INVALID_GEOMETRY' | 'MISSING_LEVELS' {
  const stop = p.initialStopLossPrice || p.stopLossPrice;
  const target = p.targetPrice;
  const hasAll = Number(p.entryPrice) > 0 && Number(stop) > 0 && Number(target) > 0;
  if (!hasAll) return 'MISSING_LEVELS';
  return validEntryLevels(p.direction, p.entryPrice, stop, target) ? 'VALID' : 'INVALID_GEOMETRY';
}

export function AutomationHealthPanel({ positions }: { positions: ActivePosition[] }) {
  const state = useSyncExternalStore(subscribeWorkerHealth, getWorkerHealth, getWorkerHealth);
  const [now, setNow] = useState(Date.now());
  useStableInterval(() => setNow(Date.now()), 1000);
  const openPositions = positions.filter((p) => p.status === 'OPEN');
  const invalid = openPositions.filter((p) => classifyPositionLevels(p) === 'INVALID_GEOMETRY');
  const missing = openPositions.filter((p) => classifyPositionLevels(p) === 'MISSING_LEVELS');
  return <section className="rounded border border-slate-700 p-3 text-xs space-y-2" aria-label="Automation health">
    <h3 className="font-bold">Automation health — browser workers, not an always-on server</h3>
    {(Object.entries(state) as [WorkerName, WorkerHealth][]).map(([name, status]) => <p key={name} className="break-words">
      <strong>{name}: </strong>{status.message} <span className="text-amber-300">{status.at ? `(${Math.floor((now-status.at)/1000)}s since tick)` : '(no tick yet)'}</span>
    </p>)}
    {invalid.length > 0 && <p role="alert" className="text-rose-300">REVIEW {invalid.length} existing positions with invalid original target/stop geometry (levels present but wrong side of entry): {invalid.slice(0,20).map(p=>p.symbol).join(', ')}. Stored levels have not been rewritten.</p>}
    {missing.length > 0 && <p className="text-slate-400">{missing.length} open position(s) have no stored stop/target (normal for broker-held LIVE positions; protection is not geometry-verified here): {missing.slice(0,20).map(p=>p.symbol).join(', ')}.</p>}
  </section>;
}
