import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// E1: quarantined-legacy rows must not block durable evidence hydration, and a
// non-destructive reset (archived rows) must not be undone by re-hydration.

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marinedrive-hydrate-'));
process.env.MARINEDRIVE_DATA_DIR = dir;
process.env.GOLDENGATE_DATA_DIR = dir;
process.env.MARINEDRIVE_DURABLE_STORE = 'file';
process.env.MARINEDRIVE_LEARNING_EPOCH_MS = '0';

const {
  initTradeEvidenceStore, recordOutcomeToDb, getOutcomesFromDb,
  countForwardOutcomesFromDb, countArchivedOutcomesFromDb, archiveOutcomesDb, clearOutcomesDb
} = await import('../server/tradeEvidenceStore.js');
const { saveDurableJson } = await import('../server/durableServerState.js');
const { hydrateEvidenceFromDurableIfEmpty, shouldMirrorEvidence } = await import('../server/evidenceDurableMirror.js');

await initTradeEvidenceStore();

const T = Date.now();
const genuine = {
  id: 'srv-genuine-1', strategyVersion: 'ORB_BREAKOUT_V1', symbol: 'SPY', category: 'EQUITY_INTRADAY', underlying: 'SPY',
  marketRegime: 'BULLISH_TREND', timeBucket: 'OPENING_ORB',
  entryPrice: 100, exitPrice: 101, quantity: 10, grossPnlUSD: 10, netPnlUSD: 9, rMultiple: 1, costsUSD: 1,
  result: 'WIN', timestampMs: T, tradingMode: 'SHADOW', isExecutionVerified: true,
  quoteSource: 'ALPACA_LIVE', depthAvailable: true, executionQuality: 'VERIFIED_SHADOW', origin: 'AUTO',
  evidenceProof: {
    direction: 'BUY', openedAtMs: T - 1000, instrumentToken: 'TOK', exitInstrumentToken: 'TOK', lotSizeAtEntry: 1,
    bidPriceAtEntry: 99.9, askPriceAtEntry: 100, executableDepthAtEntry: 10,
    bidPriceAtExit: 101, askPriceAtExit: 101.1, executableDepthAtExit: 10,
    entryQuoteTimestampMs: T - 1500, exitQuoteTimestampMs: T - 500
  }
} as any;
const legacy = (id: string) => ({
  id, strategyVersion: 'UNKNOWN', symbol: 'NIFTY', category: 'INDEX_FNO', underlying: 'NIFTY',
  marketRegime: 'BULLISH_TREND', timeBucket: 'MIDDAY_CONSOLIDATION',
  entryPrice: 100, exitPrice: 101, quantity: 75, grossPnlUSD: 1, netPnlUSD: 1, rMultiple: 1, costsUSD: 0,
  result: 'WIN', timestampMs: 1, tradingMode: 'SHADOW', isExecutionVerified: false,
  quoteSource: 'UNKNOWN', depthAvailable: false, executionQuality: 'UNVERIFIED_LTP', origin: 'AUTO'
} as any);

// Durable snapshot holds the genuine outcome (as if mirrored before a redeploy).
await saveDurableJson(
  { collection: 'marinedrive_server_state', docId: 'trade_evidence_snapshot', fileName: 'trade_evidence_snapshot.json' },
  { mirroredAtMs: T, count: 1, outcomes: [genuine] },
  { forceFirestore: true }
);

// Local SQLite now holds only quarantined-legacy rows.
clearOutcomesDb();
recordOutcomeToDb(legacy('TRADE_A_001'));
recordOutcomeToDb(legacy('TRADE_B_001'));
assert.equal(countForwardOutcomesFromDb(), 0, 'legacy UNKNOWN rows are not genuine forward evidence');

// Hydration must restore the genuine outcome despite the legacy rows.
const restored = await hydrateEvidenceFromDurableIfEmpty();
assert.ok(restored >= 1, `expected the genuine outcome to hydrate, got ${restored}`);
assert.equal(getOutcomesFromDb({ limit: 100 }).some((o) => o.id === 'srv-genuine-1'), true, 'genuine outcome restored');

// A non-destructive reset must NOT be undone by re-hydration.
archiveOutcomesDb();
assert.ok(countArchivedOutcomesFromDb() >= 1, 'reset archived rows');
assert.equal(countForwardOutcomesFromDb(), 0, 'no active forward evidence after reset');
const afterReset = await hydrateEvidenceFromDurableIfEmpty();
assert.equal(afterReset, 0, 'hydration must not resurrect archived (reset) evidence');
assert.equal(getOutcomesFromDb({ limit: 100 }).some((o) => o.id === 'srv-genuine-1'), false, 'archived row stays archived');

// The browser `hydrate-from-firestore` bridge re-records durable rows directly
// (no archive guard). Re-recording an archived id must NOT un-archive it: the
// record insert must preserve the archive boundary instead of INSERT OR REPLACE.
recordOutcomeToDb(genuine, { silent: true });
assert.equal(
  getOutcomesFromDb({ limit: 100 }).some((o) => o.id === 'srv-genuine-1'),
  false,
  're-recording an archived outcome must not resurrect it into active evidence'
);
assert.ok(countArchivedOutcomesFromDb() >= 1, 'archive boundary survives a re-record');

// The mirror must never overwrite a snapshot with a forward-empty store.
assert.equal(shouldMirrorEvidence([{ quoteSource: 'UNKNOWN' }]), false, 'legacy-only store must not mirror');
assert.equal(shouldMirrorEvidence([{ quoteSource: 'UNKNOWN' }, { quoteSource: 'ALPACA_LIVE' }]), true, 'genuine evidence mirrors');

// Epoch scope: a pre-epoch ALPACA_LIVE row is not learning-eligible forward
// evidence and must not block hydration of genuine post-epoch evidence.
clearOutcomesDb();
process.env.MARINEDRIVE_LEARNING_EPOCH_MS = String(T + 86_400_000); // epoch in the future → row is pre-epoch
recordOutcomeToDb({ ...genuine, id: 'pre-epoch-1', timestampMs: T }, { silent: true });
assert.equal(countForwardOutcomesFromDb(), 0, 'pre-epoch ALPACA_LIVE row is not forward evidence');
process.env.MARINEDRIVE_LEARNING_EPOCH_MS = '0';
assert.ok(countForwardOutcomesFromDb() >= 1, 'the same row counts once the epoch includes it');

console.log('✓ E1 durable hydration guard verified.');
