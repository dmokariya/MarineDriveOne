// SRV-003 / SRV-006: the file-backed log store.
//  - SRV-003: reads are served from an mtime-validated in-memory cache, but must
//    still reflect every write (the cache must never mask a mutation).
//  - SRV-006: rejected trades advance from TRACKING to WOULD_HAVE_WON/LOST using
//    genuine quote prices, so the rejection-quality loop actually receives input.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'marinedrive-datafilelogger-'));
process.env.MARINEDRIVE_DATA_DIR = dataDir;
process.env.GOLDENGATE_DATA_DIR = dataDir;

const {
  initDataFileLogger,
  recordOrderToFile,
  getStoredOrders,
  recordRejectedTradeToFile,
  getStoredRejectedTrades,
  updateRejectedTradesWithLivePrices
} = await import('../server/dataFileLogger.js');

const now = Date.now();
let passed = 0;

initDataFileLogger();

// --- SRV-003: cache-backed reads reflect writes -----------------------------
recordOrderToFile({
  id: 'o1', tradingMode: 'SHADOW', symbol: 'SPY', direction: 'BUY', orderType: 'MARKET',
  entryPrice: 100, quantity: 1, status: 'FILLED', createdAtMs: now, timestamp: new Date(now).toISOString()
});
recordOrderToFile({
  id: 'o2', tradingMode: 'SHADOW', symbol: 'QQQ', direction: 'SELL', orderType: 'MARKET',
  entryPrice: 200, quantity: 1, status: 'FILLED', createdAtMs: now + 1, timestamp: new Date(now + 1).toISOString()
});
assert.equal(getStoredOrders('SHADOW').shadowOrders.length, 2, 'first read must see both writes');
assert.equal(getStoredOrders('SHADOW').shadowOrders.length, 2, 'cached read must match the file');
passed++;

// --- SRV-006: target hit resolves to WOULD_HAVE_WON --------------------------
recordRejectedTradeToFile({
  id: 'r-win', symbol: 'SPY', category: 'INDEX', direction: 'BUY', evaluatedPrice: 100, currentPrice: 100,
  rejectionReason: 'test', rejectionCategory: 'BAD_RISK_REWARD', rejectionDetail: 'test', score: 50, rvol: 1.2,
  simulatedTargetPrice: 105, simulatedStopLossPrice: 95, simulatedOutcomeStatus: 'TRACKING',
  timestamp: new Date(now).toLocaleTimeString(), createdAtMs: now
});
assert.equal(getStoredRejectedTrades()[0].simulatedOutcomeStatus, 'TRACKING');
assert.equal(updateRejectedTradesWithLivePrices({ SPY: 106 }), 1, 'target hit must flip exactly one record');
const win = getStoredRejectedTrades().find((r) => r.id === 'r-win')!;
assert.equal(win.simulatedOutcomeStatus, 'WOULD_HAVE_WON');
assert.equal(win.currentPrice, 106);
assert.equal(win.hypotheticalPnLPct, 6);
assert.equal(updateRejectedTradesWithLivePrices({ SPY: 107 }), 0, 'a resolved record must not flip again');
passed++;

// --- SRV-006: stop hit resolves to WOULD_HAVE_LOST ---------------------------
recordRejectedTradeToFile({
  id: 'r-loss', symbol: 'QQQ', category: 'INDEX', direction: 'BUY', evaluatedPrice: 100, currentPrice: 100,
  rejectionReason: 'test', rejectionCategory: 'BAD_RISK_REWARD', rejectionDetail: 'test', score: 40, rvol: 0.9,
  simulatedTargetPrice: 105, simulatedStopLossPrice: 95, simulatedOutcomeStatus: 'TRACKING',
  timestamp: new Date(now).toLocaleTimeString(), createdAtMs: now + 1
});
assert.equal(updateRejectedTradesWithLivePrices({ QQQ: 90 }), 1, 'stop hit must flip exactly one record');
const loss = getStoredRejectedTrades().find((r) => r.id === 'r-loss')!;
assert.equal(loss.simulatedOutcomeStatus, 'WOULD_HAVE_LOST');
assert.equal(loss.hypotheticalPnLPct, -10);
passed++;

// --- SRV-006: an unrelated / missing price leaves records untouched ----------
assert.equal(updateRejectedTradesWithLivePrices({ DIA: 400 }), 0, 'no matching symbol must be a no-op');
assert.equal(updateRejectedTradesWithLivePrices({}), 0, 'empty price map must be a no-op');
passed++;

fs.rmSync(dataDir, { recursive: true, force: true });
console.log(`Data file logger store: ${passed} tests passed, 0 failed, 0 skipped.`);
