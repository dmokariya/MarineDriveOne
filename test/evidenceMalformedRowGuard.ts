import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// A legacy/malformed evidence row must fail CLEANLY (with a reason) instead of
// throwing an opaque sql.js "tried to bind undefined" error, and must never be
// fabricated into a record.

process.env.MARINEDRIVE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'marinedrive-malformed-'));
process.env.GOLDENGATE_DATA_DIR = process.env.MARINEDRIVE_DATA_DIR;
process.env.MARINEDRIVE_LEARNING_EPOCH_MS = '0';

const { initTradeEvidenceStore, recordOutcomeToDb } = await import('../server/tradeEvidenceStore.js');
await initTradeEvidenceStore();

const base: any = {
  id: 'ok-1', strategyVersion: 'SHADOW_EXPLORATION_V1', symbol: 'SPY', category: 'EQUITY_INTRADAY',
  marketRegime: 'BULLISH_TREND', timeBucket: 'OPENING_ORB',
  entryPrice: 100, exitPrice: 101, quantity: 10, grossPnlUSD: 10, netPnlUSD: 9, rMultiple: 1, costsUSD: 1,
  result: 'WIN', timestampMs: Date.now(), tradingMode: 'SHADOW', quoteSource: 'ALPACA_LIVE', origin: 'AUTO'
};

assert.equal(recordOutcomeToDb({ ...base }, { silent: true }).success, true, 'a well-formed row inserts');

const noPnl: any = { ...base, id: 'no-pnl' };
delete noPnl.netPnlUSD;
const r1 = recordOutcomeToDb(noPnl, { silent: true });
assert.equal(r1.success, false, 'a row missing netPnlUSD does not throw; it fails cleanly');
assert.match(String(r1.error), /netPnlUSD/, 'the failure names the missing field');

assert.equal(recordOutcomeToDb({ ...base, id: 'no-sym', symbol: '' }, { silent: true }).success, false, 'missing symbol rejected');
assert.equal(recordOutcomeToDb({ ...base, id: 'no-result', result: undefined }, { silent: true }).success, false, 'missing result rejected');
assert.equal(recordOutcomeToDb({ ...base, id: 'bad-entry', entryPrice: NaN }, { silent: true }).success, false, 'non-finite entryPrice rejected');

console.log('✓ Malformed evidence rows fail cleanly (no opaque bind throw).');
