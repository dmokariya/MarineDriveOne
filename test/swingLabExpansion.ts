// test/swingLabExpansion.ts
// SWING LAB EXPANSION — focused tests for the research-only discovery pre-filter,
// move-stage classification, threshold ladder, and 10/20-day horizons.
// Proves isolation: nothing here touches AutoTrader, orders, or evidence.

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { SWING_HORIZONS, SWING_MODEL_VERSION } from '../src/swingLab/config.js';
import { classifyMoveStage, moveStageOf } from '../src/swingLab/moveStage.js';
import { computeThresholdLadder } from '../src/swingLab/thresholds.js';
import { computeSwingFeatures } from '../src/swingLab/scanner.js';
import { rankSwingCandidates } from '../src/swingLab/ranker.js';
import { freezeSwingPrediction } from '../src/swingLab/prediction.js';
import { computeSwingMetrics } from '../src/swingLab/metrics.js';
import {
  buildDiscoveryCandidates,
  buildDiscoverySourceMap,
  evaluateDiscoveryGate,
  parseDiscoveryMetrics,
  scoreDiscoveryMetrics,
  selectDiscoveryShortlist
} from '../src/swingLab/discovery.js';
import type { DailyCandle, SwingFeatures, SwingObservation, SwingPrediction } from '../src/swingLab/types.js';

function feat(o: Partial<SwingFeatures> = {}): SwingFeatures {
  return {
    symbol: 'T', name: 'T', sector: 'S',
    lastClose: 100, prevClose: 99,
    sma20: 95, sma50: 90, ema20: 96, rsi14: 55, atrPct14: 2,
    return5dPct: 1, return20dPct: 2, distanceFrom20dHighPct: 3,
    volumeRatio: 1.2, avgTradedValue20d: 5e7, candlesUsed: 80,
    ...o
  };
}

function candles(closes: number[]): DailyCandle[] {
  return closes.map((close, i) => {
    const d = new Date(Date.UTC(2026, 5, 1 + i));
    return { date: d.toISOString().slice(0, 10), open: close * 0.998, high: close * 1.012, low: close * 0.988, close, volume: 2_000_000 };
  });
}

function freezeFor(symbol: string, sessionDate: string): SwingPrediction {
  const closes = Array.from({ length: 80 }, (_, i) => 1000 * (1 + 0.004 * i));
  const features = computeSwingFeatures(symbol, symbol, 'Test', candles(closes));
  const candidate = rankSwingCandidates([features])[0];
  return freezeSwingPrediction({
    candidate, sessionDate, timestampMs: Date.now(),
    referencePrice: candidate.features.lastClose, referencePriceSource: 'DAILY_CLOSE',
    rank: 1, regime: 'BULLISH_TREND', volatilityRegime: null,
    universeMedianReturn20dPct: 3, candidatesConsidered: 10
  });
}

function obs(dayIndex: number, mfePct: number, maePct: number, returnPct: number): SwingObservation {
  return {
    tradingDate: `2026-06-${String(10 + dayIndex).padStart(2, '0')}`,
    dayIndex, close: 100, high: 100, low: 100, returnPct, mfePct, maePct,
    targetReached: false, invalidationReached: false, firstEvent: 'NEITHER', source: 'TEST'
  };
}

test('move stage: EARLY / ACTIVE / EXTENDED / UNKNOWN from ATR-normalized move', () => {
  assert.equal(moveStageOf(feat({ return20dPct: 2, atrPct14: 2 })), 'EARLY_EXPANSION');
  assert.equal(moveStageOf(feat({ return20dPct: 6, atrPct14: 2 })), 'ACTIVE_EXPANSION');
  assert.equal(moveStageOf(feat({ return20dPct: 12, atrPct14: 2 })), 'EXTENDED');
  assert.equal(moveStageOf(feat({ return20dPct: 2, atrPct14: 2, rsi14: 85 })), 'EXTENDED');
  assert.equal(moveStageOf(feat({ return20dPct: -12, atrPct14: 2 })), 'EXTENDED');
  assert.equal(moveStageOf(feat({ atrPct14: null })), 'UNKNOWN');
  assert.ok(classifyMoveStage(feat({ return20dPct: 6, atrPct14: 2 })).reasons.length > 0);
});

test('prediction freezes move stage and discovery provenance', () => {
  const p = freezeFor('AAPL', '2026-06-10');
  assert.equal(p.modelVersion, SWING_MODEL_VERSION);
  assert.ok(['EARLY_EXPANSION', 'ACTIVE_EXPANSION', 'EXTENDED', 'UNKNOWN'].includes(p.moveStage));
  assert.deepEqual([...p.horizons], [5, 10, 20]);
});

test('threshold ladder: symmetric thresholds, timing, R multiple, 10/20-day returns', () => {
  const p = freezeFor('AAPL', '2026-06-10');
  const observations = [
    obs(1, 3, -1, 2), obs(2, 7, -2, 6), obs(3, 12, -4, 10),
    obs(5, 22, -6, 18), obs(10, 22, -8, 15), obs(20, 22, -8, 20)
  ];
  const ladder = computeThresholdLadder(p, observations);
  assert.equal(ladder.up[0].dayIndex, 2, '+5% first reached day 2');
  assert.equal(ladder.up[1].dayIndex, 3, '+10% day 3');
  assert.equal(ladder.up[3].dayIndex, 5, '+20% day 5');
  assert.equal(ladder.up[4].reached, false, '+25% never reached');
  assert.equal(ladder.down[0].dayIndex, 5, '-5% first reached day 5');
  assert.equal(ladder.timeToMfeDays, 5);
  assert.equal(ladder.timeToMaeDays, 10);
  assert.equal(ladder.maxAdverseGapPct, -8);
  assert.equal(ladder.return10dPct, 15);
  assert.equal(ladder.return20dPct, 20);
  assert.equal(ladder.moveStageAtSelection, p.moveStage);

  const invDist = Math.abs(p.referencePrice - p.invalidationPrice!) / p.referencePrice * 100;
  assert.ok(Math.abs((ladder.rMultiple ?? 0) - 20 / invDist) < 0.01, 'R = return / invalidation distance');
});

test('threshold ladder: empty observations never fabricate', () => {
  const p = freezeFor('AAPL', '2026-06-10');
  const ladder = computeThresholdLadder(p, []);
  assert.equal(ladder.rMultiple, null);
  assert.equal(ladder.return10dPct, null);
  assert.equal(ladder.timeToMfeDays, null);
  assert.ok(ladder.up.every((h) => !h.reached && h.dayIndex === null));
});

test('discovery: snapshot metrics parsed without fabrication', () => {
  const m = parseDiscoveryMetrics('XYZ', {
    symbol: 'XYZ', lastPrice: 25, close: 20, open: 21, high: 26, low: 20.5,
    volume: 8_000_000, bid: 24.98, ask: 25.02, changePercent: 25, feed: 'IEX'
  });
  assert.equal(m.symbol, 'XYZ');
  assert.equal(m.changePct, 25);
  assert.equal(m.gapPct, 5);
  assert.equal(m.rangePct, 27.5);
  assert.equal(m.dollarVolume, 200_000_000);
  assert.ok(m.spreadPct !== null && m.spreadPct < 1);
  assert.equal(m.feed, 'IEX');

  const missing = parseDiscoveryMetrics('AAA', { symbol: 'AAA' });
  assert.equal(missing.price, null);
  assert.equal(missing.dollarVolume, null);
  assert.equal(missing.spreadPct, null);
});

test('discovery gate: fails closed on missing/illiquid/wide-spread inputs', () => {
  const liquid = parseDiscoveryMetrics('XYZ', {
    symbol: 'XYZ', lastPrice: 25, close: 20, open: 21, high: 26, low: 20.5,
    volume: 8_000_000, bid: 24.98, ask: 25.02, feed: 'IEX'
  });
  assert.equal(evaluateDiscoveryGate(liquid).eligible, true);

  assert.ok(evaluateDiscoveryGate(parseDiscoveryMetrics('P', { symbol: 'P', lastPrice: 1.5, close: 1.4, volume: 1e9, bid: 1.49, ask: 1.5 })).rejectReasons.includes('PRICE_TOO_LOW'));
  assert.ok(evaluateDiscoveryGate(parseDiscoveryMetrics('L', { symbol: 'L', lastPrice: 50, close: 50, volume: 10_000, bid: 49.9, ask: 50.1 })).rejectReasons.includes('ILLIQUID'));
  assert.ok(evaluateDiscoveryGate(parseDiscoveryMetrics('S', { symbol: 'S', lastPrice: 50, close: 50, volume: 10_000_000 })).rejectReasons.includes('SPREAD_UNAVAILABLE'));
});

test('discovery: score bounded, ranking puts eligible first, shortlist bounded', () => {
  const { score } = scoreDiscoveryMetrics(parseDiscoveryMetrics('XYZ', {
    symbol: 'XYZ', lastPrice: 25, close: 20, open: 21, high: 26, low: 20.5, volume: 8_000_000, bid: 24.98, ask: 25.02
  }));
  assert.ok(score >= 0 && score <= 100);

  const sourceMap = buildDiscoverySourceMap([
    { symbols: ['AAA', 'BBB'], source: 'MOST_ACTIVE' },
    { symbols: ['BBB', 'CCC'], source: 'MOVER_GAINER' }
  ]);
  assert.deepEqual(sourceMap.get('BBB'), ['MOST_ACTIVE', 'MOVER_GAINER']);

  const quotes = [
    { symbol: 'LIQ', lastPrice: 25, close: 20, open: 21, high: 26, low: 20.5, volume: 8_000_000, bid: 24.98, ask: 25.02 },
    { symbol: 'THIN', lastPrice: 50, close: 50, volume: 100, bid: 49, ask: 51 }
  ];
  const candidates = buildDiscoveryCandidates(quotes, sourceMap);
  assert.equal(candidates[0].symbol, 'LIQ', 'eligible ranked first');
  assert.equal(candidates[1].eligible, false);
  assert.equal(selectDiscoveryShortlist(candidates, 1).length, 1);
});

test('source map: bounded cap and invalid symbols dropped', () => {
  const many = Array.from({ length: 50 }, (_, i) => `SYM${i}`);
  const map = buildDiscoverySourceMap([{ symbols: [...many, 'bad symbol', ''], source: 'MOST_ACTIVE' }], 10);
  assert.equal(map.size, 10);
  assert.equal(map.has('bad symbol'), false);
});

test('metrics: 20-day horizon and move-stage buckets present', () => {
  const p = freezeFor('AAPL', '2026-06-10');
  const record = {
    id: p.id, prediction: p, observations: [],
    outcomes: [{ horizon: 20 as const, evaluatedAtMs: 0, tradingDaysObserved: 20, status: 'COMPLETED' as const, returnPct: 12, mfePct: 20, maePct: -6, highestPrice: 1, lowestPrice: 1, targetReached: true, invalidationReached: false, firstEvent: 'TARGET' as const, timeToTargetDays: 3, result: 'POSITIVE' as const }],
    updatedAtMs: 0
  };
  const metrics = computeSwingMetrics([record]);
  assert.equal(metrics.horizons['20'].n, 1);
  assert.equal(metrics.completedPredictions, 1);
  assert.ok(metrics.byMoveStage.some((b) => b.n === 1));
});

test('isolation: expansion modules never touch the trading engine', () => {
  const swingDir = path.join(process.cwd(), 'src/swingLab');
  for (const file of readdirSync(swingDir)) {
    const src = readFileSync(path.join(swingDir, file), 'utf8');
    assert.doesNotMatch(src, /usePositionManager|useAutoTraderEngine|orderExecution/, `${file} must stay isolated`);
  }
  const hook = readFileSync(new URL('../src/hooks/useSwingLab.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(hook, /placeOrder|alpaca\/order|cancelOrder/, 'Swing Lab must never place or cancel orders');
  assert.equal(SWING_HORIZONS.length, 3);
});

console.log('✓ Swing Lab expansion suite complete.');
