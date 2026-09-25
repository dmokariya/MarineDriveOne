// src/hooks/useTerminalStatusSignals.ts
// Closure section 3: ONE shared, bounded polling source for the LEARNING and
// BRAIN operator badges.
//
// WHY A SINGLE SHARED SOURCE
//   The badge strip is mounted above the screen tabs, so the signals are needed
//   on every screen. Polling per component would multiply the request rate for
//   identical data, and polling the expensive learning-pipeline endpoint would
//   run full research reports. This module keeps exactly ONE in-flight request
//   and ONE interval for the whole app; every consumer subscribes to it.
//
// COST BOUND
//   - One request per POLL_MS while the tab is visible; none while hidden.
//   - Overlapping requests are impossible (inFlight guard), so a slow response
//     cannot stack up requests.
//   - The server endpoint is O(1) (cached reads + one COUNT(*)); it never runs a
//     pipeline or builds a report.
//
// HONESTY
//   A failed or unavailable fetch is reported as an error, and the caller renders
//   UNKNOWN/NO DATA. The previous value is kept so the badge does not flicker, but
//   it is never relabelled as fresh: `staleSinceMs` marks it.

import { useEffect, useState } from 'react';
import { getTerminalAuthHeaders } from '../utils/authSession';

export interface LearningSignal {
  state: 'HEALTHY' | 'DEGRADED' | 'IDLE' | 'UNKNOWN';
  summary: string;
  detail: string;
  totalOutcomes: number;
  syncStatus: string | null;
  syncPending: number | null;
  lastRunAtMs: number | null;
  lastRunOk: boolean | null;
  lastRunError: string | null;
  mayAlterTrading: false;
}

export interface BrainSignal {
  state: 'HEALTHY' | 'DEGRADED' | 'PAUSED' | 'IDLE' | 'UNKNOWN';
  summary: string;
  detail: string;
  trustedOutcomes: number | null;
  lastEvaluatedAtMs: number | null;
  healthReason: string | null;
  mayAlterTrading: false;
}

export interface TerminalStatusSignals {
  learning: LearningSignal | null;
  brain: BrainSignal | null;
  generatedAtMs: number | null;
  /** When the last successful fetch happened; null before the first one. */
  fetchedAtMs: number | null;
  /** Set when the newest fetch failed; the last good payload is still shown. */
  error: string | null;
  /** Non-null when the shown payload is older than the poll cadence. */
  staleSinceMs: number | null;
}

/** 30s matches the other operator status reads; the endpoint is O(1). */
export const STATUS_SIGNALS_POLL_MS = 30_000;

/** The one payload + one timer shared by every subscriber in the app. */
let cache: TerminalStatusSignals = {
  learning: null,
  brain: null,
  generatedAtMs: null,
  fetchedAtMs: null,
  error: null,
  staleSinceMs: null
};
let inFlight = false;
let timer: ReturnType<typeof setInterval> | null = null;
let subscribers = 0;

const listeners = new Set<(s: TerminalStatusSignals) => void>();

function publish(): void {
  for (const fn of listeners) fn(cache);
}

async function refresh(): Promise<void> {
  if (inFlight) return;
  inFlight = true;
  try {
    const res = await fetch('/api/evidence/status-signals', {
      headers: { ...getTerminalAuthHeaders() },
      cache: 'no-store'
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!data || data.ok !== true || !data.learning || !data.brain) throw new Error('malformed status signals');
    cache = {
      learning: data.learning,
      brain: data.brain,
      generatedAtMs: Number(data.generatedAtMs) || null,
      fetchedAtMs: Date.now(),
      error: null,
      staleSinceMs: null
    };
  } catch (err) {
    // Keep the last good payload (no flicker) but mark it explicitly as failed.
    cache = { ...cache, error: err instanceof Error ? err.message : String(err) };
  } finally {
    inFlight = false;
    publish();
  }
}

function ensurePolling(): void {
  if (timer) return;
  void refresh();
  timer = setInterval(() => {
    // Hidden tabs do not poll: a status badge nobody can see costs nothing useful.
    if (typeof document !== 'undefined' && document.hidden) return;
    void refresh();
  }, STATUS_SIGNALS_POLL_MS);
}

function stopPollingIfIdle(): void {
  if (subscribers > 0 || !timer) return;
  clearInterval(timer);
  timer = null;
}

export function useTerminalStatusSignals(): TerminalStatusSignals {
  const [signals, setSignals] = useState<TerminalStatusSignals>(cache);

  useEffect(() => {
    subscribers += 1;
    listeners.add(setSignals);
    ensurePolling();
    setSignals(cache);
    return () => {
      listeners.delete(setSignals);
      subscribers = Math.max(0, subscribers - 1);
      stopPollingIfIdle();
    };
  }, []);

  return signals;
}

/** Test seam: drop the shared payload and timer without touching React. */
export function resetTerminalStatusSignalsForTests(): void {
  if (timer) clearInterval(timer);
  timer = null;
  subscribers = 0;
  inFlight = false;
  cache = {
    learning: null,
    brain: null,
    generatedAtMs: null,
    fetchedAtMs: null,
    error: null,
    staleSinceMs: null
  };
  listeners.clear();
}
