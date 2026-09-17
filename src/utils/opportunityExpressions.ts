// src/utils/opportunityExpressions.ts
// GGMD-016: one stable opportunity identity with append-only expression history.
//
// A market thesis (opportunity) is represented independently from the chosen
// instrument. Each considered expression (long/short stock, long call/put,
// defined-risk structure) is recorded as an append-only revision keyed by the
// opportunity, with decision-time inputs and a chosen/not-chosen marker.
// Revisions are never overwritten, and an unchosen/counterfactual expression is
// observational only — it can never masquerade as an executed fill.
//
// Read-only evidence observer: a failure here never affects order placement,
// risk logic, or exits. The store is bounded and append-only.

export interface OpportunityExpressionInput {
  /** Stable opportunity identity shared by all its expressions. */
  opportunityId: string;
  /** Underlying/thesis symbol (e.g. 'SPY'). */
  symbol: string;
  /** Human/strategy thesis label, optional. */
  thesis?: string;
  /** Chosen instrument kind, e.g. 'LONG_CALL', 'LONG_PUT', 'LONG_STOCK'. */
  instrument: string;
  tradingsymbol: string;
  /** TRUE only for the expression that was actually selected/executed. */
  chosen: boolean;
  /** Reason this expression was chosen or rejected. */
  reason: string;
  /** Decision-time inputs (frozen at registration, never backfilled). */
  decisionTimeInputs?: Record<string, unknown>;
  capturedAtMs?: number;
}

export interface OpportunityExpressionRecord extends OpportunityExpressionInput {
  expressionId: string;
  revision: number;
  capturedAtMs: number;
}

const STORAGE_KEY = 'marinedrive_opportunity_expressions_v1';
const MAX_EXPRESSIONS = 2000;

function readAll(): OpportunityExpressionRecord[] {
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

function persist(list: OpportunityExpressionRecord[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list.slice(0, MAX_EXPRESSIONS)));
  } catch {
    // Bounded evidence store; quota failure is non-fatal to execution.
  }
}

/**
 * Generate a stable opportunity id for a thesis + symbol at a decision time.
 * Stable within the same decision session; never reused across distinct
 * decision contexts.
 */
export function generateOpportunityId(symbol: string, seed?: string): string {
  const base = `${String(symbol).trim().toUpperCase()}_${seed || Date.now()}`;
  return `OPP_${base.replace(/[^A-Z0-9_]/g, '')}`;
}

/**
 * Append an expression to an opportunity's history. Never overwrites prior
 * revisions: each call appends with an incrementing `revision` for the
 * opportunity. A counterfactual/unchosen expression is recorded with
 * `chosen: false` and is explicitly observational.
 */
export function registerOpportunityExpression(input: OpportunityExpressionInput): OpportunityExpressionRecord {
  const all = readAll();
  const prior = all.filter((e) => e.opportunityId === input.opportunityId);
  const revision = (prior.length > 0 ? Math.max(...prior.map((e) => e.revision)) : 0) + 1;
  const record: OpportunityExpressionRecord = {
    ...input,
    capturedAtMs: input.capturedAtMs ?? Date.now(),
    expressionId: `EXP_${input.opportunityId}_${revision}`,
    revision
  };
  persist([record, ...all]);
  return record;
}

/**
 * Append-only, ordered (oldest-first) expression history for one opportunity.
 */
export function getOpportunityExpressionHistory(opportunityId: string): OpportunityExpressionRecord[] {
  return readAll()
    .filter((e) => e.opportunityId === opportunityId)
    .sort((a, b) => a.revision - b.revision);
}

/** Read-only: all recorded expression revisions (newest first), bounded. */
export function getAllOpportunityExpressions(): OpportunityExpressionRecord[] {
  return readAll();
}
