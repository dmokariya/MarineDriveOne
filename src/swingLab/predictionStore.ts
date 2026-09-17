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
  SWING_LOCAL_STORAGE_KEY,
  SWING_STORE_BOUND,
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

function writeLocal(records: SwingPredictionRecord[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const envelope: SwingStoreEnvelope = { version: SWING_STORE_VERSION, records: records.slice(0, SWING_STORE_BOUND) };
    localStorage.setItem(SWING_LOCAL_STORAGE_KEY, JSON.stringify(envelope));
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

  const updated: SwingPredictionRecord = {
    ...records[idx],
    observations: [...records[idx].observations, observation].sort((a, b) => a.dayIndex - b.dayIndex),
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
