// test/portfolioPnlSummary.ts
// Verifies the always-visible portfolio strip's pure aggregation and the
// "why is nothing trading?" explainer:
// - books stay separate and only `total` sums them,
// - Today uses the America/New_York day boundary,
// - a stopped executor / closed market / quota is stated before cycle noise,
// - disposition counts are ranked and OPENED is never reported as a block.

import test from 'node:test';
import assert from 'node:assert/strict';
import type { QuantTradeRecord } from '../src/utils/quantMemory';
import { emptyDispositionCounts, type DispositionFunnel } from '../src/utils/autoTraderDisposition';
import {
  buildTradingStatusExplainer,
  summarizePortfolioPnl,
  topDispositionReasons
} from '../src/utils/portfolioPnlSummary';

// 2026-11-16 10:00 ET (Monday, regular session).
const NOW = Date.parse('2026-11-16T15:00:00Z');

function record(overrides: Partial<QuantTradeRecord>): QuantTradeRecord {
  return {
    id: 'x',
    tradingMode: 'SHADOW',
    symbol: 'SPY261127C00752000',
    category: 'INDEX_FNO',
    strategyVersion: 'TEST_V1',
    direction: 'BUY',
    entryPrice: 1,
    exitPrice: 1,
    quantity: 1,
    grossPnL: 0,
    transactionCosts: 0,
    slippageIncurred: 0,
    realizedPnL: 0,
    realizedPnLPct: 0,
    result: 'BREAKEVEN',
    exitReason: 'TEST',
    openedAtTime: '',
    closedAtTime: '',
    holdingTimeMins: 0,
    winProbabilityPctAtEntry: 0,
    lessonLearned: '',
    origin: 'AUTO',
    quoteSource: 'ALPACA_LIVE',
    verificationStatus: 'VERIFIED_SHADOW',
    ...overrides
  } as QuantTradeRecord;
}

function funnel(overrides: {
  scanned?: number;
  eligible?: number;
  selected?: number;
  opened?: number;
  byDisposition?: Record<string, number>;
}): DispositionFunnel {
  const counts = emptyDispositionCounts();
  for (const [key, value] of Object.entries(overrides.byDisposition ?? {})) {
    (counts as Record<string, number>)[key] = value;
  }
  return {
    scanned: overrides.scanned ?? 10,
    eligible: overrides.eligible ?? 0,
    selected: overrides.selected ?? 0,
    attempted: 0,
    opened: overrides.opened ?? 0,
    byDisposition: counts,
    rejections: []
  };
}

test('books stay separate; total is their sum; Today uses the ET day boundary', () => {
  const live = [
    record({ id: 'l1', tradingMode: 'LIVE', realizedPnL: 50, closedAtMs: Date.parse('2026-11-16T14:00:00Z') }), // 09:00 ET today
    record({ id: 'l2', tradingMode: 'LIVE', realizedPnL: -20, closedAtMs: Date.parse('2026-11-16T02:00:00Z') })  // 21:00 ET yesterday
  ];
  const shadow = [
    record({ id: 's1', realizedPnL: 10, closedAtMs: Date.parse('2026-11-16T15:30:00Z') }),
    record({ id: 's2', realizedPnL: -5, closedAtMs: Date.parse('2026-11-14T15:00:00Z') })
  ];
  const lite = [
    { netPnlUSD: 7, closedAtMs: Date.parse('2026-11-16T16:00:00Z') },
    { netPnlUSD: -3, closedAtMs: Date.parse('2026-11-10T16:00:00Z') }
  ];

  const s = summarizePortfolioPnl({ liveTrades: live, shadowTrades: shadow, liteTrades: lite, nowMs: NOW });

  assert.equal(s.allTime.live.netUSD, 30);
  assert.equal(s.allTime.shadow.netUSD, 5);
  assert.equal(s.allTime.lite.netUSD, 4);
  assert.equal(s.allTime.total.netUSD, 39, 'total sums the three books');
  assert.equal(s.allTime.total.trades, 6);

  assert.equal(s.today.live.netUSD, 50, 'yesterday 21:00 ET is not today');
  assert.equal(s.today.shadow.netUSD, 10);
  assert.equal(s.today.lite.netUSD, 7);
  assert.equal(s.today.total.netUSD, 67);
  assert.equal(s.today.total.trades, 3);
  assert.equal(s.today.total.wins, 3);
});

test('dateStr wins over the timestamp when present', () => {
  const row = record({ realizedPnL: 25, dateStr: '2026-11-16', closedAtMs: Date.parse('2026-11-10T15:00:00Z') });
  const s = summarizePortfolioPnl({ liveTrades: [], shadowTrades: [row], liteTrades: [], nowMs: NOW });
  assert.equal(s.today.shadow.netUSD, 25, 'the record ET date key decides today');
  assert.equal(s.allTime.shadow.netUSD, 25);
});

test('disposition reasons are ranked, bounded, and never list OPENED', () => {
  const f = funnel({ byDisposition: { REJECTED_QUOTE: 8, REJECTED_POLICY: 3, OPENED: 5, MARKET_SESSION_CLOSED: 9 } });
  const top = topDispositionReasons(f, 2);
  assert.deepEqual(top.map((r) => r.disposition), ['REJECTED_QUOTE', 'REJECTED_POLICY']);
  assert.equal(top[0].count, 8);
  assert.equal(topDispositionReasons(null).length, 0);
});

test('explainer states the real blocker before cycle details', () => {
  const stopped = buildTradingStatusExplainer({ desiredRunning: false, actual: 'RUNNING', nowMs: NOW });
  assert.equal(stopped.tone, 'idle');
  assert.match(stopped.headline, /stopped/i);

  const stalled = buildTradingStatusExplainer({ desiredRunning: true, actual: 'STALLED', stallReason: 'no heartbeat', nowMs: NOW });
  assert.equal(stalled.tone, 'bad');
  assert.match(stalled.detail, /no heartbeat/);

  const closed = buildTradingStatusExplainer({ desiredRunning: true, actual: 'RUNNING', marketOpen: false, nowMs: NOW });
  assert.match(closed.headline, /market is closed/i);

  const quota = buildTradingStatusExplainer({
    desiredRunning: true, actual: 'RUNNING', marketOpen: true,
    sessionTradesCount: 50, targetSessionTrades: 50, nowMs: NOW
  });
  assert.match(quota.headline, /quota/i);

  const noCycle = buildTradingStatusExplainer({ desiredRunning: true, actual: 'RUNNING', lastCycleAtMs: null, nowMs: NOW });
  assert.match(noCycle.headline, /not completed a cycle/i);
});

test('explainer names the dominant block when candidates were scanned', () => {
  const f = funnel({
    scanned: 234,
    eligible: 0,
    byDisposition: { REJECTED_QUOTE: 180, REJECTED_POLICY: 40, REJECTED_RISK: 14 }
  });
  const result = buildTradingStatusExplainer({
    desiredRunning: true, actual: 'RUNNING', marketOpen: true,
    lastCycleAtMs: NOW - 4_000, cycleCount: 12,
    lastSummary: { candidatesScanned: 234, candidatesEligible: 0, entriesExecuted: 0, quotesRequested: 500, quotesTrusted: 120 },
    lastDisposition: f,
    nowMs: NOW
  });
  assert.equal(result.tone, 'idle');
  assert.match(result.headline, /0 of 234/);
  assert.match(result.detail, /no trusted quote\/depth ×180/);
  assert.match(result.detail, /score\/EV\/spread gates ×40/);
});

test('explainer reports a genuine open and a quiet but healthy cycle', () => {
  const opened = buildTradingStatusExplainer({
    desiredRunning: true, actual: 'RUNNING', marketOpen: true,
    lastCycleAtMs: NOW - 2_000, cycleCount: 3,
    lastSummary: { candidatesScanned: 10, candidatesEligible: 2, entriesExecuted: 1 },
    nowMs: NOW
  });
  assert.equal(opened.tone, 'ok');
  assert.match(opened.headline, /1 trade opened/);

  const quiet = buildTradingStatusExplainer({
    desiredRunning: true, actual: 'RUNNING', marketOpen: true,
    lastCycleAtMs: NOW - 2_000,
    lastSummary: { candidatesScanned: 0, candidatesEligible: 0, entriesExecuted: 0 },
    nowMs: NOW
  });
  assert.match(quiet.headline, /no candidates/i);
});
