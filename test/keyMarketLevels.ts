import test from 'node:test';
import assert from 'node:assert/strict';
import { CandleData } from '../src/types';
import { calculateVerifiedKeyMarketLevels } from '../src/utils/keyMarketLevels';

const timestamp = (iso: string) => Date.parse(iso);
const candle = (iso: string, open: number, high: number, low: number, close: number): CandleData => ({
  time: iso,
  timestamp: timestamp(iso),
  open,
  high,
  low,
  close,
  volume: 1000,
  datasetTier: 'DATASET_LIVE_TICK_SHADOW'
});

test('derives previous-day, CPR, and complete 15-minute ORB from broker-backed candles', () => {
  const result = calculateVerifiedKeyMarketLevels([
    candle('2026-08-27T14:00:00.000Z', 100, 110, 95, 105),  // 10:00 ET previous session
    candle('2026-08-27T19:00:00.000Z', 105, 112, 98, 108),  // 15:00 ET previous session
    candle('2026-08-28T13:30:00.000Z', 108, 111, 107, 110), // 09:30 ET open
    candle('2026-08-28T13:35:00.000Z', 110, 114, 109, 113), // 09:35 ET
    candle('2026-08-28T13:40:00.000Z', 113, 115, 108, 109)  // 09:40 ET
  ]);

  assert.equal(result.status, 'VERIFIED');
  assert.deepEqual(
    { pdh: result.pdh, pdl: result.pdl, pdc: result.pdc, orbHigh: result.orb15mHigh, orbLow: result.orb15mLow },
    { pdh: 112, pdl: 95, pdc: 108, orbHigh: 115, orbLow: 107 }
  );
  assert.equal(result.pivotPoint, 105);
  assert.equal(result.cprBottom, 103.5);
  assert.equal(result.cprTop, 106.5);
});

test('fails closed instead of inventing previous-day levels', () => {
  const result = calculateVerifiedKeyMarketLevels([
    candle('2026-08-28T03:45:00.000Z', 108, 111, 107, 110)
  ]);
  assert.equal(result.status, 'UNVERIFIED');
  assert.equal(result.pdh, 0);
  assert.equal(result.orb15mHigh, 0);
});

test('rejects synthetic or incomplete opening-range evidence', () => {
  const synthetic = candle('2026-08-27T03:45:00.000Z', 100, 110, 95, 105);
  synthetic.datasetTier = 'DATASET_SYNTHETIC_RESEARCH';
  assert.equal(calculateVerifiedKeyMarketLevels([
    synthetic,
    candle('2026-08-28T03:45:00.000Z', 108, 111, 107, 110)
  ]).status, 'UNVERIFIED');

  assert.equal(calculateVerifiedKeyMarketLevels([
    candle('2026-08-27T03:45:00.000Z', 100, 110, 95, 105),
    candle('2026-08-28T03:50:00.000Z', 108, 111, 107, 110)
  ]).status, 'UNVERIFIED');
});
