import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.MARINEDRIVE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'marinedrive-evquality-'));
process.env.GOLDENGATE_DATA_DIR = process.env.MARINEDRIVE_DATA_DIR;
process.env.MARINEDRIVE_LEARNING_EPOCH_MS = '0';

const { initTradeEvidenceStore, recordOutcomeToDb, getOutcomesFromDb } = await import('../server/tradeEvidenceStore.js');
await initTradeEvidenceStore();

const T = Date.now();
const base = {
  strategyVersion: 'ORB_BREAKOUT_V1',
  symbol: 'SPY',
  category: 'EQUITY_INTRADAY',
  marketRegime: 'BULLISH_TREND',
  timeBucket: 'MIDDAY_CONSOLIDATION',
  entryPrice: 100,
  exitPrice: 101,
  quantity: 10,
  grossPnlUSD: 10,
  netPnlUSD: 9,
  rMultiple: 1,
  costsUSD: 1,
  result: 'WIN',
  timestampMs: T,
  tradingMode: 'SHADOW',
  quoteSource: 'ALPACA_LIVE',
  origin: 'AUTO'
} as const;

// Caller CLAIMS VERIFIED_SHADOW but supplies NO proof and claims isExecutionVerified=0.
assert.equal(
  recordOutcomeToDb({ ...base, id: 'q-bad', isExecutionVerified: 0, executionQuality: 'VERIFIED_SHADOW' } as any).success,
  true
);

const row = getOutcomesFromDb({ limit: 50 }).find((r) => r.id === 'q-bad');
assert.ok(row, 'row persisted');
assert.equal(
  row!.isExecutionVerified,
  false,
  'unproven claim must not be marked execution-verified'
);
assert.equal(
  row!.executionQuality,
  'UNVERIFIED_LTP',
  'stored execution_quality must be sanitized to match is_execution_verified, not the raw claim'
);

console.log('✓ Evidence execution_quality sanitization verified.');
