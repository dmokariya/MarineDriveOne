import assert from 'node:assert/strict';
import {
  MAX_JOURNAL_RECORDS,
  recordClosedTradeToJournal,
  getQuantTradeJournal,
  QuantTradeRecord
} from '../src/utils/quantMemory';
import {
  MAX_EMPIRICAL_OUTCOMES_RETENTION,
  recordEmpiricalOutcome,
  getStoredEmpiricalOutcomes,
  clearStoredEmpiricalOutcomes,
  EmpiricalTradeOutcome
} from '../src/utils/probabilityCalibrator';
import {
  shadowLifecycleTracker
} from '../src/utils/shadowLifecycleTracker';
import type { ActivePosition } from '../src/types';

// Mock localStorage for test environment
const mockStorage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => mockStorage.get(k) || null,
  setItem: (k: string, v: string) => mockStorage.set(k, v),
  removeItem: (k: string) => mockStorage.delete(k),
  clear: () => mockStorage.clear()
};

console.log('--- RUNNING COLLECTION BOUNDING & RETENTION TESTS ---');

// 1. Verify quantMemory MAX_JOURNAL_RECORDS constant and overflow protection
assert.equal(MAX_JOURNAL_RECORDS, 500, 'MAX_JOURNAL_RECORDS must be 500');

// Pre-fill localStorage with 600 mock records
const mockJournals: QuantTradeRecord[] = Array.from({ length: 600 }, (_, i) => ({
  id: `mock-journal-${i}`,
  tradingMode: 'SHADOW',
  symbol: `NIFTY26AUG24500CE`,
  category: 'NIFTY_FNO',
  strategyVersion: 'ORB_BREAKOUT_V1',
  direction: 'BUY',
  entryPrice: 100,
  exitPrice: 110,
  quantity: 50,
  grossPnL: 500,
  transactionCosts: 40,
  slippageIncurred: 10,
  realizedPnL: 450,
  realizedPnLPct: 10,
  result: 'WIN',
  exitReason: 'TARGET_HIT',
  openedAtTime: '09:30:00',
  closedAtTime: '09:45:00',
  closedAtMs: Date.now() - (600 - i) * 60000,
  dateStr: '2026-08-28',
  holdingTimeMins: 15,
  winProbabilityPctAtEntry: 65,
  lessonLearned: 'Test lesson',
  verificationStatus: 'ESTIMATED'
}));
mockStorage.set('marinedrive_quant_trade_journal', JSON.stringify(mockJournals));

const mockPos: ActivePosition = {
  id: 'pos-test-overflow',
  orderId: 'SHADOW-ord-test',
  symbol: 'NIFTY26AUG24500CE',
  tradingsymbol: 'NIFTY26AUG24500CE',
  exchange: 'NFO',
  direction: 'BUY',
  quantity: 50,
  entryPrice: 100,
  currentPrice: 120,
  unrealizedPnL: 1000,
  unrealizedPnLPct: 20,
  stopLossPrice: 80,
  targetPrice: 140,
  status: 'OPEN',
  mode: 'SHADOW',
  timestamp: '10:00:00',
  openedAtMs: Date.now()
};

recordClosedTradeToJournal(mockPos, 'TARGET_HIT');
const loadedJournal = getQuantTradeJournal();
assert.ok(loadedJournal.length <= MAX_JOURNAL_RECORDS, `Journal length (${loadedJournal.length}) must be capped at ${MAX_JOURNAL_RECORDS}`);
assert.equal(loadedJournal[0].symbol, 'NIFTY26AUG24500CE');

// Shared-account guard: an EXTERNAL LIVE position is never journaled as learning evidence.
const externalPos = {
  ...mockPos,
  id: 'pos-external-spy',
  orderId: 'ALPACA-SPY',
  symbol: 'SPY',
  mode: 'LIVE' as const,
  ownership: 'EXTERNAL' as const
};
const beforeExternal = getQuantTradeJournal().length;
assert.equal(recordClosedTradeToJournal(externalPos, 'MANUAL_CLEARED_DESK'), null, 'external LIVE is not journaled');
assert.equal(getQuantTradeJournal().length, beforeExternal, 'external close does not change the learning journal');

// 2. Verify probabilityCalibrator MAX_EMPIRICAL_OUTCOMES_RETENTION overflow protection
assert.equal(MAX_EMPIRICAL_OUTCOMES_RETENTION, 500, 'MAX_EMPIRICAL_OUTCOMES_RETENTION must be 500');
clearStoredEmpiricalOutcomes();

for (let i = 0; i < 550; i++) {
  const outcome: EmpiricalTradeOutcome = {
    id: `outcome-overflow-${i}`,
    strategyVersion: 'VWAP_PULLBACK_V1',
    symbol: 'BANKNIFTY26AUG52000CE',
    category: 'INDEX_FNO',
    marketRegime: 'BULLISH_TREND',
    timeBucket: 'MIDDAY_CONSOLIDATION',
    entryPrice: 200,
    exitPrice: 220,
    quantity: 15,
    grossPnlUSD: 300,
    netPnlUSD: 260,
    rMultiple: 1.5,
    costsUSD: 40,
    result: 'WIN',
    timestampMs: Date.now() + i
  };
  recordEmpiricalOutcome(outcome);
}

const loadedOutcomes = getStoredEmpiricalOutcomes();
assert.ok(loadedOutcomes.length <= MAX_EMPIRICAL_OUTCOMES_RETENTION, `Outcomes length (${loadedOutcomes.length}) must be capped at ${MAX_EMPIRICAL_OUTCOMES_RETENTION}`);

// 3. Verify shadowLifecycleTracker storage retention capping
for (let i = 0; i < 600; i++) {
  shadowLifecycleTracker.registerShadowExecution({
    id: `pos-bulk-${i}`,
    orderId: `SHD-ord-${i}`,
    symbol: `NIFTY26AUG24${i}00CE`,
    tradingsymbol: `NIFTY26AUG24${i}00CE`,
    exchange: 'NFO',
    direction: 'BUY',
    quantity: 50,
    entryPrice: 100,
    currentPrice: 105,
    unrealizedPnL: 250,
    unrealizedPnLPct: 5,
    stopLossPrice: 80,
    targetPrice: 140,
    status: 'OPEN',
    mode: 'SHADOW',
    timestamp: '09:30:00',
    openedAtMs: Date.now()
  });
}
shadowLifecycleTracker.persistToStorage();
const rawLifecycle = mockStorage.get('marinedrive_shadow_lifecycle_v1');
assert.ok(rawLifecycle, 'Lifecycle storage must exist');
const parsedLifecycle = JSON.parse(rawLifecycle);
assert.ok(parsedLifecycle.length <= 500, `Stored lifecycle records (${parsedLifecycle.length}) must be <= 500`);

console.log('✓ Quant Journal bounded retention verified (max 500).');
console.log('✓ Empirical Outcomes bounded retention verified (max 500).');
console.log('✓ Shadow Lifecycle storage bounded retention verified (max 500).');
console.log('Collection bounding & retention tests PASSED!');
