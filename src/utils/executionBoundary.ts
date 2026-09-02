// src/utils/executionBoundary.ts
// Thin, typed boundary between execution and learning/audit/reporting.
//
// Core rule: execution must answer only "can this trade be placed, what
// quantity, what verified price/depth evidence, was it accepted/rejected, how
// is it monitored/exited safely". Learning/audit side effects (journal,
// counterfactual, Firestore, telemetry, EOD, reports) may only OBSERVE. A
// failure in any of them is logged as a non-trading error and must never delay
// or break order placement, risk logic, or exits.
//
// This module never changes order/risk/entry/exit behavior. It only guarantees
// that evidence emission cannot throw into the execution path.

export type EvidenceEventKind =
  | 'JOURNAL'
  | 'COUNTERFACTUAL'
  | 'OUTCOME_SYNC'
  | 'FIREBASE'
  | 'EOD'
  | 'TELEMETRY';

export interface ExecutionResult {
  symbol: string;
  direction: 'BUY' | 'SELL';
  mode: 'SHADOW' | 'LIVE';
  quantity: number;
  status: 'ACCEPTED' | 'REJECTED';
  quoteVerified: boolean;
  orderId?: string;
  entryPrice?: number;
  error?: string;
}

/** A bounded record of a non-trading evidence/audit failure. Never inherits the
 *  execution path; trades continue regardless. */
export interface EvidenceBoundaryEvent {
  kind: EvidenceEventKind;
  ok: false;
  error: string;
  atMs: number;
}

const MAX_BOUNDED_FAILURES = 50;
const evidenceFailures: EvidenceBoundaryEvent[] = [];

/** Records a non-trading evidence failure into a bounded in-memory buffer.
 *  Never throws. Used only for operator visibility and tests. */
export function recordEvidenceBoundaryFailure(
  kind: EvidenceEventKind,
  error: unknown
): EvidenceBoundaryEvent {
  const event: EvidenceBoundaryEvent = {
    kind,
    ok: false,
    error: error instanceof Error ? error.message : String(error),
    atMs: Date.now()
  };
  evidenceFailures.push(event);
  while (evidenceFailures.length > MAX_BOUNDED_FAILURES) evidenceFailures.shift();
  // Non-trading: log to console only, never to the trading path.
  console.warn(`[ExecutionBoundary] Non-trading evidence failure (${kind}): ${event.error}`);
  return event;
}

/** Returns the bounded list of recent non-trading evidence failures. */
export function getEvidenceBoundaryFailures(): EvidenceBoundaryEvent[] {
  return evidenceFailures.slice();
}

/** Clears the bounded failure buffer (test hygiene; execution never uses it). */
export function clearEvidenceBoundaryFailures(): void {
  evidenceFailures.length = 0;
}

export type EvidenceEmitResult<T> = { ok: true; value: T } | { ok: false; value?: undefined; error: string };

/** Runs an evidence/audit side effect behind the execution boundary. The
 *  function is executed normally on the success path; if it throws, the failure
 *  is recorded as a non-trading error and the execution path continues — this
 *  function itself NEVER throws. The result is structurally inspected by the
 *  caller (a failed result has `value === undefined`) so the execution path
 *  never depends on evidence output for trading correctness. */
export function emitEvidenceSafely<T>(
  kind: EvidenceEventKind,
  fn: () => T
): EvidenceEmitResult<T> {
  try {
    const value = fn();
    return { ok: true, value };
  } catch (err) {
    return { ok: false, value: undefined, error: recordEvidenceBoundaryFailure(kind, err).error };
  }
}