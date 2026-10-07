import type { EmpiricalTradeOutcome } from '../src/utils/probabilityCalibrator';
import type { CounterfactualExitObservation, OpportunityReplayObservation } from '../src/utils/opportunityReplay';
import type { ExitPathRecord } from '../src/utils/exitPathAnalysis';
import type { TradeRiskBasis } from '../src/utils/counterfactualRiskBasis';
import { isTrustedLearningOutcome } from '../src/utils/shadowEvidence';

/** Adapt existing observed paths for read-only research; never synthesize ticks or fills. */
export function buildExitResearchInputs(outcomes: readonly EmpiricalTradeOutcome[], paths: readonly ExitPathRecord[]) {
  const trusted = new Map(outcomes.filter(isTrustedLearningOutcome).map((o) => [o.id, o]));
  const counterfactualExits: CounterfactualExitObservation[] = [];
  const replays: OpportunityReplayObservation[] = [];
  const riskBases: TradeRiskBasis[] = [];
  let excludedPaths = 0;
  for (const path of paths.slice(-300)) {
    const outcome = trusted.get(`srv-${path.id}`);
    const ticks = path.ticks.slice(0, 150).filter((t) => Number.isFinite(t.t) && t.t >= path.openedAtMs && Number.isFinite(t.p) && t.p > 0).sort((a, b) => a.t - b.t);
    const post = ticks.filter((t) => t.t > path.closedAtMs);
    if (path.quoteEvidenceVersion !== 'BROKER_OBSERVED_PATH_V1' || !outcome || outcome.symbol !== path.symbol || outcome.entryPrice !== path.entryPrice ||
      outcome.exitPrice !== path.exitPrice || outcome.evidenceProof?.direction !== path.direction ||
      !(path.closedAtMs > path.openedAtMs) || !post.length) { excludedPaths++; continue; }
    const sign = path.direction === 'BUY' ? 1 : -1;
    const postReturns = post.map((t) => sign * (t.p - path.exitPrice) / path.exitPrice * 100);
    counterfactualExits.push({
      id: `exit-path-${path.id}`, tradeId: path.id, symbol: path.symbol, strategyVersion: outcome.strategyVersion,
      direction: path.direction, quantity: outcome.quantity, actualEntryPrice: path.entryPrice,
      actualExitPrice: path.exitPrice, actualExitReason: path.exitReason, actualExitPnL: outcome.netPnlUSD,
      actualExitTimestampMs: path.closedAtMs, postExitPrices: post.map((t) => ({ timestampMs: t.t, price: t.p })),
      mfeAfterActualExitPct: Math.max(0, ...postReturns), maeAfterActualExitPct: Math.min(0, ...postReturns),
      tighterSlSimulatedPnL: Number.NaN, widerTargetSimulatedPnL: Number.NaN,
      optimalExitAssessment: 'Observed post-exit path; alternative P&L unavailable.', status: 'COMPLETED'
    });
    // The entry-edge consumer reads only these observed fields. Unmeasured
    // hypothetical exit/target/P&L fields are absent rather than fabricated.
    replays.push({ id: path.id, signalId: outcome.id, symbol: path.symbol,
      strategyVersion: outcome.strategyVersion, direction: path.direction,
      entryPrice: path.entryPrice, stopLoss: path.initialStopLossPrice, timestampMs: path.openedAtMs,
      observedTicks: ticks.map((t) => ({ timestampMs: t.t, price: t.p, pnlPct: sign * (t.p - path.entryPrice) / path.entryPrice * 100 })),
      status: 'COMPLETED'
    } as OpportunityReplayObservation);
    riskBases.push({ tradeId: path.id, symbol: path.symbol, direction: path.direction,
      entryPrice: path.entryPrice, initialStopLossPrice: path.initialStopLossPrice });
  }
  return { counterfactualExits, replays, riskBases, excludedPaths,
    status: counterfactualExits.length ? 'OBSERVED_PATHS' : 'INSUFFICIENT_PATH_EVIDENCE',
    researchOnly: true as const, mayAlterTrading: false as const };
}
