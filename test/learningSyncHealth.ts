import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// Part 4: learning/evidence sync health (SYNCED / N PENDING / ERROR).

process.env.MARINEDRIVE_DURABLE_STORE = 'file';

const dir = mkdtempSync(path.join(tmpdir(), 'md-sync-health-'));
process.env.MARINEDRIVE_DATA_DIR = dir;
process.env.GOLDENGATE_DATA_DIR = dir;

const { initTradeEvidenceStore, recordOutcomeToDb } = await import('../server/tradeEvidenceStore.js');
const {
  getLearningSyncHealth,
  mirrorEvidenceToDurable,
  resetLearningSyncHealthForTests
} = await import('../server/evidenceDurableMirror.js');

await initTradeEvidenceStore();

const tick = () => new Promise((r) => setTimeout(r, 20));

function outcome(id: string) {
  return {
    id, tradingMode: 'SHADOW', strategyVersion: 'SHADOW_EXPLORATION_V1', symbol: 'AAPL',
    category: 'EQUITY_INTRADAY', marketRegime: 'CHOPPY_SIDEWAYS', timeBucket: 'MIDDAY_CONSOLIDATION',
    // Genuine-forward provenance: the mirror deliberately refuses to overwrite a
    // good snapshot with a store that has no forward (ALPACA_LIVE) evidence.
    quoteSource: 'ALPACA_LIVE',
    entryPrice: 100, exitPrice: 101, quantity: 1, grossPnlUSD: 1, netPnlUSD: 0.8,
    rMultiple: 0.2, costsUSD: 0.2, result: 'BREAKEVEN', timestampMs: Date.now()
  } as any;
}

test('sync health starts SYNCED with no pending writes', () => {
  resetLearningSyncHealthForTests();
  const h = getLearningSyncHealth();
  assert.equal(h.status, 'SYNCED');
  assert.equal(h.pending, 0);
});

test('a newly recorded outcome shows as PENDING until mirrored', async () => {
  resetLearningSyncHealthForTests();
  recordOutcomeToDb(outcome('ls-health-1'), { silent: true });
  const pending = getLearningSyncHealth();
  assert.equal(pending.status, 'PENDING', 'unmirrored evidence is PENDING');
  assert.ok(pending.pending >= 1);

  mirrorEvidenceToDurable();
  await tick();
  const synced = getLearningSyncHealth();
  assert.equal(synced.status, 'SYNCED', 'after a successful mirror it is SYNCED');
  assert.equal(synced.pending, 0);
  assert.ok(synced.lastMirrorAtMs > 0, 'last mirror time recorded');
  assert.equal(synced.lastError, null);
});

test('the sync-health route is registered and operator-gated', () => {
  const server = readFileSync(path.join(process.cwd(), 'server.ts'), 'utf8');
  assert.ok(server.includes('registerLearningSyncRoutes'), 'route registered');
  const route = readFileSync(path.join(process.cwd(), 'server/routes/learningSyncRoutes.ts'), 'utf8');
  assert.ok(route.includes('/api/evidence/sync-health'));
  assert.ok(route.includes('requireOperatorAuth'), 'private diagnostic is operator-gated');
});

console.log('Learning sync health (Part 4) assertions passed.');
