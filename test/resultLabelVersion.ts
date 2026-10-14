// test/resultLabelVersion.ts
// Verifies the non-destructive result-label provenance stamp: which band
// (absolute ±$10 vs risk-relative R) produced each stored `result`, so old and
// new cohorts can be segmented. Never rewrites a stored price or label.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.MARINEDRIVE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'marinedrive-resultlabel-'));
process.env.GOLDENGATE_DATA_DIR = process.env.MARINEDRIVE_DATA_DIR;
process.env.MARINEDRIVE_LEARNING_EPOCH_MS = '0';

const { resultLabelVersionFor, RESULT_LABEL_CUTOVER_MS } = await import('../src/utils/tradeResult.js');
const { initTradeEvidenceStore, recordOutcomeToDb, getOutcomesFromDb } = await import('../server/tradeEvidenceStore.js');
await initTradeEvidenceStore();

// Pure boundary: the risk-relative method took over at the documented cutover.
assert.equal(resultLabelVersionFor(RESULT_LABEL_CUTOVER_MS - 1), 'ABSOLUTE_USD_V0');
assert.equal(resultLabelVersionFor(RESULT_LABEL_CUTOVER_MS), 'RISK_RELATIVE_V1');
assert.equal(resultLabelVersionFor(Date.now()), 'RISK_RELATIVE_V1');

const base = {
  strategyVersion: 'ORB_BREAKOUT_V1',
  symbol: 'SPY261030C00770000',
  category: 'STOCK_FNO',
  marketRegime: 'BULLISH_TREND',
  timeBucket: 'MIDDAY_CONSOLIDATION',
  entryPrice: 5,
  exitPrice: 6,
  quantity: 100,
  grossPnlUSD: 100,
  netPnlUSD: 95,
  rMultiple: 1,
  costsUSD: 5,
  result: 'WIN'
} as const;

// New row -> stamped RISK_RELATIVE_V1 at write time.
assert.equal(recordOutcomeToDb({ ...base, id: 'label-new', timestampMs: Date.now() }).success, true);
// Old-timestamped row -> derived ABSOLUTE_USD_V0 from the documented cutover.
assert.equal(recordOutcomeToDb({ ...base, id: 'label-old', timestampMs: RESULT_LABEL_CUTOVER_MS - 86_400_000 }).success, true);
// An explicit stamp wins (future-proofs mixed backfills).
assert.equal(recordOutcomeToDb({ ...base, id: 'label-explicit', timestampMs: Date.now(), resultLabelVersion: 'ABSOLUTE_USD_V0' }).success, true);

const rows = getOutcomesFromDb({ limit: 50 });
const byId = (id: string) => rows.find((r) => r.id === id);
assert.equal(byId('label-new')?.resultLabelVersion, 'RISK_RELATIVE_V1', 'new outcome is stamped risk-relative');
assert.equal(byId('label-old')?.resultLabelVersion, 'ABSOLUTE_USD_V0', 'pre-cutover timestamp maps to the legacy method');
assert.equal(byId('label-explicit')?.resultLabelVersion, 'ABSOLUTE_USD_V0', 'explicit stamp is honored');

console.log('✓ Result-label provenance verified.');
