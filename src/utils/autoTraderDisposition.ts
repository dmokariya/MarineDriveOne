// src/utils/autoTraderDisposition.ts
// Phase 1 (AutoTrader full/lite pipeline audit): a single normalized terminal
// disposition vocabulary for every AutoTrader candidate. Observability ONLY — this
// module never approves/denies, ranks, sizes, prices, or places anything. Its job is
// to make sure no scanned candidate disappears without an explicit disposition.
//
// Vocabulary mirrors the agreed operating terms (OPENED / REJECTED_* /
// DUPLICATE_EXISTING_POSITION / NOT_SELECTED_RANKING / MARKET_SESSION_CLOSED). A
// final catch-all (`REJECTED_UNCLASSIFIED`) exists on purpose: an unknown reason is
// surfaced, never hidden.

export type AutoTraderDisposition =
  | 'OPENED'
  | 'REJECTED_LIFECYCLE'
  | 'REJECTED_EXPIRED'
  | 'REJECTED_STALE'
  | 'REJECTED_QUOTE'
  | 'REJECTED_LIQUIDITY'
  | 'REJECTED_POLICY'
  | 'REJECTED_BRAIN'
  | 'REJECTED_COOLDOWN'
  | 'REJECTED_RISK'
  | 'REJECTED_CAPACITY'
  | 'REJECTED_EXECUTION'
  | 'DUPLICATE_EXISTING_POSITION'
  | 'NOT_SELECTED_RANKING'
  | 'MARKET_SESSION_CLOSED'
  | 'REJECTED_UNCLASSIFIED';

export const AUTO_TRADER_DISPOSITIONS: readonly AutoTraderDisposition[] = [
  'OPENED',
  'REJECTED_LIFECYCLE',
  'REJECTED_EXPIRED',
  'REJECTED_STALE',
  'REJECTED_QUOTE',
  'REJECTED_LIQUIDITY',
  'REJECTED_POLICY',
  'REJECTED_BRAIN',
  'REJECTED_COOLDOWN',
  'REJECTED_RISK',
  'REJECTED_CAPACITY',
  'REJECTED_EXECUTION',
  'DUPLICATE_EXISTING_POSITION',
  'NOT_SELECTED_RANKING',
  'MARKET_SESSION_CLOSED',
  'REJECTED_UNCLASSIFIED'
];

/** One candidate's final disposition for a cycle. `reason` is the human detail. */
export interface DispositionEntry {
  symbol: string;
  disposition: AutoTraderDisposition;
  reason: string;
  /** pipeline stage that produced the disposition (diagnostic grouping). */
  stage: 'scan' | 'gate' | 'ranking' | 'capacity' | 'execution' | 'admission';
  strategyVersion?: string;
  direction?: string;
}

/** Normalized funnel for one book (FULL or LITE) in one cycle. */
export interface DispositionFunnel {
  /** Candidate signals produced by the scanner. */
  scanned: number;
  /** Candidates that passed lifecycle + market-data + policy gates. */
  eligible: number;
  /** Eligible candidates selected by ranking. */
  selected: number;
  /** Selected candidates whose entry execution was attempted. */
  attempted: number;
  /** Positions actually opened this cycle. */
  opened: number;
  /** Count per terminal disposition (all keys present, zero-defaulted). */
  byDisposition: Record<AutoTraderDisposition, number>;
  /** Bounded per-candidate dispositions retained for operator inspection. */
  rejections: DispositionEntry[];
}

export const MAX_DISPOSITION_ENTRIES = 40;

export function emptyDispositionCounts(): Record<AutoTraderDisposition, number> {
  const counts = {} as Record<AutoTraderDisposition, number>;
  for (const d of AUTO_TRADER_DISPOSITIONS) counts[d] = 0;
  return counts;
}

export function emptyDispositionFunnel(): DispositionFunnel {
  return {
    scanned: 0,
    eligible: 0,
    selected: 0,
    attempted: 0,
    opened: 0,
    byDisposition: emptyDispositionCounts(),
    rejections: []
  };
}

/**
 * Maps an arbitrary existing reason string (browser engine, server executor, LITE
 * book) into the normalized vocabulary. Ordered specific-first so e.g. a
 * "stale quote" never resolves to a generic quote/liquidity bucket.
 */
export function classifyAutoTraderDisposition(reason: string, fallbackStage: DispositionEntry['stage'] = 'gate'): AutoTraderDisposition {
  void fallbackStage;
  const r = (reason || '').toLowerCase();
  if (!r.trim()) return 'REJECTED_UNCLASSIFIED';

  if (/already open|duplicate|already holds/.test(r)) return 'DUPLICATE_EXISTING_POSITION';
  if (/cooldown|recently exited/.test(r)) return 'REJECTED_COOLDOWN';
  if (/entry pending|in flight|in-flight/.test(r)) return 'REJECTED_EXECUTION';
  if (/expired/.test(r)) return 'REJECTED_EXPIRED';
  if (/brain/.test(r)) return 'REJECTED_BRAIN';
  if (/discarded|signal lifecycle|lifecycle ineligible|lifecycle policy/.test(r)) return 'REJECTED_LIFECYCLE';
  if (/capacity|no slot|slots? (?:full|reached)|session quota|quota/.test(r)) return 'REJECTED_CAPACITY';
  if (/risk governor|portfolio risk|heat|concentration|greek|risk:/.test(r)) return 'REJECTED_RISK';
  if (/stale|future-dated|age/.test(r)) return 'REJECTED_STALE';
  if (/liquidity|insufficient.*depth|depth .*below|full-quantity|executable depth|spread|volume|illiquid/.test(r)) return 'REJECTED_LIQUIDITY';
  if (/outside us regular|market (?:session )?closed|not open|session closed|holiday/.test(r)) return 'MARKET_SESSION_CLOSED';
  if (/quote|ltp|last price|token|bid\/ask|open interest|\boi\b|two-sided/.test(r)) return 'REJECTED_QUOTE';
  if (/session timing|discovery window|closing rotation|session window/.test(r)) return 'REJECTED_POLICY';
  if (/policy|gate|filter mismatch|strategy filter|not qualified|data gate|combined shadow/.test(r)) return 'REJECTED_POLICY';
  if (/entry:|prepare|prep|execution|order/.test(r)) return 'REJECTED_EXECUTION';
  return 'REJECTED_UNCLASSIFIED';
}

/**
 * Builds a funnel from an explicit set of per-candidate dispositions. `scanned`
 * should equal the number of candidates produced this cycle; every one must appear
 * exactly once in `entries`. Stage counters are derived, never inferred from the
 * disposition alone.
 */
export function buildDispositionFunnel(input: {
  scanned: number;
  eligible: number;
  selected: number;
  attempted: number;
  entries: readonly DispositionEntry[];
}): DispositionFunnel {
  const byDisposition = emptyDispositionCounts();
  let opened = 0;
  for (const entry of input.entries) {
    byDisposition[entry.disposition] = (byDisposition[entry.disposition] || 0) + 1;
    if (entry.disposition === 'OPENED') opened += 1;
  }
  return {
    scanned: Math.max(0, input.scanned),
    eligible: Math.max(0, input.eligible),
    selected: Math.max(0, input.selected),
    attempted: Math.max(0, input.attempted),
    opened,
    byDisposition,
    rejections: input.entries
      .filter((e) => e.disposition !== 'OPENED')
      .slice(0, MAX_DISPOSITION_ENTRIES)
  };
}

/**
 * Invariant: every scanned candidate received exactly one terminal disposition.
 * `opened` must match the OPENED count and must not exceed `attempted`.
 */
export function dispositionFunnelReconcile(funnel: DispositionFunnel): boolean {
  const total = Object.values(funnel.byDisposition).reduce((a, b) => a + (b || 0), 0);
  return total === funnel.scanned
    && funnel.opened === (funnel.byDisposition['OPENED'] || 0)
    && funnel.opened <= funnel.attempted
    && funnel.attempted <= funnel.selected
    && funnel.selected <= funnel.eligible
    && funnel.eligible <= funnel.scanned;
}

/** Compact `scanned → eligible → selected → attempted → opened` line plus top blocks. */
export function formatDispositionFunnelLine(funnel: DispositionFunnel): string {
  const blocks = Object.entries(funnel.byDisposition)
    .filter(([d, n]) => n > 0 && d !== 'OPENED')
    .sort((a, b) => (b[1] as number) - (a[1] as number))
    .map(([d, n]) => `${d}:${n}`);
  return `scanned ${funnel.scanned} → eligible ${funnel.eligible} → selected ${funnel.selected} → attempted ${funnel.attempted} → opened ${funnel.opened}` +
    (blocks.length > 0 ? ` | blocked: ${blocks.slice(0, 8).join(' ')}` : '');
}
