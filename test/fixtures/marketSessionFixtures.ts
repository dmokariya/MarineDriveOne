import type { CandleData } from '../../src/types';

/** Generates ISO and epoch ms timestamp for a given IST session date and time */
function createIstTimestamp(dateStr: string, timeStr: string): { iso: string; timestampMs: number } {
  // IST is UTC+05:30
  const [hour, minute] = timeStr.split(':').map(Number);
  const iso = `${dateStr}T${String(hour - 5).padStart(2, '0')}:${String(minute - 30 < 0 ? minute + 30 : minute - 30).padStart(2, '0')}:00.000Z`;
  // Construct UTC date object from components
  const istDate = new Date(`${dateStr}T${timeStr}:00+05:30`);
  return { iso: istDate.toISOString(), timestampMs: istDate.getTime() };
}

/** 
 * Returns a complete, verified two-day candle session (previous day full session + current day opening range).
 * All candles carry DATASET_LIVE_BROKER tier with strict timestamping.
 */
export function getMockBrokerSessionCandles(): CandleData[] {
  const candles: CandleData[] = [];
  const prevDate = '2026-08-27';
  const currDate = '2026-08-28';

  // 1. Previous Day Session (2026-08-27: 09:15 -> 15:30 IST)
  // Low = 24450, High = 24780, PDC = 24650
  const prevTimes = [
    { time: '09:15', open: 24500, high: 24580, low: 24480, close: 24550, vol: 15000 },
    { time: '11:30', open: 24550, high: 24780, low: 24520, close: 24720, vol: 35000 },
    { time: '13:45', open: 24720, high: 24750, low: 24450, close: 24580, vol: 28000 },
    { time: '15:25', open: 24580, high: 24670, low: 24560, close: 24650, vol: 42000 }
  ];

  for (const pt of prevTimes) {
    const { iso, timestampMs } = createIstTimestamp(prevDate, pt.time);
    candles.push({
      time: iso,
      timestamp: timestampMs,
      open: pt.open,
      high: pt.high,
      low: pt.low,
      close: pt.close,
      volume: pt.vol,
      datasetTier: 'DATASET_LIVE_BROKER'
    });
  }

  // 2. Current Day Opening Range (2026-08-28: 09:15, 09:20, 09:25 IST)
  // 15m ORB High = 24720, Low = 24620
  const currTimes = [
    { time: '09:15', open: 24660, high: 24700, low: 24630, close: 24680, vol: 20000 },
    { time: '09:20', open: 24680, high: 24720, low: 24650, close: 24710, vol: 25000 },
    { time: '09:25', open: 24710, high: 24715, low: 24620, close: 24640, vol: 18000 }
  ];

  for (const ct of currTimes) {
    const { iso, timestampMs } = createIstTimestamp(currDate, ct.time);
    candles.push({
      time: iso,
      timestamp: timestampMs,
      open: ct.open,
      high: ct.high,
      low: ct.low,
      close: ct.close,
      volume: ct.vol,
      datasetTier: 'DATASET_LIVE_BROKER'
    });
  }

  return candles;
}

/** Returns realistic 5-level market depth with tight institutional spreads. */
export function getMockBrokerDepthSnapshot(lastPrice = 145.0, lotSize = 65) {
  return {
    buy: [
      { price: +(lastPrice - 0.1).toFixed(2), quantity: lotSize * 4, orders: 3 },
      { price: +(lastPrice - 0.2).toFixed(2), quantity: lotSize * 8, orders: 5 },
      { price: +(lastPrice - 0.35).toFixed(2), quantity: lotSize * 12, orders: 7 },
      { price: +(lastPrice - 0.5).toFixed(2), quantity: lotSize * 15, orders: 9 },
      { price: +(lastPrice - 0.75).toFixed(2), quantity: lotSize * 20, orders: 12 }
    ],
    sell: [
      { price: +(lastPrice + 0.1).toFixed(2), quantity: lotSize * 5, orders: 4 },
      { price: +(lastPrice + 0.25).toFixed(2), quantity: lotSize * 7, orders: 6 },
      { price: +(lastPrice + 0.4).toFixed(2), quantity: lotSize * 10, orders: 8 },
      { price: +(lastPrice + 0.6).toFixed(2), quantity: lotSize * 14, orders: 11 },
      { price: +(lastPrice + 0.8).toFixed(2), quantity: lotSize * 22, orders: 15 }
    ]
  };
}
