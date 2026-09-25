// src/utils/historicalExitPolicyStudy.ts
// READ-ONLY research: compare exit policies over historical bar paths.
//
// For a deterministic trend entry at each sampled bar, simulate the forward path
// under several exit policies and aggregate the R outcome. This gives MANY more
// exit samples than our own trades, so we can pick an exit rule worth validating
// on trusted Shadow before changing anything.
//
// RESEARCH ONLY: never feeds calibration, ranking, or evidence. Lookahead-safe:
// the entry decision uses only bars up to the entry bar; the exit only sees
// later bars.

import { evaluateCandleIndicators } from './technicalIndicators.js';
import type { CandleData } from '../types.js';

export type ExitPolicyName = 'FIXED_1R' | 'FIXED_2R' | 'TRAILING_ATR' | 'TIME_STOP';
export const HIST_EXIT_POLICIES: readonly ExitPolicyName[] = ['FIXED_1R', 'FIXED_2R', 'TRAILING_ATR', 'TIME_STOP'];

export interface ExitPolicyRow {
  policy: ExitPolicyName;
  n: number;
  stopCount: number;
  avgR: number;
  winRatePct: number;
  totalR: number;
}

export interface HistoricalExitStudyResult {
  symbol: string;
  entries: number;
  maxHoldBars: number;
  policies: ExitPolicyRow[];
  bestPolicy: ExitPolicyName | null;
  verdict: 'TRAILING_WOULD_HELP' | 'FIXED_TARGET_WOULD_HELP' | 'TIME_STOP_OK' | 'INSUFFICIENT';
}

export interface ExitStudyOptions {
  riskMult?: number;
  maxHoldBars?: number;
  step?: number;
  minWarmupBars?: number;
  trailingAtrMult?: number;
  seed?: number;
}

interface SimOutcome { r: number; stopped: boolean; }

function simulate(
  future: CandleData[],
  direction: 'LONG' | 'SHORT',
  entry: number,
  risk: number,
  policy: ExitPolicyName,
  maxHold: number,
  trailMult: number
): SimOutcome {
  const stopPrice = direction === 'LONG' ? entry - risk : entry + risk;
  let extreme = entry;
  let trailStop = stopPrice;
  const n = Math.min(future.length, maxHold);
  for (let j = 0; j < n; j++) {
    const b = future[j];
    // Conservative intrabar order: check the initial stop first.
    const hitStop = direction === 'LONG' ? b.low <= stopPrice : b.high >= stopPrice;
    if (hitStop) return { r: -1, stopped: true };

    if (policy === 'FIXED_1R') {
      const tgt = direction === 'LONG' ? entry + risk : entry - risk;
      if (direction === 'LONG' ? b.high >= tgt : b.low <= tgt) return { r: 1, stopped: false };
    } else if (policy === 'FIXED_2R') {
      const tgt = direction === 'LONG' ? entry + 2 * risk : entry - 2 * risk;
      if (direction === 'LONG' ? b.high >= tgt : b.low <= tgt) return { r: 2, stopped: false };
    } else if (policy === 'TRAILING_ATR') {
      const atrProxy = risk; // risk = ATR * riskMult; with riskMult=1, risk == ATR
      if (direction === 'LONG') {
        if (b.high > extreme) { extreme = b.high; trailStop = Math.max(trailStop, extreme - trailMult * atrProxy); }
        if (b.low <= trailStop) return { r: (trailStop - entry) / risk, stopped: true };
      } else {
        if (b.low < extreme) { extreme = b.low; trailStop = Math.min(trailStop, extreme + trailMult * atrProxy); }
        if (b.high >= trailStop) return { r: (entry - trailStop) / risk, stopped: true };
      }
    }
  }
  const last = future[n - 1] ?? future[future.length - 1];
  const price = last ? last.close : entry;
  return { r: direction === 'LONG' ? (price - entry) / risk : (entry - price) / risk, stopped: false };
}

export function runHistoricalExitStudy(
  symbol: string,
  bars: readonly CandleData[],
  opts: ExitStudyOptions = {}
): HistoricalExitStudyResult {
  const riskMult = Math.max(0.1, opts.riskMult ?? 1);
  const maxHold = Math.max(2, Math.min(60, opts.maxHoldBars ?? 12));
  const step = Math.max(1, opts.step ?? 5);
  const warmup = Math.max(25, opts.minWarmupBars ?? 30);
  const trailMult = Math.max(0.5, opts.trailingAtrMult ?? 3);

  const acc = new Map<ExitPolicyName, SimOutcome[]>(HIST_EXIT_POLICIES.map((p) => [p, []]));
  let entries = 0;

  for (let i = warmup; i < bars.length - maxHold - 1; i += step) {
    const ind = evaluateCandleIndicators(bars.slice(0, i + 1) as CandleData[]);
    if (ind.status !== 'VALID' || !ind.atr14 || ind.ema9 === undefined || ind.ema21 === undefined) continue;
    const direction: 'LONG' | 'SHORT' = ind.ema9 >= ind.ema21 ? 'LONG' : 'SHORT';
    const entry = bars[i].close;
    const risk = Math.max(0.01, ind.atr14 * riskMult);
    const future = bars.slice(i + 1, i + 1 + maxHold) as CandleData[];
    entries += 1;
    for (const p of HIST_EXIT_POLICIES) {
      acc.get(p)!.push(simulate(future, direction, entry, risk, p, maxHold, trailMult));
    }
  }

  const policies: ExitPolicyRow[] = HIST_EXIT_POLICIES.map((policy) => {
    const list = acc.get(policy)!;
    const rs = list.map((x) => x.r);
    const total = rs.reduce((a, b) => a + b, 0);
    return {
      policy,
      n: rs.length,
      stopCount: list.filter((x) => x.stopped).length,
      avgR: rs.length ? +(total / rs.length).toFixed(4) : 0,
      winRatePct: rs.length ? +((100 * rs.filter((v) => v > 0).length) / rs.length).toFixed(1) : 0,
      totalR: +total.toFixed(3)
    };
  });

  const tradable = policies.filter((p) => p.policy !== 'TIME_STOP');
  const best = [...tradable].sort((a, b) => b.avgR - a.avgR)[0] ?? null;
  const timeStop = policies.find((p) => p.policy === 'TIME_STOP')!;
  let verdict: HistoricalExitStudyResult['verdict'] = 'INSUFFICIENT';
  if (entries >= 30 && best) {
    if (best.avgR <= timeStop.avgR + 0.05) verdict = 'TIME_STOP_OK';
    else if (best.policy === 'TRAILING_ATR') verdict = 'TRAILING_WOULD_HELP';
    else verdict = 'FIXED_TARGET_WOULD_HELP';
  }
  return { symbol, entries, maxHoldBars: maxHold, policies, bestPolicy: best?.policy ?? null, verdict };
}
