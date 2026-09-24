import test from 'node:test';
import assert from 'node:assert/strict';
import {
  summarizeEdge,
  concentration,
  directionalExcursionAsymmetry,
  bootstrapMeanCI,
  cohortReport,
  byRegime,
  type EdgeOutcome
} from '../src/utils/tradeEdgeAnalysis.js';
import {
  mfeCaptureReport,
  trailingUpperBound,
  exitEfficiencyByInstrument
} from '../src/utils/exitEfficiencyAnalysis.js';
import { evaluatePromotion } from '../src/utils/promotionScorecard.js';

function edge(o: Partial<EdgeOutcome>): EdgeOutcome {
  return {
    id: o.id ?? 'e', symbol: o.symbol ?? 'SPY', strategyVersion: o.strategyVersion ?? 'ORB_BREAKOUT_V1',
    instrumentType: o.instrumentType ?? 'EQUITY', direction: o.direction ?? 'LONG',
    marketRegime: o.marketRegime ?? 'BULLISH_TREND',
    netPnlUSD: o.netPnlUSD ?? 0, grossPnlUSD: o.grossPnlUSD ?? o.netPnlUSD ?? 0, costsUSD: o.costsUSD ?? 0,
    rMultiple: o.rMultiple ?? 0, mfePct: o.mfePct ?? null, maePct: o.maePct ?? null, timestampMs: o.timestampMs ?? 0
  };
}

test('summarizeEdge computes wins/losses, expectancy and profit factor', () => {
  const s = summarizeEdge([edge({ netPnlUSD: 100, rMultiple: 1 }), edge({ netPnlUSD: -50, rMultiple: -0.5 }), edge({ netPnlUSD: 0, rMultiple: 0 })]);
  assert.equal(s.n, 3);
  assert.equal(s.wins, 1);
  assert.equal(s.losses, 1);
  assert.equal(s.breakevens, 1);
  assert.equal(s.netPnlUSD, 50);
  assert.equal(s.profitFactor, 2);
  assert.equal(s.avgR, 0.1667);
});

test('bootstrapMeanCI is deterministic and brackets the mean', () => {
  const vals = [100, -50, 30, -20, 10];
  const a = bootstrapMeanCI(vals, { seed: 7, iters: 500 });
  const b = bootstrapMeanCI(vals, { seed: 7, iters: 500 });
  assert.deepEqual(a, b);
  assert.ok(a.low <= a.mean && a.mean <= a.high);
  const constant = bootstrapMeanCI([5, 5, 5, 5], { seed: 1, iters: 100 });
  assert.equal(constant.low, 5);
  assert.equal(constant.high, 5);
});

test('concentration flags when net profit is driven by the best trades', () => {
  const c = concentration([edge({ netPnlUSD: 1000 }), edge({ netPnlUSD: -100 }), edge({ netPnlUSD: -100 })]);
  assert.equal(c.netPnlUSD, 800);
  assert.equal(c.top1SharePct, 125);
  assert.equal(c.netFromBestTradeUSD, 1000);
});

test('directionalExcursionAsymmetry detects a tilt and fails closed with few samples', () => {
  const tilted = Array.from({ length: 12 }, () => edge({ mfePct: 12, maePct: -8 }));
  assert.equal(directionalExcursionAsymmetry(tilted).verdict, 'DIRECTIONAL_TILT');
  const few = Array.from({ length: 3 }, () => edge({ mfePct: 12, maePct: -8 }));
  assert.equal(directionalExcursionAsymmetry(few).verdict, 'INSUFFICIENT');
});

test('bootstrapMeanCI on single value and empty are safe', () => {
  assert.equal(bootstrapMeanCI([]).iters, 0);
  const one = bootstrapMeanCI([42], { seed: 3, iters: 50 });
  assert.equal(one.mean, 42);
});

test('cohortReport groups and sorts by expectancy ascending', () => {
  const rows = cohortReport(
    [edge({ marketRegime: 'BULLISH_TREND', netPnlUSD: 50 }), edge({ marketRegime: 'BEARISH_TREND', netPnlUSD: -80 }), edge({ marketRegime: 'BULLISH_TREND', netPnlUSD: 10 })],
    (r) => r.marketRegime
  );
  assert.equal(rows[0].key, 'BEARISH_TREND');
  assert.equal(rows[0].expectancyUSD, -80);
  assert.equal(rows[1].key, 'BULLISH_TREND');
  assert.equal(rows[1].n, 2);
});

test('byRegime splits by market regime', () => {
  const rows = byRegime([edge({ marketRegime: 'A' }), edge({ marketRegime: 'A' }), edge({ marketRegime: 'B' })]);
  assert.equal(rows.length, 2);
});

test('mfeCaptureReport counts givebacks and left-on-table', () => {
  const r = mfeCaptureReport([
    { netPnlUSD: -5, grossPnlUSD: -5, mfeUsd: 100, mfePct: 2, maePct: -1, instrumentType: 'OPTION' },
    { netPnlUSD: 60, grossPnlUSD: 60, mfeUsd: 100, mfePct: 3, maePct: -0.5, instrumentType: 'OPTION' },
    { netPnlUSD: 10, grossPnlUSD: 10, mfeUsd: null, mfePct: null, maePct: null, instrumentType: 'EQUITY' }
  ]);
  assert.equal(r.mfePositive, 2);
  assert.equal(r.gaveBack, 1);
  assert.equal(r.kept, 1);
  assert.equal(r.gaveBackPct, 50);
  assert.equal(r.totalLeftOnTableUSD, 145);
});

test('trailingUpperBound is an optimistic ceiling above actual net', () => {
  const records = [
    { netPnlUSD: -5, grossPnlUSD: -5, mfeUsd: 100, mfePct: 2, maePct: -1, instrumentType: 'OPTION' },
    { netPnlUSD: 60, grossPnlUSD: 60, mfeUsd: 100, mfePct: 3, maePct: -0.5, instrumentType: 'OPTION' }
  ];
  const [p75] = trailingUpperBound(records, [0.25]);
  assert.equal(p75.totalNetUSD, 150);
  assert.ok(p75.deltaVsActualUSD > 0);
});

test('exitEfficiencyByInstrument splits option vs equity', () => {
  const rows = exitEfficiencyByInstrument([
    { netPnlUSD: -5, grossPnlUSD: -5, mfeUsd: 100, mfePct: 2, maePct: -1, instrumentType: 'OPTION' },
    { netPnlUSD: 10, grossPnlUSD: 10, mfeUsd: null, mfePct: null, maePct: null, instrumentType: 'EQUITY' }
  ]);
  assert.equal(rows.length, 2);
});

test('evaluatePromotion passes a strong, broad, attributable sample and fails otherwise', () => {
  const strongEdge = summarizeEdge(Array.from({ length: 120 }, (_, i) => {
    const net = i % 2 === 0 ? 20 : -10;
    return edge({ netPnlUSD: net, grossPnlUSD: net + 0.1, costsUSD: 0.1, rMultiple: i % 2 === 0 ? 0.5 : -0.25 });
  }));
  const ready = evaluatePromotion({
    edge: strongEdge,
    expectancyRCI: { mean: 0.2, low: 0.05, high: 0.4, iters: 2000 },
    expectancyUSDCI: { mean: 5, low: 1, high: 9, iters: 2000 },
    concentration: { top1SharePct: 5, top3SharePct: 10, hhi: 0.01, netFromBestTradeUSD: 20, netPnlUSD: 600 },
    byRegime: [
      { key: 'BULLISH_TREND', n: 60, netPnlUSD: 400, winRatePct: 55, expectancyUSD: 6.6, expectancyR: 0.3, expectancyCI: null },
      { key: 'CHOPPY_SIDEWAYS', n: 60, netPnlUSD: 200, winRatePct: 52, expectancyUSD: 3.3, expectancyR: 0.1, expectancyCI: null }
    ],
    namedStrategySharePct: 80,
    outOfSample: true
  });
  assert.equal(ready.ready, true);

  const weak = evaluatePromotion({
    edge: summarizeEdge([edge({ netPnlUSD: 1000 }), edge({ netPnlUSD: -100 })]),
    expectancyRCI: { mean: -0.2, low: -0.8, high: 0.3, iters: 2000 },
    expectancyUSDCI: { mean: 3, low: -15, high: 24, iters: 2000 },
    concentration: { top1SharePct: 144, top3SharePct: 144, hhi: 0.5, netFromBestTradeUSD: 1000, netPnlUSD: 900 },
    byRegime: [{ key: 'BULLISH_TREND', n: 2, netPnlUSD: 900, winRatePct: 50, expectancyUSD: 450, expectancyR: 0.2, expectancyCI: null }],
    namedStrategySharePct: 21,
    outOfSample: false
  });
  assert.equal(weak.ready, false);
  assert.ok(weak.blockers.length >= 5);
});

console.log('Edge measurement: edge stats, CI, concentration, excursion, exit efficiency, promotion gate verified.');
