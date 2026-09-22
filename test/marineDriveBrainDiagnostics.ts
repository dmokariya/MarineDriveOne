import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BRAIN_MIN_FILTER_LABELED,
  computeBrainDiagnostics,
  type BrainFilterDecision
} from '../src/utils/marineDriveBrainDiagnostics.js';
import type { EmpiricalTradeOutcome } from '../src/utils/probabilityCalibrator.js';

const NOW = Date.UTC(2026, 8, 22, 12, 0, 0);

interface PaperKnobs {
  id?: string;
  direction?: 'BUY' | 'SELL';
  entry?: number;
  exit?: number;
  mfePct?: number | null;
  mfeUSD?: number | null;
  net?: number;
  costs?: number;
  regime?: string;
  vol?: number;
  strategy?: string;
  quoteSource?: string;
}

function paper(k: PaperKnobs = {}): EmpiricalTradeOutcome {
  const direction = k.direction ?? 'BUY';
  const entry = k.entry ?? 100;
  const exit = k.exit ?? 101;
  const net = k.net ?? 8;
  return {
    id: k.id ?? 'e1',
    strategyVersion: k.strategy ?? 'S',
    symbol: 'AAPL',
    category: 'EQUITY_INTRADAY',
    marketRegime: (k.regime ?? 'BULLISH_TREND') as any,
    timeBucket: 'MIDDAY_CONSOLIDATION',
    entryPrice: entry,
    exitPrice: exit,
    quantity: 1,
    grossPnlUSD: net,
    netPnlUSD: net,
    rMultiple: net / 250,
    costsUSD: k.costs ?? 0,
    result: net > 0 ? 'WIN' : net < 0 ? 'LOSS' : 'BREAKEVEN',
    timestampMs: NOW,
    tradingMode: 'SHADOW',
    isExecutionVerified: 1,
    quoteSource: k.quoteSource ?? 'ALPACA_LIVE',
    depthAvailable: 1,
    executionQuality: 'VERIFIED_SHADOW',
    origin: 'AUTO',
    evidenceProof: {
      direction,
      openedAtMs: NOW - 60000,
      instrumentToken: 1,
      exitInstrumentToken: 1,
      lotSizeAtEntry: 1,
      bidPriceAtEntry: direction === 'BUY' ? entry - 0.1 : entry,
      askPriceAtEntry: direction === 'BUY' ? entry : entry + 0.1,
      bidPriceAtExit: direction === 'BUY' ? exit : exit - 0.1,
      askPriceAtExit: direction === 'BUY' ? exit + 0.1 : exit,
      executableDepthAtEntry: 10,
      executableDepthAtExit: 10,
      entryQuoteTimestampMs: NOW - 60000,
      exitQuoteTimestampMs: NOW
    },
    capitalProductivityMetrics: { MFE_PCT: k.mfePct ?? null, MFE_INR: k.mfeUSD ?? null } as any,
    ...(k.vol !== undefined ? { volatilityPct: k.vol } : {})
  } as unknown as EmpiricalTradeOutcome;
}

function decision(overrides: Partial<BrainFilterDecision> = {}): BrainFilterDecision {
  return { outcome: 'ACCEPTED', counterfactualNetPnlUSD: null, ...overrides };
}

test('missing MFE is insufficient, never a fabricated bad-entry claim', () => {
  const d = computeBrainDiagnostics([paper({ mfePct: null, mfeUSD: null, net: -1 })], []);
  assert.equal(d.entries.verdict, 'INSUFFICIENT');
  assert.equal(d.mayAlterTrading, false);
  assert.ok(d.entries.answer.includes('INSUFFICIENT'));
});

test('MFE≤0 is a dead entry; MFE>0 is not', () => {
  const d = computeBrainDiagnostics([
    paper({ id: 'a', mfePct: 0, mfeUSD: 0, net: -1, exit: 99 }),
    paper({ id: 'b', mfePct: 1.2, mfeUSD: 120, net: 2, exit: 101 })
  ], []);
  assert.equal(d.entries.neverFavorable, 1);
  assert.equal(d.entries.hadFavorable, 1);
  assert.equal(d.entries.verdict, 'MIXED');
});

test('meaningful MFE given back is an exit problem, not an entry problem', () => {
  const d = computeBrainDiagnostics([
    paper({ id: 'g', mfePct: 1.5, mfeUSD: 150, net: -2, exit: 99 })
  ], []);
  assert.equal(d.entries.hadFavorable, 1);
  assert.equal(d.exits.giveback, 1);
  assert.equal(d.exits.verdict, 'YES');
});

test('untrusted rows cannot enter entry/exit/condition answers', () => {
  const d = computeBrainDiagnostics([
    paper({ id: 'u', mfePct: 0, quoteSource: 'ESTIMATED_TICK' as any })
  ], []);
  assert.equal(d.entries.observed, 0);
  assert.equal(d.conditions.observed, 0);
});

test('condition slice requires N≥5 and splits strategy×regime×direction×vol×cost', () => {
  const rows = Array.from({ length: 5 }, (_, i) => paper({
    id: `w${i}`,
    net: -3,
    costs: 5,
    direction: 'SELL',
    regime: 'CHOPPY_SIDEWAYS',
    vol: 4
  }));
  const d = computeBrainDiagnostics(rows, []);
  assert.equal(d.conditions.verdict, 'YES');
  assert.equal(d.conditions.worst[0].direction, 'SHORT');
  assert.equal(d.conditions.worst[0].volatility, 'HIGH');
  assert.equal(d.conditions.worst[0].cost, 'HIGH');
  assert.equal(d.conditions.worst[0].n, 5);
});

test('filter effect is insufficient until labeled counterfactuals meet the bar', () => {
  const unlabeled = computeBrainDiagnostics([], [decision()]);
  assert.equal(unlabeled.filter.verdict, 'INSUFFICIENT');
  const labeled = Array.from({ length: BRAIN_MIN_FILTER_LABELED }, (_, i) => decision({
    outcome: i < 12 ? 'ACCEPTED' : 'REJECTED',
    counterfactualNetPnlUSD: i < 12 ? 2 : -3
  }));
  const d = computeBrainDiagnostics([], labeled);
  assert.equal(d.filter.verdict, 'YES');
  assert.ok((d.filter.acceptedExpectancyUSD ?? 0) > (d.filter.rejectedExpectancyUSD ?? 0));
});

test('lookahead cannot occur: unlabeled rejections do not count as missed winners', () => {
  const d = computeBrainDiagnostics([], [decision({ outcome: 'REJECTED', counterfactualNetPnlUSD: null })]);
  assert.equal(d.filter.labeled, 0);
  assert.equal(d.filter.missedWinnerRatePct, 0);
});

test('one-sided counterfactuals cannot produce a false filter verdict', () => {
  const rejectedOnly = Array.from({ length: BRAIN_MIN_FILTER_LABELED + 5 }, () =>
    decision({ outcome: 'REJECTED', counterfactualNetPnlUSD: -3 }));
  const acceptedUnlabeled = Array.from({ length: 5 }, () =>
    decision({ outcome: 'ACCEPTED', counterfactualNetPnlUSD: null }));
  const d = computeBrainDiagnostics([], [...rejectedOnly, ...acceptedUnlabeled]);
  assert.equal(d.filter.verdict, 'INSUFFICIENT');
  assert.equal(d.filter.acceptedExpectancyUSD, null);
  assert.ok(d.filter.rejectedExpectancyUSD !== null);
  assert.equal(d.filter.falseAcceptanceRatePct, 0);
});
