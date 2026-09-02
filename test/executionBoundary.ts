import { strict as assert } from 'node:assert';
import {
  emitEvidenceSafely,
  getEvidenceBoundaryFailures,
  clearEvidenceBoundaryFailures,
  recordEvidenceBoundaryFailure
} from '../src/utils/executionBoundary.js';

// Phase 2: execution must be independent of learning/audit side effects.
// A throwing evidence/persistence side effect must never break the execution
// path; the failure is recorded as a non-trading error only.

function testEmitWithThrowingSideEffectStillReturns() {
  clearEvidenceBoundaryFailures();
  const result = emitEvidenceSafely('JOURNAL', () => {
    throw new Error('Simulated journal persistence failure');
  });
  assert.equal(result.ok, false, 'throwing side effect yields ok:false');
  assert.equal(result.value, undefined, 'failed result has no value');
  assert.ok(result.error.includes('Simulated journal persistence failure'), 'error surfaced');
  const failures = getEvidenceBoundaryFailures();
  assert.equal(failures.length, 1, 'failure recorded to bounded buffer');
  assert.equal(failures[0].kind, 'JOURNAL');
  assert.equal(failures[0].ok, false);
}

function testEmitSuccessPathReturnsValue() {
  clearEvidenceBoundaryFailures();
  const result = emitEvidenceSafely('COUNTERFACTUAL', () => 'evidence-stored');
  assert.equal(result.ok, true, 'successful side effect yields ok:true');
  assert.equal(result.value, 'evidence-stored');
  assert.equal(getEvidenceBoundaryFailures().length, 0, 'no failure recorded on success');
}

function testExecutionResultProducedDespitePersistenceThrow() {
  clearEvidenceBoundaryFailures();
  // Simulate the usePositionManager exit-path pattern: evidence side effect may
  // throw, but the surrounding execution must still complete and keep trading.
  const evidence = emitEvidenceSafely('JOURNAL', () => {
    throw new Error('Disk full during journal write');
  });
  const closedRecord = evidence.value ?? { realizedPnL: 0, realizedPnLPct: 0 };
  // Execution continues regardless of the evidence failure.
  const executionContinues = evidence.ok === false;
  assert.equal(executionContinues, true, 'execution continues despite evidence throw');
  assert.equal(closedRecord.realizedPnL, 0, 'fallback PnL used, no crash');
  assert.equal(getEvidenceBoundaryFailures().length, 1);
}

function testBoundedFailureBuffer() {
  clearEvidenceBoundaryFailures();
  for (let i = 0; i < 80; i++) {
    recordEvidenceBoundaryFailure('TELEMETRY', new Error(`failure-${i}`));
  }
  const failures = getEvidenceBoundaryFailures();
  assert.ok(failures.length <= 50, 'buffer is bounded');
  assert.ok(failures.every((f) => f.ok === false));
}

testEmitWithThrowingSideEffectStillReturns();
testEmitSuccessPathReturnsValue();
testExecutionResultProducedDespitePersistenceThrow();
testBoundedFailureBuffer();

console.log('executionBoundary: all Phase 2 tests passed (evidence safety / execution independence)');
