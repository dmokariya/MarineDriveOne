// src/swingLab/predictionStore.ts
// SWING LAB — isolated durable store. RESEARCH ONLY.
//
// Own namespace (never the trading journal / evidence):
//   - localStorage cache:  marinedrive.swingLab.predictions.v1
//   - permanent Firestore: users/{uid}/swing_predictions/{id}  (via the existing
//     durable store; survives refresh, restart, redeploy and DEV→LIVE URL changes)
//
// Immutability contract:
//   - a prediction for an id is written ONCE and never rewritten;
//   - observations and outcomes are APPEND-ONLY;
//   - a COMPLETED outcome is never downgraded.

import {
  SWING_HORIZONS,
  SWING_LOCAL_STORAGE_KEY,
  SWING_STORE_BOUND,
  SWING_STORE_MAX_OBSERVATIONS_PER_RECORD,
  SWING_STORE_VERSION
} from './config.js';
import { saveSwingPredictionRecordToFirestore } from '../services/firestoreDurableStore.js';
import type { SwingObservation, SwingOutcome, SwingPrediction, SwingPredictionRecord } from './types.js';

interface SwingStoreEnvelope {
  version: string;
  records: SwingPredictionRecord[];
}

let cache: SwingPredictionRecord[] | null = null;

function readLocal(): SwingPredictionRecord[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(SWING_LOCAL_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SwingStoreEnvelope;
    return Array.isArray(parsed?.records) ? parsed.records : [];
  } catch {
    return [];
  }
}

function boundRecords(records: SwingPredictionRecord[], maxCount: number = SWING_STORE_BOUND): SwingPredictionRecord[] {
  // Cap observations per record to protect memory and storage quota
  const normalized = records.map((r) => {
    if (r.observations.length > SWING_STORE_MAX_OBSERVATIONS_PER_RECORD) {
      return {
        ...r,
        observations: r.observations.slice(-SWING_STORE_MAX_OBSERVATIONS_PER_RECORD)
      };
    }
    return r;
  });

  if (normalized.length <= maxCount) return normalized;

  // A record stays active until its LONGEST horizon is actually measured, so a
  // completed 5-day outcome never causes a record to be evicted before 10/20 days.
  const finalHorizon = Math.max(...SWING_HORIZONS);
  const isComplete = (r: SwingPredictionRecord) =>
    r.outcomes.some((o) => o.horizon === finalHorizon && o.status === 'COMPLETED');

  const active = normalized.filter((r) => !isComplete(r));
  const completed = normalized.filter(isComplete);

  // Prioritize active predictions; fill remaining quota with newest completed records
  const remainingBudget = Math.max(0, maxCount - active.length);
  const keptCompleted = completed.slice(0, remainingBudget);

  const combined = [...active, ...keptCompleted];
  return sortRecords(combined).slice(0, maxCount);
}

function writeLocal(records: SwingPredictionRecord[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const bounded = boundRecords(records, SWING_STORE_BOUND);
    cache = bounded;
    const envelope: SwingStoreEnvelope = { version: SWING_STORE_VERSION, records: bounded };
    try {
      localStorage.setItem(SWING_LOCAL_STORAGE_KEY, JSON.stringify(envelope));
    } catch (writeErr) {
      // Storage full or quota exceeded: execute emergency prune to prevent UI crash
      console.warn('[SwingStore] Local storage write error, executing emergency prune...', writeErr);
      const emergencyPruned = boundRecords(records, 25);
      cache = emergencyPruned;
      const emergencyEnvelope: SwingStoreEnvelope = { version: SWING_STORE_VERSION, records: emergencyPruned };
      try {
        localStorage.setItem(SWING_LOCAL_STORAGE_KEY, JSON.stringify(emergencyEnvelope));
      } catch {
        /* bounded best-effort; durable Firestore copy remains the authority */
      }
    }
  } catch {
    /* bounded best-effort; the durable Firestore copy remains the authority */
  }
}

function persist(record: SwingPredictionRecord): void {
  try {
    if (typeof window !== 'undefined') {
      void saveSwingPredictionRecordToFirestore(record).catch(() => { /* never throws into the caller */ });
    }
  } catch {
    /* never throws */
  }
}

function sortRecords(records: SwingPredictionRecord[]): SwingPredictionRecord[] {
  return [...records].sort((a, b) => b.prediction.selectionTimestampMs - a.prediction.selectionTimestampMs);
}

export function getSwingPredictionRecords(): SwingPredictionRecord[] {
  if (cache) return cache;
  cache = sortRecords(readLocal());
  return cache;
}

export function getSwingPredictionRecord(id: string): SwingPredictionRecord | null {
  return getSwingPredictionRecords().find((r) => r.id === id) ?? null;
}

/**
 * Freeze a prediction EXACTLY ONCE. If a record for the id already exists the
 * existing (immutable) prediction is returned unchanged and `created` is false.
 */
export function freezeSwingPredictionRecord(prediction: SwingPrediction): { record: SwingPredictionRecord; created: boolean } {
  const records = getSwingPredictionRecords();
  const existing = records.find((r) => r.id === prediction.id);
  if (existing) return { record: existing, created: false };

  const record: SwingPredictionRecord = {
    id: prediction.id,
    prediction,
    observations: [],
    outcomes: [],
    updatedAtMs: Date.now()
  };
  cache = sortRecords([record, ...records]);
  writeLocal(cache);
  persist(record);
  return { record, created: true };
}

/** Append one forward observation. Idempotent by trading date; never rewrites the prediction. */
export function appendSwingObservation(id: string, observation: SwingObservation): boolean {
  const records = getSwingPredictionRecords();
  const idx = records.findIndex((r) => r.id === id);
  if (idx < 0) return false;
  if (records[idx].observations.some((o) => o.tradingDate === observation.tradingDate)) return false;

  const sortedObs = [...records[idx].observations, observation].sort((a, b) => a.dayIndex - b.dayIndex);
  const updated: SwingPredictionRecord = {
    ...records[idx],
    observations: sortedObs.slice(-SWING_STORE_MAX_OBSERVATIONS_PER_RECORD),
    updatedAtMs: Date.now()
  };
  cache = [...records];
  cache[idx] = updated;
  writeLocal(cache);
  persist(updated);
  return true;
}

/** Append/upgrade a horizon outcome. A COMPLETED outcome is never downgraded. */
export function appendSwingOutcome(id: string, outcome: SwingOutcome): boolean {
  const records = getSwingPredictionRecords();
  const idx = records.findIndex((r) => r.id === id);
  if (idx < 0) return false;
  const existing = records[idx].outcomes.find((o) => o.horizon === outcome.horizon);
  if (existing && existing.status === 'COMPLETED' && outcome.status !== 'COMPLETED') return false;

  const others = records[idx].outcomes.filter((o) => o.horizon !== outcome.horizon);
  const updated: SwingPredictionRecord = {
    ...records[idx],
    outcomes: [...others, outcome].sort((a, b) => a.horizon - b.horizon),
    updatedAtMs: Date.now()
  };
  cache = [...records];
  cache[idx] = updated;
  writeLocal(cache);
  persist(updated);
  return true;
}

/**
 * Merge durable (Firestore) records back into the local store. The PREDICTION is
 * immutable (local wins); observations/outcomes are unioned (never duplicated).
 */
export function hydrateSwingPredictionsFromDurableSource(durable: SwingPredictionRecord[]): void {
  if (!Array.isArray(durable) || durable.length === 0) return;
  const byId = new Map<string, SwingPredictionRecord>();
  for (const r of getSwingPredictionRecords()) byId.set(r.id, r);
  for (const incoming of durable) {
    if (!incoming?.id || !incoming.prediction) continue;
    const local = byId.get(incoming.id);
    if (!local) { byId.set(incoming.id, incoming); continue; }
    const obsByDate = new Map(local.observations.map((o) => [o.tradingDate, o]));
    for (const o of incoming.observations || []) if (!obsByDate.has(o.tradingDate)) obsByDate.set(o.tradingDate, o);
    const outByHorizon = new Map(local.outcomes.map((o) => [o.horizon, o]));
    for (const o of incoming.outcomes || []) {
      const prior = outByHorizon.get(o.horizon);
      if (!prior || (prior.status !== 'COMPLETED' && o.status === 'COMPLETED')) outByHorizon.set(o.horizon, o);
    }
    byId.set(incoming.id, {
      id: local.id,
      prediction: local.prediction, // immutable: local wins
      observations: [...obsByDate.values()].sort((a, b) => a.dayIndex - b.dayIndex),
      outcomes: [...outByHorizon.values()].sort((a, b) => a.horizon - b.horizon),
      updatedAtMs: Date.now()
    });
  }
  cache = sortRecords([...byId.values()]);
  writeLocal(cache);
}

/** TEST/DEV ONLY — clears the isolated Swing Lab store. Never touches trading data. */
export function clearSwingLabStore(): void {
  cache = null;
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(SWING_LOCAL_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}
