import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { produceCasCandidates } from '../src/utils/casCandidateProducer.js';
import type { LiveTradeSignal, CandleData } from '../src/types.js';

const now = Date.parse('2026-10-07T19:45:00Z');
const seed = { symbol: 'SPY', underlyingSymbol: 'SPY', instrumentToken: 'SPY', optionStyle: 'EQUITY' } as LiveTradeSignal;
const missing = produceCasCandidates([seed, seed], {}, {}, now);
assert.equal(missing.signals.length, 0);
assert.equal(missing.diagnostics.length, 1, 'deduplicate strategy seeds for the same instrument');
assert.equal(missing.diagnostics[0].stoppedReason, 'UNVERIFIED_KEY_LEVELS');
const candles: CandleData[] = Array.from({ length: 10 }, (_, i) => ({
  time: '', timestamp: now - (10 - i) * 60_000, open: 100 + i * .5, close: 100 + i * .5,
  high: 101 + i * .5, low: 99 + i * .5, volume: 1000, datasetTier: 'DATASET_LIVE_BROKER'
}));
const q = { lastPrice: 105, keyMarketLevels: { status: 'VERIFIED', orb15mHigh: 102, orb15mLow: 98,
  pdh: 103, pdl: 97, pdc: 100, pivotPoint: 100, cprTop: 101, cprBottom: 99 },
  depth: { buy: [{ price: 104.9, quantity: 8000 }], sell: [{ price: 105.1, quantity: 500 }] } };
const result = produceCasCandidates([seed], { SPY: q }, { SPY: candles }, now);
assert.notEqual(result.diagnostics[0].stoppedReason, 'MISSING_VERIFIED_CANDLES');
assert.equal(produceCasCandidates([seed], { SPY: q }, { SPY: candles }, now + 20 * 60_000).signals.length, 0);
for (const file of ['src/hooks/useAutoTraderEngine.ts', 'server/autoTraderExecutor.ts']) {
  assert.match(readFileSync(file, 'utf8'), /produceCasCandidates\(/);
}
console.log('CAS producer: shared wiring, missing-data exclusion, deduplication and cutoff passed');
