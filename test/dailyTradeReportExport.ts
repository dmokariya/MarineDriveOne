import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import {
  initTradeEvidenceStore,
  recordOutcomeToDb,
  generateEodArchiveSnapshot,
  clearOutcomesDb,
  DbEmpiricalOutcome
} from '../server/tradeEvidenceStore.js';

console.log('--- MarineDrive Integration Test: Daily Trade Report Export (GG-018) ---');

async function runDailyTradeReportExportTests() {
  await initTradeEvidenceStore();
  clearOutcomesDb();

  const testDate = '2026-08-29';
  const testDateMs = new Date('2026-08-29T11:00:00+05:30').getTime();
  const differentDateMs = new Date('2026-08-28T11:00:00+05:30').getTime();

  console.log('[Test 1] Record verified and unverified trades across multiple dates');
  
  const outcome1: DbEmpiricalOutcome = {
    id: 'REPORT-TEST-1',
    tradingMode: 'SHADOW',
    isExecutionVerified: true,
    quoteSource: 'ALPACA_LIVE',
    depthAvailable: true,
    executionQuality: 'DEPTH_VERIFIED_REST',
    strategyVersion: 'V2_QUANT_SNIPER',
    symbol: 'NIFTY26AUG24500CE',
    category: 'INDEX_OPTION',
    underlying: 'NIFTY',
    marketRegime: 'BULLISH_TREND',
    timeBucket: 'MORNING_PRIME',
    entryPrice: 120.0,
    exitPrice: 150.0,
    quantity: 75,
    grossPnlINR: 2250.0,
    netPnlINR: 2210.0,
    rMultiple: 1.8,
    costsINR: 40.0,
    result: 'WIN',
    timestampMs: testDateMs,
    createdAt: new Date(testDateMs).toISOString()
  };

  const outcome2: DbEmpiricalOutcome = {
    id: 'REPORT-TEST-2',
    tradingMode: 'SHADOW',
    isExecutionVerified: true,
    quoteSource: 'ALPACA_LIVE',
    depthAvailable: true,
    executionQuality: 'DEPTH_VERIFIED_REST',
    strategyVersion: 'V2_QUANT_SNIPER',
    symbol: 'BANKNIFTY26AUG51000PE',
    category: 'INDEX_OPTION',
    underlying: 'BANKNIFTY',
    marketRegime: 'BULLISH_TREND',
    timeBucket: 'AFTERNOON_SESSION',
    entryPrice: 200.0,
    exitPrice: 180.0,
    quantity: 30,
    grossPnlINR: -600.0,
    netPnlINR: -640.0,
    rMultiple: -1.0,
    costsINR: 40.0,
    result: 'LOSS',
    timestampMs: testDateMs,
    createdAt: new Date(testDateMs).toISOString()
  };

  const outcomePriorDay: DbEmpiricalOutcome = {
    id: 'REPORT-TEST-PRIOR',
    tradingMode: 'SHADOW',
    isExecutionVerified: true,
    quoteSource: 'ALPACA_LIVE',
    depthAvailable: true,
    executionQuality: 'DEPTH_VERIFIED_REST',
    strategyVersion: 'V2_QUANT_SNIPER',
    symbol: 'NIFTY26AUG24400PE',
    category: 'INDEX_OPTION',
    underlying: 'NIFTY',
    marketRegime: 'BEARISH_TREND',
    timeBucket: 'MORNING_PRIME',
    entryPrice: 100.0,
    exitPrice: 140.0,
    quantity: 75,
    grossPnlINR: 3000.0,
    netPnlINR: 2960.0,
    rMultiple: 2.0,
    costsINR: 40.0,
    result: 'WIN',
    timestampMs: differentDateMs,
    createdAt: new Date(differentDateMs).toISOString()
  };

  recordOutcomeToDb(outcome1);
  recordOutcomeToDb(outcome2);
  recordOutcomeToDb(outcomePriorDay);

  console.log('[Test 2] Generate daily EOD snapshot export for 2026-08-29');
  const result = generateEodArchiveSnapshot(testDate);
  assert.strictEqual(result.success, true, 'Snapshot export should succeed');
  assert.strictEqual(result.totalTrades, 2, 'Snapshot should isolate exactly 2 trades executed on testDate');
  assert.strictEqual(result.netPnlINR, 1570.0, 'Net PnL should equal 2210 - 640 = 1570');
  assert.ok(result.filePath && fs.existsSync(result.filePath), 'Export file must be written to disk');

  console.log('[Test 3] Verify archive payload structure and JSON contents');
  const fileContent = JSON.parse(fs.readFileSync(result.filePath!, 'utf-8'));
  assert.strictEqual(fileContent.archiveDate, testDate);
  assert.strictEqual(fileContent.totalTrades, 2);
  assert.strictEqual(fileContent.wins, 1);
  assert.strictEqual(fileContent.losses, 1);
  assert.strictEqual(fileContent.winRatePct, 50.0);
  assert.strictEqual(fileContent.totalNetPnlINR, 1570.0);
  assert.strictEqual(fileContent.totalFrictionCostsINR, 80.0);
  assert.strictEqual(fileContent.trades.length, 2);
  assert.strictEqual(fileContent.trades[0].id, 'REPORT-TEST-1');
  assert.strictEqual(fileContent.trades[1].id, 'REPORT-TEST-2');

  console.log('[Test 4] Verify revision behavior on regeneration (GGMD-010: history preserved, never overwritten)');
  const repeatResult = generateEodArchiveSnapshot(testDate);
  assert.strictEqual(repeatResult.success, true);
  assert.strictEqual(repeatResult.totalTrades, 2);
  assert.strictEqual(repeatResult.netPnlINR, 1570.0);
  assert.strictEqual(repeatResult.revision, 2, 'second run produces a revision');
  assert.notStrictEqual(repeatResult.filePath, result.filePath, 'revision path differs from the original');
  assert.ok(result.filePath && fs.existsSync(result.filePath), 'original snapshot is preserved on disk');

  // Clean up
  clearOutcomesDb();
  for (const p of [result.filePath, repeatResult.filePath]) {
    if (p && fs.existsSync(p)) fs.unlinkSync(p);
  }

  console.log('✓ All Daily Trade Report Export tests passed cleanly (GG-018)!');
}

runDailyTradeReportExportTests().catch((err) => {
  console.error('❌ Daily Trade Report Export test failure:', err);
  process.exit(1);
});
