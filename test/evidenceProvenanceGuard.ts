// test/evidenceProvenanceGuard.ts
// GGMD-012: provenance-generation fail-closed at the server ingestion boundary.
// An outcome whose evidence-config generation is obsolete must never enter trusted
// calibration (is_execution_verified must be forced false), without touching any
// protected learning file.

import assert from 'node:assert/strict';
import {
  initTradeEvidenceStore,
  recordOutcomeToDb,
  clearOutcomesDb,
  getOutcomesFromDb,
  DbEmpiricalOutcome
} from '../server/tradeEvidenceStore.js';
import { EVIDENCE_CONFIG_FREEZE_VERSION } from '../src/utils/outcomeProvenance.js';

function makeOutcome(id: string, evidenceConfigVersion?: string): DbEmpiricalOutcome {
  return {
    id,
    tradingMode: 'LIVE',
    isExecutionVerified: true,
    quoteSource: 'ALPACA_LIVE',
    depthAvailable: true,
    executionQuality: 'VERIFIED_DEPTH',
    strategyVersion: 'V1',
    symbol: 'AAPL',
    category: 'EQUITY_INTRADAY',
    marketRegime: 'BULLISH_TREND',
    timeBucket: 'REGULAR',
    entryPrice: 100,
    exitPrice: 105,
    quantity: 10,
    grossPnlINR: 50,
    netPnlINR: 50,
    rMultiple: 1,
    costsINR: 0,
    result: 'WIN',
    timestampMs: Date.now(),
    brokerOrderId: 'ORD-1',
    brokerExitId: 'ORD-2',
    evidenceConfigVersion
  };
}

async function run() {
  await initTradeEvidenceStore();
  clearOutcomesDb();

  const current = recordOutcomeToDb(makeOutcome('PROV-1', EVIDENCE_CONFIG_FREEZE_VERSION));
  assert(current.success, 'current-generation outcome recorded');

  const obsolete = recordOutcomeToDb(makeOutcome('PROV-2', 'OBSOLETE_CONFIG_V0'));
  assert(obsolete.success, 'obsolete-generation outcome is still recorded (untrusted)');

  const currentRow = getOutcomesFromDb({ includeArchived: true }).find((o) => o.id === 'PROV-1');
  const obsoleteRow = getOutcomesFromDb({ includeArchived: true }).find((o) => o.id === 'PROV-2');

  assert.equal(currentRow?.isExecutionVerified, true, 'current generation is trusted');
  assert.equal(obsoleteRow?.isExecutionVerified, false, 'obsolete generation is forced untrusted (fail closed)');

  const trusted = getOutcomesFromDb({ includeArchived: true, verifiedOnly: true });
  assert.ok(trusted.some((o) => o.id === 'PROV-1'), 'current generation is in trusted calibration');
  assert.ok(!trusted.some((o) => o.id === 'PROV-2'), 'obsolete generation never enters trusted calibration');

  console.log('--- Evidence provenance guard (GGMD-012) PASSED ---');
}

run().catch((err) => {
  console.error('Evidence provenance guard FAILED:', err);
  process.exit(1);
});
