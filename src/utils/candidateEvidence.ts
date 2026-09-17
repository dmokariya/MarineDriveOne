// src/utils/candidateEvidence.ts
// GGMD-004: append-only per-candidate decision evidence.
//
// Every AutoTrader candidate decision — selected / executed / risk-rejected /
// execution-rejected / skipped / capacity-blocked — is recorded once with its
// decision context, not only the fills. The store is bounded, append-only, and
// never overwrites by deterministic id; a repeated write for the same
// `decisionId` is a no-op so a single scan records each decision exactly once.
//
// This module is a research/evidence observer: a failure here must never affect
// order placement, risk logic, or exits.

export type CandidateVerdict =
  | 'SELECTED'
  | 'EXECUTED'
  | 'REJECTED'
  | 'EXECUTION_REJECTED'
  | 'SKIPPED'
  | 'CAPACITY_BLOCKED';

export type CandidateBucket = 'CHAMPION' | 'CHALLENGER' | 'EXPLORATION' | 'UNKNOWN';

export interface CandidateDecision {
  id: string;
  decisionId: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  strategyVersion: string;
  predictionVersion?: string;
  rankingIndex: number;
  marketRegime: string;
  sessionBucket: string;
  bucket: CandidateBucket;
  verdict: CandidateVerdict;
  rejectionReason?: string;
  executionAttemptId?: string;
  timestampMs: number;
  quoteSource?: string;
}

const STORAGE_KEY = 'marinedrive_candidate_decisions_v1';
const MAX_DECISIONS = 2000;

function readAll(): CandidateDecision[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function persist(list: CandidateDecision[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list.slice(0, MAX_DECISIONS)));
  } catch {
    // Bounded evidence store; a quota failure is non-fatal to execution.
  }
}

export function getCandidateDecisions(): CandidateDecision[] {
  return readAll();
}

/** Append a decision. Idempotent per `decisionId`: a repeated write for the same
 *  decision returns the existing record and does not duplicate it. */
export function recordCandidateDecision(
  decision: Omit<CandidateDecision, 'id'> & { id?: string }
): CandidateDecision {
  const list = readAll();
  const existing = list.find((d) => d.decisionId === decision.decisionId);
  if (existing) return existing;

  const record: CandidateDecision = {
    ...decision,
    id: decision.id || `CAND_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  };
  persist([record, ...list]);
  return record;
}

export function clearCandidateDecisions(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // non-fatal
  }
}
