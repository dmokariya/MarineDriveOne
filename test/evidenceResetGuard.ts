// test/evidenceResetGuard.ts
// GGMD-006a / GGMD-013: non-destructive evidence reset guard.
// A reset must archive the active epoch and preserve historical rows; it must
// never truncate/delete closed-trade evidence.

import assert from 'node:assert';
import {
  initTradeEvidenceStore,
  recordOutcomeToDb,
  archiveOutcomesDb,
  clearOutcomesDb,
  getOutcomesFromDb,
  DbEmpiricalOutcome
} from '../server/tradeEvidenceStore.js';

function makeOutcome(id: string): DbEmpiricalOutcome {
  return {
    id,
    tradingMode: 'SHADOW',
    strategyVersion: 'V1',
    symbol: 'AAPL',
    category: 'EQUITY_INTRADAY',
    marketRegime: 'BULLISH_TREND',
    timeBucket: 'MORNING_TREND',
    entryPrice: 100,
    exitPrice: 105,
    quantity: 10,
    grossPnlINR: 50,
    netPnlINR: 50,
    rMultiple: 1,
    costsINR: 0,
    result: 'WIN',
    timestampMs: Date.now(),
    createdAt: new Date().toISOString()
  };
}

async function run() {
  await initTradeEvidenceStore();
  clearOutcomesDb();

  const r1 = recordOutcomeToDb(makeOutcome('GUARD-1'));
  const r2 = recordOutcomeToDb(makeOutcome('GUARD-2'));
  assert(r1.success && r2.success, 'guard setup: outcomes recorded');

  const before = getOutcomesFromDb({ includeArchived: true });
  assert.strictEqual(before.length, 2, 'guard setup: two active outcomes present');

  const archiveResult = archiveOutcomesDb();
  assert(archiveResult.success, 'archive succeeds');
  assert.strictEqual(archiveResult.archived, 2, 'archive marks exactly the active epoch rows');

  const active = getOutcomesFromDb();
  assert.strictEqual(active.length, 0, 'after reset, default read sees no active outcomes');

  const preserved = getOutcomesFromDb({ includeArchived: true });
  assert.strictEqual(preserved.length, 2, 'history preserved: archived rows remain readable after reset');

  const r3 = recordOutcomeToDb(makeOutcome('GUARD-3'));
  assert(r3.success, 'post-reset recording succeeds');

  const activeAfter = getOutcomesFromDb();
  assert.strictEqual(activeAfter.length, 1, 'post-reset recording starts a fresh active epoch');
  assert.strictEqual(activeAfter[0].id, 'GUARD-3', 'only the new epoch row is active');

  const all = getOutcomesFromDb({ includeArchived: true });
  assert.strictEqual(all.length, 3, 'archive + new epoch co-exist without truncation');

  console.log('--- Evidence reset guard (GGMD-006a/013) PASSED ---');
}

run().catch((err) => {
  console.error('Evidence reset guard FAILED:', err);
  process.exit(1);
});
