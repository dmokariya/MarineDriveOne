import assert from 'node:assert/strict';
import { shadowLifecycleTracker } from '../src/utils/shadowLifecycleTracker.js';
import { recordClosedTradeToJournal, analyzeQuantJournal, clearQuantTradeJournal } from '../src/utils/quantMemory.js';
import type { ActivePosition } from '../src/types.js';

// Setup Mock LocalStorage for Test Isolation
const storage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => storage.get(key) || null,
  setItem: (key: string, value: string) => storage.set(key, value),
  removeItem: (key: string) => storage.delete(key),
  clear: () => storage.clear()
};

shadowLifecycleTracker.clearForTesting();
clearQuantTradeJournal();

const now = Date.now();
const testMarketLevels = {
  status: 'VERIFIED' as const,
  reason: 'Candles verified',
  orb15mHigh: 24600,
  orb15mLow: 24500,
  pdh: 24580,
  pdl: 24450,
  pdc: 24520,
  pivotPoint: 24516.67,
  cprTop: 24533.33,
  cprBottom: 24500.00
};

const testPosition: ActivePosition = {
  id: 'pos_shadow_levels_001',
  orderId: 'SHD_ORD_LVL_001',
  symbol: 'NIFTY26AUG24600CE',
  tradingsymbol: 'NIFTY26AUG24600CE',
  exchange: 'NFO',
  direction: 'BUY',
  quantity: 50,
  lotSizeAtEntry: 50,
  entryPrice: 24610.0, // Above ORB High & PDH
  currentPrice: 24680.0,
  unrealizedPnL: 3500,
  unrealizedPnLPct: 2.84,
  timestamp: new Date().toLocaleTimeString(),
  status: 'OPEN',
  mode: 'SHADOW',
  quoteSource: 'ZERODHA_KITE_LIVE',
  instrumentToken: 123456,
  exitInstrumentToken: 123456,
  bidPriceAtEntry: 24605.0,
  askPriceAtEntry: 24610.0,
  bidPriceAtExit: 24680.0,
  askPriceAtExit: 24685.0,
  executableDepthAtEntry: 500,
  executableDepthAtExit: 500,
  entryQuoteTimestampMs: now - 60000,
  exitQuoteTimestampMs: now,
  openedAtMs: now - 60000,
  origin: 'AUTO',
  entryTimeContext: {
    marketRegime: 'BULLISH_TREND',
    keyMarketLevels: testMarketLevels
  }
};

// 1. Verify shadow lifecycle registration captures keyMarketLevels
const record = shadowLifecycleTracker.registerShadowExecution(testPosition);
assert.equal(record.positionId, 'pos_shadow_levels_001');
assert.deepEqual(record.marketLevels, testMarketLevels);

// 2. Record closure to quant journal and ensure outcomes & learning report retain verified levels
recordClosedTradeToJournal(testPosition, 'TARGET_HIT');

// Verify summary calculation and key market levels report
const summary = analyzeQuantJournal();
assert.equal(summary.totalTrades, 1);
assert.equal(summary.winningTrades, 1);
assert.ok(summary.keyMarketLevelsReport, 'keyMarketLevelsReport must exist');
assert.equal(summary.keyMarketLevelsReport.totalWithLevels, 1);
assert.equal(summary.keyMarketLevelsReport.verifiedLevelsCount, 1);
assert.equal(summary.keyMarketLevelsReport.orbAboveHighWinRatePct, 100);
assert.equal(summary.keyMarketLevelsReport.pdhBreakoutWinRatePct, 100);

console.log('Shadow Market Levels Context & Learning Reports: All tests PASSED!');
