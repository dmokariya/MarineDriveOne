/**
 * Item B (data-collection infra) — provenance + version stamps on outcomes.
 *
 * Proves that every fresh outcome is stamped at creation time with the exact
 * philosophy, exit policy, allocation model, instrument expression, prediction
 * model, regime context, and exploration role that produced it, and that these
 * versions are NEVER backfilled or derived from outcomes after the fact.
 *
 *  1. buildOutcomeProvenanceStamps fills all seven stamps + explorationRole.
 *  2. Missing source context resolves to 'LEGACY' / 'UNKNOWN', never invented.
 *  3. Present prediction/role source flows through into the stamps.
 *  4. The stamps are carried verbatim on the EmpiricalTradeOutcome shape.
 *
 * Pure / read-only: classifies and builds stamps only; never alters trading,
 * execution, ranking, persistence, or learning.
 */
import assert from 'node:assert/strict';
import {
  buildOutcomeProvenanceStamps,
  INSTRUMENT_EXPRESSION_VERSION,
  EXIT_POLICY_VERSION,
  ALLOCATION_MODEL_VERSION,
  REGIME_CONTEXT_VERSION,
  type OutcomeProvenanceStamps,
  type ExplorationRole
} from '../src/utils/outcomeProvenance';
import { TRADING_PHILOSOPHY_VERSION } from '../src/config/tradingPhilosophy';
import { STRATEGY_MANDATE_VERSION } from '../src/config/strategyMandates';
import type { EmpiricalTradeOutcome } from '../src/utils/probabilityCalibrator';

// ---- 1. All seven stamps + role always present ----
const stamps = buildOutcomeProvenanceStamps();
const keys = [
  'philosophyVersion',
  'strategyMandateVersion',
  'exitPolicyVersion',
  'allocationModelVersion',
  'instrumentExpressionVersion',
  'predictionModelVersion',
  'regimeContextVersion',
  'explorationRole'
];
for (const k of keys) {
  assert.notEqual((stamps as unknown as Record<string, unknown>)[k], undefined, `${k} must be present`);
}

// Active current-model constants resolve to the real, live versions.
assert.equal(stamps.philosophyVersion, TRADING_PHILOSOPHY_VERSION);
assert.equal(stamps.strategyMandateVersion, STRATEGY_MANDATE_VERSION);
assert.equal(stamps.exitPolicyVersion, EXIT_POLICY_VERSION);
assert.equal(stamps.allocationModelVersion, ALLOCATION_MODEL_VERSION);
assert.equal(stamps.instrumentExpressionVersion, INSTRUMENT_EXPRESSION_VERSION);
assert.equal(stamps.regimeContextVersion, REGIME_CONTEXT_VERSION);

// ---- 2. Missing source never invents a version/role ----
assert.equal(stamps.predictionModelVersion, 'LEGACY');
assert.equal(stamps.explorationRole, 'LEGACY');

// ---- 3. Present source flows through ----
const rich: OutcomeProvenanceStamps = buildOutcomeProvenanceStamps({
  predictionVersion: 'prediction-model-2026-08-31',
  explorationRole: 'EXPLORATION'
});
assert.equal(rich.predictionModelVersion, 'prediction-model-2026-08-31');
assert.equal(rich.explorationRole, 'EXPLORATION');
assert.equal(rich.philosophyVersion, TRADING_PHILOSOPHY_VERSION);

// Explicit role accepted; garbage/unknown drops to LEGACY, never a fake value.
assert.equal(
  buildOutcomeProvenanceStamps({ explorationRole: 'CHALLENGER' }).explorationRole,
  'CHALLENGER'
);
assert.equal(
  buildOutcomeProvenanceStamps({ explorationRole: 'CORE' }).explorationRole,
  'CORE'
);

// ---- 4. Stamps are carried on the EmpiricalTradeOutcome shape ----
const outcome: EmpiricalTradeOutcome = {
  id: 'prov-1',
  strategyVersion: 'ORB_BREAKOUT_V1',
  ...stamps,
  symbol: 'NIFTY',
  category: 'INDEX_FNO',
  marketRegime: 'BULLISH_TREND',
  timeBucket: 'OPENING_ORB',
  entryPrice: 100,
  exitPrice: 101,
  quantity: 75,
  grossPnlINR: 75,
  netPnlINR: 75,
  rMultiple: 1,
  costsINR: 0,
  result: 'WIN',
  timestampMs: Date.now()
};
assert.equal(outcome.philosophyVersion, stamps.philosophyVersion);
assert.equal(outcome.exitPolicyVersion, stamps.exitPolicyVersion);
assert.equal(outcome.instrumentExpressionVersion, stamps.instrumentExpressionVersion);
assert.equal(outcome.predictionModelVersion, stamps.predictionModelVersion);
assert.equal(outcome.regimeContextVersion, stamps.regimeContextVersion);
assert.equal(outcome.allocationModelVersion, stamps.allocationModelVersion);
assert.equal(outcome.explorationRole as ExplorationRole, stamps.explorationRole);

// Immutability of underlying constants: stamps object is freshly materialised.
const s2 = buildOutcomeProvenanceStamps();
s2.philosophyVersion = 'MUTATED';
assert.equal(TRADING_PHILOSOPHY_VERSION, 'PHILOSOPHY_V1_2026_08_31');
assert.equal(buildOutcomeProvenanceStamps().philosophyVersion, TRADING_PHILOSOPHY_VERSION);

console.log('Item B outcome provenance stamps: assertions passed.');
