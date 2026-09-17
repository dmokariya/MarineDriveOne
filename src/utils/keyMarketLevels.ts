import { CandleData } from '../types';
import { etDateKey, etMinutesOfDay } from './etClock';

export interface VerifiedKeyMarketLevels {
  status: 'VERIFIED' | 'UNVERIFIED';
  reason: string;
  orb15mHigh: number;
  orb15mLow: number;
  pdh: number;
  pdl: number;
  pdc: number;
  pivotPoint: number;
  cprTop: number;
  cprBottom: number;
}

const EMPTY_LEVELS: Omit<VerifiedKeyMarketLevels, 'reason'> = {
  status: 'UNVERIFIED',
  orb15mHigh: 0,
  orb15mLow: 0,
  pdh: 0,
  pdl: 0,
  pdc: 0,
  pivotPoint: 0,
  cprTop: 0,
  cprBottom: 0
};

const round = (value: number) => +value.toFixed(2);
const toMs = (timestamp: number) => timestamp < 10_000_000_000 ? timestamp * 1000 : timestamp;
const sessionDate = (timestamp: number) => etDateKey(toMs(timestamp));
const sessionMinute = (timestamp: number) => etMinutesOfDay(toMs(timestamp));

const isVerifiedCandle = (candle: CandleData) =>
  !candle.isDemoOnly &&
  (candle.datasetTier === 'DATASET_LIVE_BROKER' || candle.datasetTier === 'DATASET_LIVE_TICK_SHADOW') &&
  Number.isFinite(candle.timestamp) && candle.timestamp > 0 &&
  [candle.open, candle.high, candle.low, candle.close].every(value => Number.isFinite(value) && value > 0) &&
  candle.high >= candle.low;

/** Calculates context only from explicitly broker-backed candles; it never fabricates absent levels. */
export function calculateVerifiedKeyMarketLevels(candles: CandleData[]): VerifiedKeyMarketLevels {
  if (candles.some(candle => !isVerifiedCandle(candle))) {
    return { ...EMPTY_LEVELS, reason: 'All candles must be timestamped, broker-backed, and non-synthetic.' };
  }

  const sorted = [...candles].sort((a, b) => a.timestamp - b.timestamp);
  const sessionDates = [...new Set(sorted.map(candle => sessionDate(candle.timestamp)))];
  if (sessionDates.length < 2) {
    return { ...EMPTY_LEVELS, reason: 'Current and previous trading-session candles are required.' };
  }

  const currentDate = sessionDates.at(-1)!;
  const previousDate = sessionDates.at(-2)!;
  const previous = sorted.filter(candle => sessionDate(candle.timestamp) === previousDate);
  const openingRange = sorted.filter(candle => {
    const minute = sessionMinute(candle.timestamp);
    return sessionDate(candle.timestamp) === currentDate && minute >= 9 * 60 + 30 && minute < 9 * 60 + 45;
  });

  if (!previous.length || openingRange.length < 3 || sessionMinute(openingRange[0].timestamp) !== 9 * 60 + 30) {
    return { ...EMPTY_LEVELS, reason: 'Previous-session data and three 5-minute candles from 09:30 ET are required.' };
  }

  const intervalMinutes = (toMs(openingRange[1].timestamp) - toMs(openingRange[0].timestamp)) / 60_000;
  const coveredUntil = sessionMinute(openingRange.at(-1)!.timestamp) + intervalMinutes;
  if (!Number.isFinite(intervalMinutes) || intervalMinutes <= 0 || intervalMinutes > 5 || coveredUntil < 9 * 60 + 45) {
    return { ...EMPTY_LEVELS, reason: 'Opening-range candles do not cover the full 09:30–09:45 ET window.' };
  }

  const pdh = Math.max(...previous.map(candle => candle.high));
  const pdl = Math.min(...previous.map(candle => candle.low));
  const pdc = previous.at(-1)!.close;
  const pivotPoint = (pdh + pdl + pdc) / 3;
  const centralBottom = (pdh + pdl) / 2;
  const centralTop = 2 * pivotPoint - centralBottom;

  return {
    status: 'VERIFIED',
    reason: `Broker-backed levels from ${previousDate} and the ${currentDate} opening range.`,
    orb15mHigh: round(Math.max(...openingRange.map(candle => candle.high))),
    orb15mLow: round(Math.min(...openingRange.map(candle => candle.low))),
    pdh: round(pdh),
    pdl: round(pdl),
    pdc: round(pdc),
    pivotPoint: round(pivotPoint),
    cprTop: round(Math.max(centralBottom, centralTop)),
    cprBottom: round(Math.min(centralBottom, centralTop))
  };
}
