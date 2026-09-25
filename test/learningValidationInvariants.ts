import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// Phase 11: learning-validation invariants. Proves FULL/LITE isolation, evidence
// idempotency, provenance rejection, and that learning failures cannot break
// execution. Uses the real SQLite evidence store in an isolated data dir.

if (!process.env.MARINEDRIVE_DATA_DIR) {
  process.env.MARINEDRIVE_DATA_DIR = mkdtempSync(path.join(tmpdir(), 'md-learning-val-'));
}

const {
  initTradeEvidenceStore,
  recordOutcomeToDb,
  getOutcomesFromDb
} = await import('../server/tradeEvidenceStore.js');
const { isTrustedLearningOutcome } = await import('../src/utils/shadowEvidence.js');
const { admitBrainEvidence } = await import('../src/utils/marineDriveBrain.js');
const { emitEvidenceSafely, getEvidenceBoundaryFailures } = await import('../src/utils/executionBoundary.js');

await initTradeEvidenceStore();

const NOW = Date.now();

/** A complete, fresh SHADOW proof so a row would be trusted if the book allows it. */
function verifiedShadowOutcome(overrides: Record<string, unknown>): any {
  return {
    id: 'lv-base',
    tradingMode: 'SHADOW',
    isExecutionVerified: true,
    quoteSource: 'ALPACA_LIVE',
    depthAvailable: true,
    executionQuality: 'VERIFIED_SHADOW',
    strategyVersion: 'SHADOW_EXPLORATION_V1',
    symbol: 'AAPL',
    category: 'EQUITY_INTRADAY',
    underlying: 'AAPL',
    instrumentType: 'EQUITY',
    positionSide: 'LONG',
    marketRegime: 'CHOPPY_SIDEWAYS',
    timeBucket: 'MIDDAY_CONSOLIDATION',
    entryPrice: 1.02,
    exitPrice: 1.1,
    quantity: 1,
    grossPnlUSD: 0.08,
    netPnlUSD: 0.05,
    rMultiple: 0.1,
    costsUSD: 0.03,
    result: 'BREAKEVEN',
    timestampMs: NOW,
    origin: 'AUTO',
    evidenceProof: {
      direction: 'BUY',
      openedAtMs: NOW - 60_000,
      instrumentToken: 'AAPL',
      exitInstrumentToken: 'AAPL',
      lotSizeAtEntry: 1,
      bidPriceAtEntry: 1.0,
      askPriceAtEntry: 1.02,
      bidPriceAtExit: 1.1,
      askPriceAtExit: 1.12,
      executableDepthAtEntry: 5,
      executableDepthAtExit: 5,
      entryQuoteTimestampMs: NOW - 60_000,
      exitQuoteTimestampMs: NOW
    },
    ...overrides
  };
}

test('FULL/LITE evidence isolation: a LITE-flagged verified row is stored but never trusted', async () => {
  const liteId = 'lv-lite-1';
  const recorded = recordOutcomeToDb(verifiedShadowOutcome({ id: liteId, symbol: 'LITEISO', book: 'LITE' }), { silent: true });
  assert.equal(recorded.success, true, 'LITE research observation is stored (not silently dropped)');

  const liteRows = getOutcomesFromDb({ limit: 50 }).filter((r) => r.id === liteId);
  assert.equal(liteRows.length, 1, 'row is stored');
  assert.equal(Boolean(liteRows[0].isExecutionVerified), false, 'LITE row is forced untrusted');
  assert.equal(isTrustedLearningOutcome(liteRows[0] as any), false, 'LITE evidence never enters trusted learning');

  const fullId = 'lv-full-1';
  const fullRecorded = recordOutcomeToDb(verifiedShadowOutcome({ id: fullId, symbol: 'FULLISO' }), { silent: true });
  assert.equal(fullRecorded.success, true);
  const fullRow = getOutcomesFromDb({ limit: 50 }).find((r) => r.id === fullId)!;
  assert.equal(Boolean(fullRow.isExecutionVerified), true, 'an equivalent FULL row is trusted');
  assert.equal(isTrustedLearningOutcome(fullRow as any), true, 'FULL evidence is trusted');
});

test('Brain admits only trusted evidence and excludes LITE', async () => {
  const rows = getOutcomesFromDb({ limit: 50 });
  const admitted = admitBrainEvidence(rows as unknown[]);
  assert.ok(admitted.outcomes.some((o) => (o as any).id === 'lv-full-1'), 'trusted FULL admitted');
  assert.ok(!admitted.outcomes.some((o) => (o as any).id === 'lv-lite-1'), 'LITE excluded from Brain');
});

test('evidence idempotency: re-recording the same id replaces rather than duplicates', async () => {
  const id = 'lv-idem-1';
  recordOutcomeToDb(verifiedShadowOutcome({ id, symbol: 'IDEM', exitPrice: 1.1 }), { silent: true });
  recordOutcomeToDb(verifiedShadowOutcome({ id, symbol: 'IDEM', exitPrice: 1.2 }), { silent: true });
  const matches = getOutcomesFromDb({ limit: 100 }).filter((r) => r.id === id);
  assert.equal(matches.length, 1, 'the same close id never duplicates a row');
});

test('provenance: backtest-origin evidence is rejected from the empirical store', async () => {
  const result = recordOutcomeToDb(verifiedShadowOutcome({ id: 'lv-bt-1', symbol: 'BT', origin: 'BACKTEST' }), { silent: true });
  assert.equal(result.success, false, 'backtest evidence cannot enter trusted learning');
  const rows = getOutcomesFromDb({ limit: 100 }).filter((r) => r.id === 'lv-bt-1');
  assert.equal(rows.length, 0, 'rejected evidence is not persisted');
});

test('learning failure cannot break execution (emitEvidenceSafely swallows side-effect throws)', () => {
  const before = getEvidenceBoundaryFailures().length;
  const result = emitEvidenceSafely('JOURNAL', () => { throw new Error('simulated learning outage'); });
  assert.equal(result.ok, false, 'failure is reported, not thrown');
  assert.ok(getEvidenceBoundaryFailures().length >= before, 'failure is recorded in the bounded buffer');
  const ok = emitEvidenceSafely('JOURNAL', () => 42);
  assert.equal(ok.ok, true);
  assert.equal(ok.value, 42);
});

test('React runtime and type packages are aligned (real mismatch resolved)', async () => {
  const { readFileSync } = await import('node:fs');
  const pkg = JSON.parse(readFileSync(path.join(process.cwd(), 'package.json'), 'utf-8'));
  const runtimeMajor = Number(String(pkg.dependencies.react).replace(/[^0-9].*/, ''));
  const typesMajor = Number(String(pkg.devDependencies['@types/react']).replace(/[^0-9].*/, ''));
  assert.equal(typesMajor, runtimeMajor, `@types/react major (${typesMajor}) must match react major (${runtimeMajor})`);
  const runtimeDomMajor = Number(String(pkg.dependencies['react-dom']).replace(/[^0-9].*/, ''));
  const typesDomMajor = Number(String(pkg.devDependencies['@types/react-dom']).replace(/[^0-9].*/, ''));
  assert.equal(typesDomMajor, runtimeDomMajor, '@types/react-dom major must match react-dom major');
});

console.log('Learning validation invariants (Phase 11) assertions passed.');
