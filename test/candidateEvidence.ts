// test/candidateEvidence.ts
// GGMD-004: append-only per-candidate decision evidence.

import assert from 'node:assert/strict';
import {
  recordCandidateDecision,
  getCandidateDecisions,
  clearCandidateDecisions,
  type CandidateDecision
} from '../src/utils/candidateEvidence.js';

function decision(decisionId: string, symbol: string, verdict: CandidateDecision['verdict']): Omit<CandidateDecision, 'id'> {
  return {
    decisionId,
    symbol,
    side: 'BUY',
    strategyVersion: 'VWAP_PULLBACK_V1',
    rankingIndex: 1,
    marketRegime: 'BULLISH_TREND',
    sessionBucket: 'REGULAR',
    bucket: 'UNKNOWN',
    verdict,
    timestampMs: 1000
  };
}

// 1. No localStorage (node/server) -> empty, never throws.
assert.deepEqual(getCandidateDecisions(), []);

// 2. With localStorage: append-only, newest first, idempotent per decisionId.
{
  const store = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k)
  };

  clearCandidateDecisions();
  recordCandidateDecision(decision('DEC_1', 'AAPL', 'SELECTED'));
  recordCandidateDecision(decision('DEC_2', 'MSFT', 'REJECTED'));
  assert.equal(getCandidateDecisions().length, 2, 'two distinct decisions recorded');

  // Re-recording the same decisionId must not duplicate.
  const again = recordCandidateDecision(decision('DEC_1', 'AAPL', 'SELECTED'));
  assert.equal(getCandidateDecisions().length, 2, 'repeated decisionId is a no-op');
  assert.equal(again.decisionId, 'DEC_1');

  // Newest first ordering.
  assert.equal(getCandidateDecisions()[0].decisionId, 'DEC_2');

  // Verdicts are preserved verbatim.
  assert.equal(getCandidateDecisions()[0].verdict, 'REJECTED');

  // Bound: recording beyond the cap never grows past MAX (2000).
  for (let i = 0; i < 2010; i++) {
    recordCandidateDecision(decision(`DEC_BULK_${i}`, 'SYM', 'SKIPPED'));
  }
  assert.equal(getCandidateDecisions().length, 2000, 'store is bounded at 2000');

  clearCandidateDecisions();
  assert.equal(getCandidateDecisions().length, 0, 'clear empties the store');

  delete (globalThis as any).localStorage;
}

console.log('candidateEvidence: all assertions passed');
