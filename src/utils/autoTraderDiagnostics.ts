// src/utils/autoTraderDiagnostics.ts
// Bounded, pure diagnostics that categorize why the AutoTrader did not execute a
// candidate. Read-only observation; this module NEVER affects trading decisions.
// It exists so an operator can see, at a glance, whether Shadow candidates are
// being blocked only for valid, evidence-based reasons (missing/depth/stale/OI
// etc.) versus being silently filtered by Live-only quality gates.

export type AutoTraderBlockCategory =
  | 'missing_quote'          // no live quote object at all / not a verified live source
  | 'missing_token'          // quote present but no instrument token
  | 'stale_quote'            // quote missing, future-dated, or older than freshness window
  | 'missing_ltp'            // no positive last price
  | 'missing_bid_ask_depth'  // two-sided top-of-book bid/ask missing/malformed
  | 'insufficient_executable_depth' // top-5 depth below required quantity / no full fill
  | 'missing_volume'         // volume present but zero/missing
  | 'missing_oi'             // option open interest zero/missing
  | 'invalid_quantity'       // not a positive whole-lot multiple (bad payload)
  | 'missing_lot_size'       // instrument lot size missing
  | 'expired_discarded'      // setup expired or marked discarded
  | 'quota'                  // session trade quota reached
  | 'capacity_open_position' // no slots / already open / capacity reached
  | 'portfolio_risk_governor'// portfolio heat/concentration/greek block
  | 'live_only_risk_gate'    // a gate applied only to Live (quality/EV/delta/score)
  | 'strategy_filter'        // user-selected Shadow strategy filter mismatch
  | 'already_open'           // symbol already has an open position
  | 'entry_in_flight'        // an entry is already pending for this symbol
  | 'cooldown'               // recently exited symbol in cooldown
  | 'other';                 // unclassified / catch-all

export interface AutoTraderDiagnosticsSummary {
  /** Number of candidates observed in the scan/cycle. */
  observed: number;
  /** Candidates that passed all filters (eligible to be executed this cycle). */
  eligible: number;
  /** Eligible candidates that were actually sent for execution this cycle. */
  executed: number;
  /** Partition of blocked candidates by reason category. */
  blockedBy: Partial<Record<AutoTraderBlockCategory, number>>;
  /** Number of candidates that were blocked for some reason (== sum of blockedBy). */
  blocked: number;
}

/**
 * Maps a deterministic block-reason string produced by the execution-eligibility
 * checks (and the auto-trader candidate policy) into a stable category. Falls
 * back to `other` for anything unrecognized so `observed = eligible + blocked`
 * still reconciles exactly.
 */
export function classifyAutoTraderBlock(reason: string, mode: 'SHADOW' | 'LIVE'): AutoTraderBlockCategory {
  const r = (reason || '').toLowerCase();

  if (/open interest|open-interest/.test(r)) return 'missing_oi';
  if (/volume/.test(r)) return 'missing_volume';
  if (/executable depth|depth .*below required|full-quantity fill|insufficient.*depth/.test(r)) return 'insufficient_executable_depth';
  if (/two-sided|bid\/ask|malformed/.test(r)) return 'missing_bid_ask_depth';
  if (/last price|negative last|missing.*ltp|ltp/.test(r)) return 'missing_ltp';
  if (/token/i.test(r) && /missing/i.test(r)) return 'missing_token';
  if (/quote source|xing|source .*required/i.test(r)) return 'missing_quote';
  if (/stale|future-dated|missing, future/.test(r)) return 'stale_quote';
  if (/lot size/i.test(r)) return 'missing_lot_size';
  if (/whole-lot|multiple|quantity/i.test(r)) return 'invalid_quantity';
  if (/quota|target trade quota/i.test(r)) return 'quota';
  if (/capacity|combined shadow capacity/i.test(r)) return 'capacity_open_position';
  if (/already open/i.test(r)) return 'already_open';
  if (/entry pending|in flight/i.test(r)) return 'entry_in_flight';
  if (/cooldown/i.test(r)) return 'cooldown';
  if (/expired|discarded/i.test(r)) return 'expired_discarded';
  if (/portfolio risk governor|heat|concentration|udication|greeks/i.test(r)) return 'portfolio_risk_governor';
  if (/strategy filter|filter mismatch/i.test(r)) return 'strategy_filter';

  // Live-only quality gates (never apply to Shadow).
  if (mode === 'LIVE' && /quality|expected value|delta|confluence score|strategy qualification|counter-trend/i.test(r)) {
    return 'live_only_risk_gate';
  }

  return 'other';
}

const EMPTY_BLOCKED: Partial<Record<AutoTraderBlockCategory, number>> = {};

/**
 * Builds a diagnostics summary from a list of per-candidate outcomes that each
 * carry either a block reason (blocked) or no reason (eligible). Counts are
 * bounded to the size of the input list.
 */
export function buildAutoTraderDiagnostics(input: {
  mode: 'SHADOW' | 'LIVE';
  /** Observations that were blocked, keyed by their block reason string. */
  blocked: Array<{ reason: string }>;
  /** Number of candidates that passed all filters (eligible). */
  eligibleCount: number;
  /** Number of eligible candidates actually executed this cycle. */
  executedCount: number;
}): AutoTraderDiagnosticsSummary {
  const blocked = input.blocked.length;
  const blockedBy: Partial<Record<AutoTraderBlockCategory, number>> = {};

  for (const item of input.blocked) {
    const cat = classifyAutoTraderBlock(item.reason, input.mode);
    blockedBy[cat] = (blockedBy[cat] || 0) + 1;
  }

  return {
    observed: blocked + input.eligibleCount,
    eligible: input.eligibleCount,
    executed: input.executedCount,
    blocked,
    blockedBy: Object.keys(blockedBy).length > 0
      ? blockedBy
      : EMPTY_BLOCKED
  };
}

/**
 * Diagnostics invariant: every observed candidate is accounted for exactly once
 * — either eligible or blocked — and blocked equals the sum of the per-category
 * counts. Returns true when the summary is internally consistent.
 */
export function diagnosticsReconcile(summary: AutoTraderDiagnosticsSummary): boolean {
  const blockedSum = Object.values(summary.blockedBy).reduce((a, b) => a + (b || 0), 0);
  return summary.observed === summary.eligible + summary.blocked
    && summary.blocked === blockedSum
    && summary.executed <= summary.eligible;
}

let latestSummary: AutoTraderDiagnosticsSummary | null = null;

/**
 * Publishes the most recent diagnostics summary to a bounded single-slot store
 * so any read-only debug UI can surface "why the AutoTrader did not trade"
 * without persisting every evaluation. Never used for trading decisions.
 */
export function publishAutoTraderDiagnostics(summary: AutoTraderDiagnosticsSummary): void {
  latestSummary = summary;
}

/** Returns the most recently published summary (or null before the first run). */
export function getAutoTraderDiagnostics(): AutoTraderDiagnosticsSummary | null {
  return latestSummary;
}
