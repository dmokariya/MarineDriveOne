import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ActivePosition, LiveTradeSignal } from '../src/types.js';
import {
  LITE_BOOK_VERSION,
  emptyLiteBookState,
  stepLiteBook
} from '../src/utils/marineDriveLiteBook.js';

const NOW = Date.now();

function signal(strategyVersion: string, symbol = 'TEST'): LiveTradeSignal {
  return {
    id: `SIG_${symbol}`,
    symbol,
    category: 'EQUITY_INTRADAY',
    assetName: symbol,
    direction: 'BUY',
    timeframe: '5m',
    entryPrice: 100,
    targetPrice: 110,
    stopLossPrice: 95,
    winProbabilityPct: 50,
    riskRewardRatio: 2,
    confidenceLevel: 'MEDIUM',
    indicatorConfluence: [],
    timestamp: '10:00:00',
    source: 'ALPACA_LIVE',
    dataTimestampMs: NOW,
    spotPriceUsed: 100,
    underlyingSymbol: symbol,
    goldenGateScore: 70,
    netExpectedValueUSD: 100,
    expectedTimeHorizon: '15m',
    strategyVersion,
    status: 'ACTIVE',
    expiresAtMs: NOW + 600000,
    likelihoodCalculation: { expectedValueUSD: 100 } as any,
    zerodhaPayload: { tradingsymbol: symbol, exchange: 'NASDAQ', transaction_type: 'BUY', quantity: 1, order_type: 'LIMIT', product: 'MIS', price: 100 }
  } as unknown as LiveTradeSignal;
}

function openLitePosition(): ActivePosition {
  return {
    id: 'POS_LITE_1',
    orderId: 'LITE_1',
    symbol: 'TEST',
    tradingsymbol: 'TEST',
    exchange: 'NASDAQ',
    direction: 'BUY',
    quantity: 1,
    lotSizeAtEntry: 1,
    entryPrice: 100,
    currentPrice: 100,
    highestPriceReached: 100,
    lowestPriceReached: 100,
    stopLossPrice: 95,
    initialStopLossPrice: 95,
    targetPrice: 110,
    trailingStopLossPrice: 95,
    status: 'OPEN',
    mode: 'SHADOW',
    isPaper: true,
    origin: 'AUTO',
    strategyVersion: 'ORB_BREAKOUT_V1',
    openedAtMs: NOW - 13 * 60000,
    maxAllowedMins: 10,
    holdingTimeMins: 0,
    instrumentToken: 1,
    bidPriceAtEntry: 99.9,
    askPriceAtEntry: 100,
    executableDepthAtEntry: 10,
    entryQuoteTimestampMs: NOW - 13 * 60000,
    quoteSource: 'ALPACA_LIVE',
    isLtpAvailable: true,
    mfe: 0, mae: 0, mfePct: 0, maePct: 0, mfeR: 0, maeR: 0,
    unrealizedPnL: 0, unrealizedPnLPct: 0, pnlInR: 0,
    distanceToSL: 5, distanceToTarget: 10,
    winProbabilityPct: 50,
    durationFormatted: '13:00',
    timestamp: '10:00:00'
  } as unknown as ActivePosition;
}

const liveQuote = {
  source: 'ALPACA_LIVE',
  instrumentToken: 1,
  lotSize: 1,
  timestampMs: NOW,
  lastPrice: 100,
  volume: 1000,
  depth: { buy: [{ price: 99.9, quantity: 10 }], sell: [{ price: 100.1, quantity: 10 }] }
};

test('empty book with no candidates is a no-op', () => {
  const result = stepLiteBook({ atMs: NOW, state: emptyLiteBookState(), candidates: [], quotes: {} });
  assert.equal(result.opened.length, 0);
  assert.equal(result.closed.length, 0);
  assert.equal(result.state.positions.length, 0);
  assert.equal(LITE_BOOK_VERSION, 'MD_LITE_BOOK_V1');
});

test('non-LITE candidates are ignored entirely', () => {
  const result = stepLiteBook({
    atMs: NOW,
    state: emptyLiteBookState(),
    candidates: [signal('MACD_SIGNAL_CROSS_V1'), signal('DONCHIAN_BREAKOUT_V1')],
    quotes: {}
  });
  assert.equal(result.liteCandidates, 0);
  assert.equal(result.opened.length, 0);
  assert.equal(result.rejections.length, 0);
});

test('a LITE candidate without a trustworthy quote never enters', () => {
  const result = stepLiteBook({
    atMs: NOW,
    state: emptyLiteBookState(),
    candidates: [signal('ORB_BREAKOUT_V1')],
    quotes: {}
  });
  assert.equal(result.liteCandidates, 1);
  assert.equal(result.opened.length, 0);
  assert.ok(result.rejections.length >= 1);
});

test('a closed LITE position yields a LITE_V1-tagged outcome and frees the book', () => {
  const result = stepLiteBook({
    atMs: NOW,
    state: { positions: [openLitePosition()], seq: 1 },
    candidates: [],
    quotes: { TEST: liveQuote }
  });
  assert.equal(result.closed.length, 1);
  assert.equal(result.closed[0].book, 'LITE');
  assert.equal(result.closed[0].decisionPolicy, 'LITE_V1');
  assert.equal(result.closed[0].strategyVersion, 'ORB_BREAKOUT_V1');
  assert.equal(result.state.positions.length, 0);
});

test('LITE reaps expired option contracts without fabricating P&L', () => {
  const expired = openLitePosition();
  expired.id = 'POS_LITE_EXPIRED';
  expired.symbol = 'SPY261002C00600000';
  expired.tradingsymbol = 'SPY261002C00600000';

  const live = openLitePosition();
  live.id = 'POS_LITE_LIVE';
  live.symbol = 'TEST';
  live.tradingsymbol = 'TEST';

  const result = stepLiteBook({
    atMs: NOW,
    state: { positions: [expired, live], seq: 2 },
    candidates: [],
    quotes: {}
  });

  assert.equal(result.reapedExpired, 1, 'one expired contract reaped');
  assert.equal(result.closed.length, 0, 'no exit/P&L is fabricated for the expired contract');
  assert.deepEqual(result.state.positions.map((p) => p.id), ['POS_LITE_LIVE']);
  assert.ok(result.rejections.some((r) => r.reason.includes('EXPIRED_CONTRACT_REAPED')));
});
