import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.MARINEDRIVE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'marinedrive-exitreason-'));
process.env.GOLDENGATE_DATA_DIR = process.env.MARINEDRIVE_DATA_DIR;
process.env.MARINEDRIVE_LEARNING_EPOCH_MS = '0';

const { initTradeEvidenceStore, recordOutcomeToDb, getOutcomesFromDb } = await import('../server/tradeEvidenceStore.js');
await initTradeEvidenceStore();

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
  result: 'WIN',
  timestampMs: Date.now()
} as const;

assert.equal(recordOutcomeToDb({ ...base, id: 'exit-1', exitReason: 'TARGET_HIT' }).success, true);
assert.equal(recordOutcomeToDb({ ...base, id: 'exit-2' }).success, true);

const rows = getOutcomesFromDb({ limit: 50 });
const r1 = rows.find((r) => r.id === 'exit-1');
const r2 = rows.find((r) => r.id === 'exit-2');
assert.equal(r1?.exitReason, 'TARGET_HIT', 'exit reason must round-trip through the evidence store');
assert.equal(r2?.exitReason, undefined, 'missing exit reason stays undefined (older rows unaffected)');

console.log('✓ Exit-reason evidence persistence verified.');
