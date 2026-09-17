// src/utils/entryExitReplay.ts
// GGMD-23/046: sampled alternative-exit-policy research (research-only).
//
// Replays three candidate exit policies over POST-ENTRY observed price samples
// to estimate what each policy would have realized, without ever changing a live
// exit. Inputs are genuine observed prices supplied by the caller; missing
// samples simply yield a null result (never fabricated). US-native: costs are
// intentionally NOT re-embedded here (costs are a separate concern); the caller
// may apply usTransactionCosts when reporting.
//
// mayAlterTrading is always false — this module never feeds live exits or sizing.

export type ExitPolicy = 'FIXED_1R' | 'PARTIAL_1R_RUNNER' | 'TRAIL_1R';

export interface ReplaySample {
  timestampMs: number;
  /** Executable observed price (bid for a SELL-side exit, ask for BUY). */
  price: number;
}

export interface ReplayTrade {
  tradeId: string;
  direction: 'BUY' | 'SELL';
  entryPrice: number;
  /** Initial risk in price units (|entry − stop|). Must be > 0. */
  initialRisk: number;
  /** Post-entry observed samples, ordered ascending by timestamp. */
  samples: ReplaySample[];
}

export interface PolicyReplayResult {
  policy: ExitPolicy;
  exitPrice: number | null;
  realizedR: number | null;
  holdingSamples: number;
  triggered: boolean;
  reason: string;
}

export interface ReplayComparison {
  tradeId: string;
  results: Record<ExitPolicy, PolicyReplayResult>;
  researchOnly: true;
  mayAlterTrading: false;
}

function progressR(direction: 'BUY' | 'SELL', price: number, entry: number, risk: number): number {
  return direction === 'BUY' ? (price - entry) / risk : (entry - price) / risk;
}

function replayFixed1R(trade: ReplayTrade): PolicyReplayResult {
  const { samples, entryPrice, initialRisk } = trade;
  for (let i = 0; i < samples.length; i += 1) {
    const r = progressR(trade.direction, samples[i].price, entryPrice, initialRisk);
    if (r >= 1) return { policy: 'FIXED_1R', exitPrice: samples[i].price, realizedR: 1, holdingSamples: i + 1, triggered: true, reason: 'Target +1R reached.' };
    if (r <= -1) return { policy: 'FIXED_1R', exitPrice: samples[i].price, realizedR: -1, holdingSamples: i + 1, triggered: true, reason: 'Stop −1R hit.' };
  }
  return { policy: 'FIXED_1R', exitPrice: null, realizedR: null, holdingSamples: samples.length, triggered: false, reason: 'Neither target nor stop reached in samples.' };
}

function replayTrail1R(trade: ReplayTrade): PolicyReplayResult {
  const { samples, entryPrice, initialRisk } = trade;
  let peakR = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const r = progressR(trade.direction, samples[i].price, entryPrice, initialRisk);
    peakR = Math.max(peakR, r);
    // Trail stop 1R behind the running peak; exit when price retreats to it.
    if (peakR >= 1 && r <= peakR - 1) {
      return { policy: 'TRAIL_1R', exitPrice: samples[i].price, realizedR: +(peakR - 1).toFixed(3), holdingSamples: i + 1, triggered: true, reason: 'Trail stop (peak−1R) hit.' };
    }
  }
  return { policy: 'TRAIL_1R', exitPrice: null, realizedR: null, holdingSamples: samples.length, triggered: false, reason: 'Trail never triggered in samples.' };
}

function replayPartial1RRunner(trade: ReplayTrade): PolicyReplayResult {
  const { samples, entryPrice, initialRisk } = trade;
  let halfTaken = false;
  let peakR = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const r = progressR(trade.direction, samples[i].price, entryPrice, initialRisk);
    peakR = Math.max(peakR, r);
    if (!halfTaken && r >= 1) halfTaken = true; // bank half at +1R
    if (halfTaken && r <= peakR - 1) {
      // Remainder trails 1R behind peak.
      const runnerR = +(peakR - 1).toFixed(3);
      const realizedR = +((0.5 * 1) + (0.5 * runnerR)).toFixed(3);
      return { policy: 'PARTIAL_1R_RUNNER', exitPrice: samples[i].price, realizedR, holdingSamples: i + 1, triggered: true, reason: 'Half banked at +1R, runner trail hit.' };
    }
  }
  if (halfTaken) {
    return { policy: 'PARTIAL_1R_RUNNER', exitPrice: null, realizedR: 0.5, holdingSamples: samples.length, triggered: true, reason: 'Half banked at +1R; runner still open at last sample.' };
  }
  return { policy: 'PARTIAL_1R_RUNNER', exitPrice: null, realizedR: null, holdingSamples: samples.length, triggered: false, reason: 'Target +1R never reached; no half banked.' };
}

export function replayExitPolicy(trade: ReplayTrade, policy: ExitPolicy): PolicyReplayResult {
  if (!Number.isFinite(trade.initialRisk) || trade.initialRisk <= 0) {
    return { policy, exitPrice: null, realizedR: null, holdingSamples: 0, triggered: false, reason: 'Invalid initial risk.' };
  }
  if (!Number.isFinite(trade.entryPrice)) {
    return { policy, exitPrice: null, realizedR: null, holdingSamples: 0, triggered: false, reason: 'Invalid entry price.' };
  }
  switch (policy) {
    case 'FIXED_1R': return replayFixed1R(trade);
    case 'TRAIL_1R': return replayTrail1R(trade);
    case 'PARTIAL_1R_RUNNER': return replayPartial1RRunner(trade);
  }
}

export function compareExitPolicies(trade: ReplayTrade): ReplayComparison {
  return {
    tradeId: trade.tradeId,
    results: {
      FIXED_1R: replayExitPolicy(trade, 'FIXED_1R'),
      PARTIAL_1R_RUNNER: replayExitPolicy(trade, 'PARTIAL_1R_RUNNER'),
      TRAIL_1R: replayExitPolicy(trade, 'TRAIL_1R')
    },
    researchOnly: true,
    mayAlterTrading: false
  };
}
