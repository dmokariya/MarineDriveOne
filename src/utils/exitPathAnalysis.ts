// src/utils/exitPathAnalysis.ts
// READ-ONLY exit-policy counterfactual analysis (Phase 1 of the exit work).
//
// Consumes full entry→post-exit tick PATHS and compares the canonical exit
// policies (FIXED_1R, FIXED_2R, TRAILING_ATR) against what we actually did.
// Because it uses the real path (not just MFE/MAE), the result is a genuine
// counterfactual rather than an optimistic ceiling.
//
// PURE + observational. Never changes exits, stops, targets, or risk.

import {
  evaluateCounterfactualExitBenchmarks,
  riskPerUnit,
  type BenchmarkTick,
  type BenchmarkRiskBasis
} from './counterfactualExitBenchmarks.js';

export interface ExitPathTick {
  /** epoch ms */
  t: number;
  /** price */
  p: number;
}

export interface ExitPathRecord {
  quoteEvidenceVersion?: 'BROKER_OBSERVED_PATH_V1';
  id: string;
  symbol: string;
  direction: 'BUY' | 'SELL';
  entryPrice: number;
  initialStopLossPrice: number;
  atr?: number;
  openedAtMs: number;
  closedAtMs: number;
  exitPrice: number;
  exitReason: string;
  /** Chronological ticks from entry through the post-exit horizon. */
  ticks: ExitPathTick[];
}

export type ExitPolicyName = 'ACTUAL' | 'FIXED_1R' | 'FIXED_2R' | 'TRAILING_ATR' | 'HOLD_TO_HORIZON';

export interface ExitPolicyOutcome {
  policy: ExitPolicyName;
  n: number;
  reachedCount: number;
  avgR: number;
  totalR: number;
  winRatePct: number;
}

export interface ExitPolicyComparison {
  n: number;
  policies: ExitPolicyOutcome[];
  bestPolicy: ExitPolicyName | null;
  verdict: 'TRAILING_WOULD_HELP' | 'FIXED_TARGET_WOULD_HELP' | 'CURRENT_EXIT_OK' | 'INSUFFICIENT';
}

function directionAwareR(price: number, entry: number, direction: 'BUY' | 'SELL', r: number): number {
  const delta = direction === 'BUY' ? price - entry : entry - price;
  return delta / r;
}

function actualR(rec: ExitPathRecord): number | null {
  const r = riskPerUnit(rec);
  if (r === null) return null;
  return directionAwareR(rec.exitPrice, rec.entryPrice, rec.direction, r);
}

function lastTickR(rec: ExitPathRecord): number | null {
  const r = riskPerUnit(rec);
  if (r === null || rec.ticks.length === 0) return null;
  const last = rec.ticks[rec.ticks.length - 1];
  return directionAwareR(last.p, rec.entryPrice, rec.direction, r);
}

function aggregate(policy: ExitPolicyName, rs: readonly (number | null)[], reached: readonly boolean[]): ExitPolicyOutcome {
  const valid = rs.filter((v): v is number => v !== null);
  const total = valid.reduce((a, b) => a + b, 0);
  return {
    policy,
    n: valid.length,
    reachedCount: reached.filter(Boolean).length,
    avgR: valid.length ? +(total / valid.length).toFixed(4) : 0,
    totalR: +total.toFixed(3),
    winRatePct: valid.length ? +((100 * valid.filter((v) => v > 0).length) / valid.length).toFixed(1) : 0
  };
}

/**
 * Compare canonical exit policies over the full path. When a benchmark target
 * is never reached, fall back to holding to the horizon (last tick R) so every
 * policy is scored on the same trades.
 */
export function compareExitPolicies(records: readonly ExitPathRecord[]): ExitPolicyComparison {
  if (records.length === 0) {
    return { n: 0, policies: [], bestPolicy: null, verdict: 'INSUFFICIENT' };
  }
  const actual: (number | null)[] = [];
  const hold: (number | null)[] = [];
  const f1: (number | null)[] = [];
  const f2: (number | null)[] = [];
  const tr: (number | null)[] = [];
  const f1Reached: boolean[] = [];
  const f2Reached: boolean[] = [];
  const trReached: boolean[] = [];
  const actualWin: boolean[] = [];

  for (const rec of records) {
    const r = riskPerUnit(rec);
    const a = actualR(rec);
    actual.push(a);
    actualWin.push(a !== null && a > 0);
    hold.push(lastTickR(rec));

    if (r === null) {
      f1.push(null); f2.push(null); tr.push(null);
      f1Reached.push(false); f2Reached.push(false); trReached.push(false);
      continue;
    }
    const basis: BenchmarkRiskBasis = {
      entryPrice: rec.entryPrice,
      direction: rec.direction,
      initialStopLossPrice: rec.initialStopLossPrice,
      atr: rec.atr
    };
    const ticks: BenchmarkTick[] = rec.ticks.map((t) => ({ timestampMs: t.t, price: t.p }));
    const set = evaluateCounterfactualExitBenchmarks(basis, ticks);
    const holdR = lastTickR(rec);
    f1.push(set.fixed1R.reached ? set.fixed1R.simulatedR : holdR);
    f2.push(set.fixed2R.reached ? set.fixed2R.simulatedR : holdR);
    tr.push(set.trailingAtr.reached ? set.trailingAtr.simulatedR : holdR);
    f1Reached.push(set.fixed1R.reached);
    f2Reached.push(set.fixed2R.reached);
    trReached.push(set.trailingAtr.reached);
  }

  const policies: ExitPolicyOutcome[] = [
    aggregate('ACTUAL', actual, actualWin),
    aggregate('HOLD_TO_HORIZON', hold, hold.map(() => true)),
    aggregate('FIXED_1R', f1, f1Reached),
    aggregate('FIXED_2R', f2, f2Reached),
    aggregate('TRAILING_ATR', tr, trReached)
  ];
  const candidates = policies.filter((p) => p.policy !== 'ACTUAL' && p.policy !== 'HOLD_TO_HORIZON');
  const best = [...candidates].sort((a, b) => b.avgR - a.avgR)[0] ?? null;
  const actualAvg = policies.find((p) => p.policy === 'ACTUAL')!.avgR;

  let verdict: ExitPolicyComparison['verdict'] = 'INSUFFICIENT';
  if (records.length < 10) verdict = 'INSUFFICIENT';
  else if (!best) verdict = 'INSUFFICIENT';
  else if (best.avgR <= actualAvg + 0.05) verdict = 'CURRENT_EXIT_OK';
  else if (best.policy === 'TRAILING_ATR') verdict = 'TRAILING_WOULD_HELP';
  else verdict = 'FIXED_TARGET_WOULD_HELP';

  return { n: records.length, policies, bestPolicy: best?.policy ?? null, verdict };
}
