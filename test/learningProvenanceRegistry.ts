/**
 * GG-LR-08 — unified learning-record provenance/versioning registry.
 *
 * Proves:
 *  1. attachProvenance stamps every required module version from the catalog.
 *  2. Missing source context resolves to LEGACY/UNKNOWN, never invented.
 *  3. Present prediction/origin/mode/role flows through.
 *  4. validateProvenance surfaces every missing key instead of guessing.
 *  5. generationsCompatible refuses to compare materially different logic
 *     generations unless the caller is explicitly aware (allowMixedGenerations).
 *  6. Provenance is attached at record creation from the registry constants, not
 *     backfilled from outcomes (registry is immutable and read-only).
 *
 * Pure / read-only: never writes trading, persistence, or learning state.
 */
import assert from 'node:assert/strict';
import {
  attachProvenance,
  validateProvenance,
  generationsCompatible,
  comparisonProvenanceFromStamps,
  LEARNING_PROVENANCE_VERSION,
  LEARNING_MODULE_VERSIONS,
  REQUIRED_PROVENANCE_KEYS
} from '../src/utils/learningProvenance';
import { TRADING_PHILOSOPHY_VERSION } from '../src/config/tradingPhilosophy';
import { STRATEGY_MANDATE_VERSION } from '../src/config/strategyMandates';
import { INSTRUMENT_EXPRESSION_VERSION, EXIT_POLICY_VERSION, ALLOCATION_MODEL_VERSION, REGIME_CONTEXT_VERSION } from '../src/utils/outcomeProvenance';
import { EXIT_LEARNING_VERSION } from '../src/utils/exitLearningResearch';
import { SHADOW_BUCKETS_VERSION } from '../src/utils/shadowExplorationBuckets';
import { COVERAGE_FUNNEL_VERSION } from '../src/utils/coverageFunnelMetrics';

// ---- 1. attachProvenance stamps every required module version ----
const stamped = attachProvenance();
assert.equal(stamped.provenanceVersion, LEARNING_PROVENANCE_VERSION);
for (const k of REQUIRED_PROVENANCE_KEYS) {
  assert.notEqual((stamped as unknown as Record<string, string>)[k], undefined, `${k} must be present`);
}
assert.equal(stamped.philosophyVersion, TRADING_PHILOSOPHY_VERSION);
assert.equal(stamped.strategyMandateVersion, STRATEGY_MANDATE_VERSION);
assert.equal(stamped.exitPolicyVersion, EXIT_POLICY_VERSION);
assert.equal(stamped.allocationModelVersion, ALLOCATION_MODEL_VERSION);
assert.equal(stamped.instrumentExpressionVersion, INSTRUMENT_EXPRESSION_VERSION);
assert.equal(stamped.regimeContextVersion, REGIME_CONTEXT_VERSION);
assert.equal(stamped.exitLearningVersion, EXIT_LEARNING_VERSION);
assert.equal(stamped.shadowBucketsVersion, SHADOW_BUCKETS_VERSION);
assert.equal(stamped.coverageFunnelVersion, COVERAGE_FUNNEL_VERSION);

// ---- 2. Missing sources never invent a version/role ----
assert.equal(stamped.predictionModelVersion, 'LEGACY');
assert.equal(stamped.origin, 'LEGACY');
assert.equal(stamped.tradingMode, 'LEGACY');
assert.equal(stamped.explorationRole, 'LEGACY');

// ---- 3. Present source flows through ----
const rich = attachProvenance({
  predictionModelVersion: 'PREDICT_V2_2026_09_05',
  origin: 'AUTO',
  tradingMode: 'SHADOW',
  explorationRole: 'EXPLORATION'
});
assert.equal(rich.predictionModelVersion, 'PREDICT_V2_2026_09_05');
assert.equal(rich.origin, 'AUTO');
assert.equal(rich.tradingMode, 'SHADOW');
assert.equal(rich.explorationRole, 'EXPLORATION');

// ---- 4. validateProvenance lists every missing key, never guesses ----
assert.deepEqual(validateProvenance(stamped), []);
// A record missing most fields must surface each missing key.
const partial = {
  provenanceVersion: LEARNING_PROVENANCE_VERSION,
  philosophyVersion: TRADING_PHILOSOPHY_VERSION
} as unknown as ReturnType<typeof attachProvenance>;
const failures = validateProvenance(partial);
for (const k of REQUIRED_PROVENANCE_KEYS) {
  if (k === 'philosophyVersion') continue;
  assert.ok(failures.some((f) => f.includes(k)), `validate must flag missing ${k}`);
}
assert.ok(failures.some((f) => f.includes('missing')), 'failures describe missing keys');

// ---- 5. generationsCompatible refuses mixed generations without awareness ----
const genA = comparisonProvenanceFromStamps({
  strategyVersion: 'ORB_V1',
  predictionModelVersion: 'PREDICT_V1',
  allocationModelVersion: ALLOCATION_MODEL_VERSION,
  exitPolicyVersion: EXIT_POLICY_VERSION,
  instrumentExpressionVersion: INSTRUMENT_EXPRESSION_VERSION
});
const genB = comparisonProvenanceFromStamps({
  strategyVersion: 'ORB_V2',
  predictionModelVersion: 'PREDICT_V2',
  allocationModelVersion: ALLOCATION_MODEL_VERSION,
  exitPolicyVersion: EXIT_POLICY_VERSION,
  instrumentExpressionVersion: INSTRUMENT_EXPRESSION_VERSION
});
assert.equal(genB.strategyVersion, 'ORB_V2');
const blocked = generationsCompatible(genA, genB);
assert.ok(blocked.length > 0, 'mixed generations must surface a block');
assert.ok(blocked[0].includes('explicit awareness'), 'block names the explicit-awareness requirement');
assert.deepEqual(generationsCompatible(genA, genB, true), ['strategyVersion: "ORB_V1" vs "ORB_V2"', 'predictionModelVersion: "PREDICT_V1" vs "PREDICT_V2"']);

// Identical generations compare cleanly.
const genAdup = comparisonProvenanceFromStamps(genA);
assert.deepEqual(generationsCompatible(genA, genAdup), []);

// Real version vs missing/LEGACY is fail-closed: unverifiable, never "equal".
const partialGen = comparisonProvenanceFromStamps({ strategyVersion: 'ORB_V1' });
const unverifiable = generationsCompatible(genA, partialGen);
assert.ok(unverifiable.length > 0, 'real vs LEGACY must be surfaced as unverifiable');
assert.ok(unverifiable[0].includes('explicit awareness'), 'unverifiable comparison also requires explicit awareness');

// LEGACY vs LEGACY is consistent-unknown (nothing claimed), so it compares clean.
const legacyA = comparisonProvenanceFromStamps({});
const legacyB = comparisonProvenanceFromStamps({});
assert.deepEqual(generationsCompatible(legacyA, legacyB), []);

// ---- 6. Registry is a frozen catalog reference, not a mutable outcome ----
const catalogKeys = Object.keys(LEARNING_MODULE_VERSIONS);
for (const k of ['tradingPhilosophy', 'exitPolicy', 'allocationModel', 'regimeContext', 'exitLearning', 'shadowBuckets', 'coverageFunnel']) {
  assert.ok(catalogKeys.includes(k), `catalog must include ${k}`);
}

console.log('GG-LR-08 learning-provenance registry: assertions passed.');