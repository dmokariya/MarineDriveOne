// src/utils/evidenceIntegrityCheck.ts
// Read-only evidence integrity diagnostic. NEVER mutates or fabricates evidence.
//
// Purpose: detect the class of inconsistency observed in production —
//   EXITED orders with no journal closure, journal closures with no execution
//   evidence, duplicated records, duplicated strategy/execution observations, and
//   a closed journal record while the position is still OPEN.
// It reports discrepancies for diagnostics; it never repairs automatically.

import type { TradeOrder } from '../types.js';
import type { QuantTradeRecord } from './quantMemory.js';
import type { EmpiricalTradeOutcome } from './probabilityCalibrator.js';

export type EvidenceIntegrityCode =
  | 'EXITED_ORDER_WITHOUT_JOURNAL'
  | 'JOURNAL_WITHOUT_OUTCOME'
  | 'DUPLICATE_JOURNAL_RECORD'
  | 'DUPLICATE_EMPIRICAL_OUTCOME'
  | 'DUPLICATE_STRATEGY_OBSERVATION'
  | 'DUPLICATE_EXECUTION_OBSERVATION'
  | 'JOURNAL_CLOSED_BUT_POSITION_OPEN';

export interface EvidenceIntegrityIssue {
  code: EvidenceIntegrityCode;
  detail: string;
  keys: string[];
}

export interface EvidenceIntegrityReport {
  ok: boolean;
  issues: EvidenceIntegrityIssue[];
  counts: {
    journal: number;
    outcomes: number;
    ordersExited: number;
    openPositions: number;
    strategyObservations: number;
    executionObservations: number;
  };
}

export interface EvidenceIntegrityInput {
  journal: readonly QuantTradeRecord[];
  outcomes: readonly EmpiricalTradeOutcome[];
  orders: readonly TradeOrder[];
  /** Optional: currently OPEN positions (entry order id / symbol). */
  openPositions?: readonly { orderId?: string; symbol?: string }[];
}

const symbolKey = (v: unknown): string => String(v || '').toUpperCase();

function duplicatesBy<T>(items: readonly T[], keyOf: (item: T) => string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of items) {
    const key = keyOf(item);
    if (!key) continue;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const dups = new Map<string, number>();
  for (const [key, n] of counts) if (n > 1) dups.set(key, n);
  return dups;
}

/**
 * Pure integrity check. `journal` is the canonical closed-trade set; `outcomes`
 * are the execution evidence; `orders` are the local order-lifecycle records.
 */
export function checkEvidenceIntegrity(input: EvidenceIntegrityInput): EvidenceIntegrityReport {
  const { journal, outcomes, orders } = input;
  const openPositions = input.openPositions ?? [];
  const issues: EvidenceIntegrityIssue[] = [];

  const journalIds = new Set(journal.map((r) => String(r.id || '')));
  const outcomeIds = new Set(outcomes.map((o) => String(o.id || '')));
  const closedEntryOrderIds = new Set(
    journal.map((r) => String((r as { entryOrderId?: unknown }).entryOrderId || '')).filter(Boolean)
  );
  const closedSymbols = new Set(journal.map((r) => symbolKey(r.symbol)));

  // 1. EXITED order with no canonical journal closure (match by order id or symbol).
  const exitedOrders = orders.filter((o) => o.status === 'EXITED');
  for (const order of exitedOrders) {
    const id = String(order.id || '');
    const matched = journalIds.has(id)
      || closedEntryOrderIds.has(id)
      || closedEntryOrderIds.has(String(order.entryOrderId || ''))
      || closedSymbols.has(symbolKey(order.symbol));
    if (!matched) {
      issues.push({
        code: 'EXITED_ORDER_WITHOUT_JOURNAL',
        detail: `EXITED order ${id || order.symbol} has no canonical journal closure`,
        keys: [id, String(order.symbol || '')].filter(Boolean)
      });
    }
  }

  // 2. Journal closure with no matching execution evidence outcome (same id).
  for (const record of journal) {
    if (!outcomeIds.has(String(record.id || ''))) {
      issues.push({
        code: 'JOURNAL_WITHOUT_OUTCOME',
        detail: `journal closure ${record.id} has no execution evidence outcome`,
        keys: [String(record.id || '')]
      });
    }
  }

  // 3/4. Duplicate canonical records.
  for (const [id, n] of duplicatesBy(journal, (r) => String(r.id || ''))) {
    issues.push({ code: 'DUPLICATE_JOURNAL_RECORD', detail: `journal record ${id} appears ${n}×`, keys: [id] });
  }
  for (const [id, n] of duplicatesBy(outcomes, (o) => String(o.id || ''))) {
    issues.push({ code: 'DUPLICATE_EMPIRICAL_OUTCOME', detail: `empirical outcome ${id} appears ${n}×`, keys: [id] });
  }

  // 5. Duplicate strategy observations (same strategyObservationId counted as PRIMARY twice).
  const primaryStrategy = outcomes.filter((o) => {
    const role = (o as { strategyObservationRole?: unknown }).strategyObservationRole;
    return role !== 'EXECUTION';
  });
  for (const [key, n] of duplicatesBy(primaryStrategy, (o) => String((o as { strategyObservationId?: unknown }).strategyObservationId || ''))) {
    issues.push({ code: 'DUPLICATE_STRATEGY_OBSERVATION', detail: `strategy observation ${key} counted ${n}× as PRIMARY`, keys: [key] });
  }

  // 6. Duplicate execution observations (same accountExecutionKey twice).
  for (const [key, n] of duplicatesBy(outcomes, (o) => String((o as { accountExecutionKey?: unknown }).accountExecutionKey || ''))) {
    issues.push({ code: 'DUPLICATE_EXECUTION_OBSERVATION', detail: `execution observation ${key} appears ${n}×`, keys: [key] });
  }

  // 7. Closed journal record while the position is still OPEN.
  for (const pos of openPositions) {
    const orderId = String(pos.orderId || '');
    if (orderId && closedEntryOrderIds.has(orderId)) {
      issues.push({
        code: 'JOURNAL_CLOSED_BUT_POSITION_OPEN',
        detail: `position ${pos.symbol || orderId} is OPEN but its entry order already has a journal closure`,
        keys: [orderId, String(pos.symbol || '')].filter(Boolean)
      });
    }
  }

  const strategyIds = new Set(
    primaryStrategy
      .map((o) => String((o as { strategyObservationId?: unknown }).strategyObservationId || ''))
      .filter(Boolean)
  );
  const ungrouped = primaryStrategy.filter((o) => !String((o as { strategyObservationId?: unknown }).strategyObservationId || '')).length;
  const executionKeys = new Set(
    outcomes.map((o) => String((o as { accountExecutionKey?: unknown }).accountExecutionKey || '')).filter(Boolean)
  );

  return {
    ok: issues.length === 0,
    issues,
    counts: {
      journal: journal.length,
      outcomes: outcomes.length,
      ordersExited: exitedOrders.length,
      openPositions: openPositions.length,
      strategyObservations: strategyIds.size + ungrouped,
      executionObservations: executionKeys.size || outcomes.length
    }
  };
}

export interface ExitClosureVerification {
  orderId: string;
  symbol: string;
  journalClosures: number;
  evidenceOutcomes: number;
  strategyObservations: number;
  status: 'PASS' | 'FAIL';
  detail: string;
}

/**
 * POST-EXIT verification for recent exits. For each recent EXITED order it checks the
 * exact invariant that previously failed:
 *   broker exit → EXITED order → exactly ONE journal closure → exactly ONE execution
 *   evidence outcome → at least one strategy observation.
 * Read-only: it reports, never mutates.
 */
export function verifyExitClosures(
  input: EvidenceIntegrityInput,
  opts: { limit?: number; sinceMs?: number } = {}
): ExitClosureVerification[] {
  const { journal, outcomes, orders } = input;
  const limit = opts.limit ?? 5;
  const sinceMs = opts.sinceMs;

  const exited = orders
    .filter((o) => o.status === 'EXITED')
    .filter((o) => {
      if (!sinceMs) return true;
      const ms = Number((o as { closedAtMs?: unknown }).closedAtMs) || Number((o as { timestampMs?: unknown }).timestampMs) || 0;
      return ms >= sinceMs;
    })
    .sort((a, b) => {
      const ta = Number((a as { closedAtMs?: unknown }).closedAtMs) || Number((a as { timestampMs?: unknown }).timestampMs) || 0;
      const tb = Number((b as { closedAtMs?: unknown }).closedAtMs) || Number((b as { timestampMs?: unknown }).timestampMs) || 0;
      return tb - ta;
    })
    .slice(0, limit);

  return exited.map((order) => {
    const orderId = String(order.id || '');
    const sym = symbolKey(order.symbol);
    const entryOrderId = String((order as { entryOrderId?: unknown }).entryOrderId || '');
    const closures = journal.filter((r) =>
      String(r.id || '') === orderId
      || (entryOrderId && String((r as { entryOrderId?: unknown }).entryOrderId || '') === entryOrderId)
      || symbolKey(r.symbol) === sym
    );
    const closureIds = new Set(closures.map((r) => String(r.id || '')));
    const evidence = outcomes.filter((o) => closureIds.has(String(o.id || '')));
    const strategyIds = new Set(
      evidence
        .map((o) => String((o as { strategyObservationId?: unknown }).strategyObservationId || ''))
        .filter(Boolean)
    );
    const strategyObservations = strategyIds.size || (evidence.length > 0 ? 1 : 0);

    const ok = closures.length === 1 && evidence.length === 1 && strategyObservations >= 1;
    return {
      orderId,
      symbol: String(order.symbol || ''),
      journalClosures: closures.length,
      evidenceOutcomes: evidence.length,
      strategyObservations,
      status: ok ? 'PASS' : 'FAIL',
      detail: ok
        ? 'EXITED → 1 journal closure → 1 evidence outcome → strategy observation present'
        : `EXITED → ${closures.length} journal closure(s) → ${evidence.length} evidence outcome(s) → ${strategyObservations} strategy observation(s)`
    };
  });
}
