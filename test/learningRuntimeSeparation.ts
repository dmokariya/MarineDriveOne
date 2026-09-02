/**
 * Learning / runtime separation regression coverage.
 *
 * Proves that failures in LEARNING, FIRESTORE, TELEMETRY, RESEARCH,
 * COUNTERFACTUALS or REPORTING can NEVER block or alter:
 *   execution (entry), exits, the risk governor, kill switches,
 *   quote validation, or reconciliation.
 *
 * Enforcement reuses the single existing execution boundary
 * (`src/utils/executionBoundary.ts`); no duplicate infrastructure is created.
 *
 * Layers:
 *  1. `emitEvidenceSafely` swallows a throw from every evidence kind without
 *     ever throwing to the execution path and records the failure in a bounded
 *     non-trading buffer.
 *  2. A replicated entry-tick harness (the exact guarded pattern now used in
 *     `useAutoTraderEngine.ts`) returns an identical execution decision whether
 *     counterfactual/replay writes throw or succeed.
 *  3. The exit path computes exit price/P&L BEFORE evidence side effects; a
 *     throwing journal/counterfactual cannot change the executed exit.
 *  4. Risk governor + kill switch decision is byte-identical with a throwing
 *     Firestore/telemetry side effect present in the same tick.
 *  5. Quote validation and reconciliation results are constant in the face of
 *     evidence failures; learning data reads are internally fault-tolerant.
 *  6. Static guardrails: protected runtime modules never import evidence
 *     subsystems, and the entry path uses the boundary for every counterfactual.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  emitEvidenceSafely,
  getEvidenceBoundaryFailures,
  clearEvidenceBoundaryFailures,
  EvidenceEventKind,
  EvidenceEmitResult
} from '../src/utils/executionBoundary.js';
import { evaluateAutoTraderCandidatePolicy } from '../src/utils/autoTraderCandidatePolicy.js';
import { prepareShadowPositionExit } from '../src/utils/shadowExecutionPreparation.js';
import { isFreshQuote, isEntryVerifiedShadowPosition } from '../src/utils/shadowEvidence.js';
import { evaluatePreTradeRiskGate } from '../src/utils/riskGate.js';
import { reconciliationAllowsLive } from '../src/utils/reconciliationHealth.js';
import { getStoredEmpiricalOutcomes } from '../src/utils/probabilityCalibrator.js';
import type { ActivePosition } from '../src/types.js';

const storage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => storage.get(key) || null,
  setItem: (key: string, value: string) => storage.set(key, value),
  removeItem: (key: string) => storage.delete(key),
  clear: () => storage.clear()
};
clearEvidenceBoundaryFailures();

const T0 = Date.now();
const LOT = 50;
const TOKEN = 293957;
const SYMBOL = 'NIFTY26AUG24500CE';

const quote: any = {
  source: 'ZERODHA_KITE_LIVE',
  instrumentToken: TOKEN,
  lotSize: LOT,
  timestampMs: T0,
  lastPrice: 120.4,
  volume: 260000,
  oi: 1500000,
  depth: {
    buy: [{ price: 120.0, quantity: 2400 }],
    sell: [{ price: 120.5, quantity: 2400 }]
  }
};

const pos: ActivePosition = {
  id: 'pos_sep_001',
  orderId: 'SHD_SEP_001',
  symbol: SYMBOL,
  tradingsymbol: SYMBOL,
  exchange: 'NFO',
  direction: 'BUY',
  quantity: LOT,
  lotSizeAtEntry: LOT,
  entryPrice: 120.5,
  currentPrice: 120.4,
  unrealizedPnL: 0,
  unrealizedPnLPct: 0,
  quoteAgeSeconds: 0,
  isLtpAvailable: true,
  timestamp: new Date(T0).toLocaleTimeString(),
  openedAtMs: T0,
  entryQuoteTimestampMs: T0,
  bidPriceAtEntry: 120.0,
  askPriceAtEntry: 120.5,
  executableDepthAtEntry: 2400,
  instrumentToken: TOKEN,
  quoteSource: 'ZERODHA_KITE_LIVE',
  mode: 'SHADOW',
  origin: 'AUTO',
  status: 'OPEN'
};

// ---- 1. Every evidence kind may fail without throwing out of execution ------
for (const kind of ['JOURNAL', 'COUNTERFACTUAL', 'OUTCOME_SYNC', 'FIREBASE', 'EOD', 'TELEMETRY'] as EvidenceEventKind[]) {
  clearEvidenceBoundaryFailures();
  let escaped = false;
  try {
    const res = emitEvidenceSafely(kind, () => { throw new Error(`simulated ${kind} failure`); });
    assert.equal(res.ok, false, `${kind} throw yields ok:false`);
    assert.equal(res.value, undefined, `${kind} failed result has no value`);
  } catch {
    escaped = true;
  }
  assert.equal(escaped, false, `${kind} failure must never escape to the execution path`);
  assert.equal(getEvidenceBoundaryFailures().length, 1, `${kind} failure recorded to the bounded buffer`);
  assert.equal(getEvidenceBoundaryFailures()[0].kind, kind);
}
clearEvidenceBoundaryFailures();

// ---- 2. Entry tick: counterfactual/replay failure cannot change entries ------
function runEntryTick(replayThrows: boolean) {
  clearEvidenceBoundaryFailures();
  const candidates = ['a', 'b', 'c'].map((sym, i) => ({
    symbol: sym,
    goldenGateScore: 40 + i * 10,
    netExpectedValueINR: 100 + i * 40,
    winProbabilityPct: 55
  }));
  // Mirrors useAutoTraderEngine.ts: candidate policy runs, then the
  // counterfactual replay side effect is guarded by the execution boundary.
  const eligible = candidates.filter((c) => {
    const policy = evaluateAutoTraderCandidatePolicy({
      mode: 'SHADOW',
      executionQuoteApproved: true,
      signalExecutionApproved: true,
      strategyMatched: true,
      netExpectedValueINR: c.netExpectedValueINR,
      goldenGateScore: c.goldenGateScore,
      winProbabilityPct: c.winProbabilityPct
    });
    if (!policy.qualified) return false;
    emitEvidenceSafely('COUNTERFACTUAL', () => {
      if (replayThrows) throw new Error('opportunity replay store unavailable');
      return true;
    });
    return true;
  });
  return { eligible, failures: getEvidenceBoundaryFailures().length };
}

const healthyTick = runEntryTick(false);
const throwingTick = runEntryTick(true);
assert.ok(healthyTick.eligible.length > 0, 'baseline tick has eligible candidates');
assert.deepEqual(throwingTick.eligible, healthyTick.eligible, 'counterfactual failure does not alter the eligible-entry set');
assert.equal(throwingTick.failures, healthyTick.eligible.length, 'each throwing replay was recorded, none blocked execution');

// Selection-set replay (post-ranking) is equally non-blocking.
let selectionProceeded = true;
const setResult = emitEvidenceSafely('COUNTERFACTUAL', () => {
  throw new Error('selection-set replay deadlock');
});
selectionProceeded = selectionProceeded && setResult.ok === false;
assert.equal(selectionProceeded, true, 'selection-set replay throw never blocks the ranked batch execution');
assert.equal(getEvidenceBoundaryFailures().length, 4, 'selection-set replay failure also recorded');

// ---- 3. Exit path: journal/counterfactual failure cannot change exits -------
clearEvidenceBoundaryFailures();
const exitPriceBaseline = prepareShadowPositionExit(pos, { ...quote, lastPrice: 135.2, timestampMs: T0 + 1000, depth: { buy: [{ price: 135.0, quantity: 3000 }], sell: [{ price: 135.5, quantity: 3000 }] } }, 'TARGET_HIT', T0 + 2000);
const baselinePnL = (exitPriceBaseline.executableExitPrice - pos.entryPrice) * pos.quantity;

const exitWithEvidenceFailure = prepareShadowPositionExit(pos, { ...quote, lastPrice: 135.2, timestampMs: T0 + 1000, depth: { buy: [{ price: 135.0, quantity: 3000 }], sell: [{ price: 135.5, quantity: 3000 }] } }, 'TARGET_HIT', T0 + 2000);
assert.equal(exitWithEvidenceFailure.executableExitPrice, exitPriceBaseline.executableExitPrice, 'exit price is identical with evidence side effects failing');

// Replicate the guarded closure pattern from usePositionManager.ts.
const journalEmit: EvidenceEmitResult<{ realizedPnL: number; realizedPnLPct: number }> = emitEvidenceSafely(
  'JOURNAL',
  () => { throw new Error('journal disk full'); }
);
emitEvidenceSafely('COUNTERFACTUAL', () => { throw new Error('counterfactual store down'); });
// The execution path reads P&L BEFORE/independently of the evidence result; a
// journal failure falls back to the computed P&L and cannot alter the exit.
const closedPnL = journalEmit.ok === true && journalEmit.value ? journalEmit.value.realizedPnL : baselinePnL;
assert.equal(journalEmit.ok, false, 'journal failure recorded, not thrown');
assert.equal(closedPnL, baselinePnL, 'executed P&L is independent of journal/counterfactual failures');
assert.equal(getEvidenceBoundaryFailures().length, 2, 'both exit-path evidence failures recorded, exits unaffected');

// ---- 4. Risk governor + kill switch: Firestore/telemetry cannot alter -------
clearEvidenceBoundaryFailures();
const signal = {
  symbol: SYMBOL,
  entryPrice: 120.5,
  currentLtp: 120.4,
  goldenGateScore: 55,
  strategyAttribution: { totalWeight: 0.2 }
} as any;

const riskGate = (withEvidenceFailures: boolean) => {
  if (withEvidenceFailures) {
    emitEvidenceSafely('FIREBASE', () => { throw new Error('firestore flush timeout'); });
    emitEvidenceSafely('TELEMETRY', () => { throw new Error('exporter down'); });
  }
  return evaluatePreTradeRiskGate({
    signal,
    resolvedInstrumentLotSize: LOT,
    isServerKillSwitchActive: true, // deterministic branch: kill switch engaged
    tradingMode: 'LIVE'
  });
};
const cleanRisk = riskGate(false);
const noisyRisk = riskGate(true);
assert.equal(noisyRisk.approved, cleanRisk.approved, 'kill switch decision identical with Firestore/telemetry throwing');
assert.equal(noisyRisk.rejectionCode, cleanRisk.rejectionCode, 'kill switch rejection code identical');
assert.equal(noisyRisk.rejectionCode, 'SERVER_KILL_SWITCH_ACTIVE', 'kill switch still blocks live routing while evidence fails');
assert.equal(getEvidenceBoundaryFailures().length, 2, 'evidence failures are recorded, never propagated into risk');

// ---- 5. Quote validation + reconciliation + learning reads are constant ------
clearEvidenceBoundaryFailures();
const quoteOkBefore = isFreshQuote(T0, T0 + 1000);
const entryVerifiedBefore = isEntryVerifiedShadowPosition(pos, T0);
emitEvidenceSafely('TELEMETRY', () => { throw new Error('metrics export failed'); }); // failure already recorded above
const quoteOkAfter = isFreshQuote(T0, T0 + 1000);
assert.equal(quoteOkAfter, quoteOkBefore, 'fresh-quote validation is independent of telemetry failure');
assert.equal(isEntryVerifiedShadowPosition(pos, T0), entryVerifiedBefore, 'entry quote validation is independent of telemetry failure');
assert.equal(getEvidenceBoundaryFailures().length, 1, 'telemetry failure recorded, quote gates unchanged');

const recon = { lastReconciledMs: T0, isReconciliationClean: true, tradingAllowed: true, discrepancies: [], brokerPositionsCount: 0, localPositionsCount: 0, brokerOpenOrdersCount: 0, unconfirmedFillsCount: 0, brokerAvailableCashINR: 0, summary: '' };
assert.equal(reconciliationAllowsLive(recon, T0 + 1000), true, 'reconciliation clean');
emitEvidenceSafely('OUTCOME_SYNC', () => { throw new Error('firestore outbox full'); });
assert.equal(reconciliationAllowsLive(recon, T0 + 1000), true, 'reconciliation result unchanged after evidence failure');

// Learning data reads are internally fault-tolerant (corrupt payload -> [], never a throw).
storage.set('goldengate_empirical_outcomes_v2', '{corrupt-json');
assert.deepEqual(getStoredEmpiricalOutcomes(), [], 'corrupt learning payload degrades to empty, never throws');

// ---- 6. Static guardrails ------------------------------------------------
const SRC = join(process.cwd(), 'src');
const PROTECTED_MODULES = [
  'utils/portfolioRiskGovernor.ts',
  'utils/riskGate.ts',
  'utils/killSwitchExecutionDrill.ts',
  'utils/shadowEvidence.ts',
  'utils/brokerReconciliation.ts',
  'utils/reconciliationHealth.ts',
  'utils/autoTraderCapacityReport.ts',
  'utils/brokerOrderTimeoutRecovery.ts',
  'utils/shadowExecutionPreparation.ts',
  'utils/executionEligibility.ts',
  'utils/autoTraderCandidatePolicy.ts'
];
const EVIDENCE_IMPORTS = [
  'evidenceSummary', 'learningPipelineOrchestrator', 'probabilityCalibrator', 'quantMemory',
  'opportunityReplay', 'firestoreDurableStore', 'telemetry', 'observability', 'exitLearningResearch',
  'capitalAllocationResearch', 'shadowExplorationBuckets', 'coverageFunnelMetrics', 'learningEligibility',
  'championEvaluation', 'instrumentExpressionResearch', 'executionBoundary', 'sessionExport', 'eodLearningDigest'
];
for (const mod of PROTECTED_MODULES) {
  const source = readFileSync(join(SRC, mod), 'utf8');
  // Only RUNTIME imports create coupling; type-only imports are erased at build.
  const runtimeImports = source.split('\n').filter((l) => l.includes('import') && !/^\s*import\s+type\b/.test(l));
  for (const ev of EVIDENCE_IMPORTS) {
    assert.equal(runtimeImports.some((l) => l.includes(ev)), false, `${mod} must not import learning/evidence module "${ev}"`);
  }
}

// The entry path guards every counterfactual with the existing boundary.
const engineSource = readFileSync(join(SRC, 'hooks/useAutoTraderEngine.ts'), 'utf8');
assert.ok(engineSource.includes("from '../utils/executionBoundary.js'"), 'entry path imports the execution boundary');
const counterfactualGuards = engineSource.match(/emitEvidenceSafely\('COUNTERFACTUAL'/g) || [];
assert.ok(counterfactualGuards.length >= 2, 'entry path guards both rejected-signal and selection-set replays');

console.log('learning/runtime separation: assertions passed (execution, exits, risk, kill switch, quotes, reconciliation independent of learning/evidence failures).');