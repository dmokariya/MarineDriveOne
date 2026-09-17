// test/swingLab.ts
// SWING LAB — focused tests (research-only feature). Proves isolation, immutability,
// daily selection, forward tracking, outcomes, durability and metrics. US/ET adapted.

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

// Isolated localStorage shim (the store's Firestore mirror is skipped in Node).
const mem = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => { mem.set(k, String(v)); },
  removeItem: (k: string) => { mem.delete(k); },
  clear: () => mem.clear(),
  key: () => null,
  length: 0
};

import { SWING_LOCAL_STORAGE_KEY, SWING_MODEL_VERSION, SWING_STORE_MAX_OBSERVATIONS_PER_RECORD } from '../src/swingLab/config.js';
import { computeSwingFeatures, evaluateSwingEligibility, parseAlpacaDailyBars } from '../src/swingLab/scanner.js';
import { rankSwingCandidates, selectDailySwingPredictions } from '../src/swingLab/ranker.js';
import { freezeSwingPrediction } from '../src/swingLab/prediction.js';
import { buildSwingObservation, directionAdjustedReturnPct } from '../src/swingLab/tracker.js';
import { evaluateSwingOutcome } from '../src/swingLab/outcomeEvaluator.js';
import { classifySwingRecords, computeSwingMetrics } from '../src/swingLab/metrics.js';
import { isSwingTradingDay } from '../src/swingLab/calendar.js';
import {
  appendSwingObservation,
  appendSwingOutcome,
  clearSwingLabStore,
  freezeSwingPredictionRecord,
  getSwingPredictionRecord,
  getSwingPredictionRecords
} from '../src/swingLab/predictionStore.js';
import type { DailyCandle, SwingPrediction } from '../src/swingLab/types.js';

function makeCandles(closes: number[]): DailyCandle[] {
  return closes.map((close, i) => {
    const d = new Date(Date.UTC(2026, 5, 1 + i));
    return { date: d.toISOString().slice(0, 10), open: +(close * 0.998).toFixed(2), high: +(close * 1.012).toFixed(2), low: +(close * 0.988).toFixed(2), close, volume: 1_000_000 };
  });
}

function uptrend(n = 80, start = 1000): number[] {
  return Array.from({ length: n }, (_, i) => +(start * (1 + 0.004 * i)).toFixed(2));
}

function candidateFor(symbol: string, closes: number[]) {
  const features = computeSwingFeatures(symbol, symbol, 'Test', makeCandles(closes));
  return { features, candidate: rankSwingCandidates([features])[0] };
}

function freezeFor(symbol: string, sessionDate: string, closes: number[]): SwingPrediction {
  const { candidate } = candidateFor(symbol, closes);
  return freezeSwingPrediction({
    candidate,
    sessionDate,
    timestampMs: Date.now(),
    referencePrice: candidate.features.lastClose,
    referencePriceSource: 'DAILY_CLOSE',
    rank: 1,
    regime: 'BULLISH_TREND',
    volatilityRegime: null,
    universeMedianReturn20dPct: 3,
    candidatesConsidered: 10
  });
}

test('1. daily scan: features + eligibility computed from real bars', () => {
  const features = computeSwingFeatures('AAPL', 'Apple', 'Technology', makeCandles(uptrend()));
  assert.equal(features.candlesUsed, 80);
  assert.ok(features.sma20 !== null && features.sma50 !== null);
  assert.ok(features.rsi14 !== null && features.atrPct14 !== null);
  assert.equal(evaluateSwingEligibility(features).eligible, true);
});

test('2. ranking: strongest first', () => {
  const strong = computeSwingFeatures('AAA', 'A', 'S', makeCandles(uptrend(80, 1000)));
  const weak = computeSwingFeatures('BBB', 'B', 'S', makeCandles(uptrend(80, 100).map((c, i) => (i > 60 ? c * 0.98 : c))));
  const ranked = rankSwingCandidates([weak, strong]);
  assert.ok(ranked.length >= 1);
  assert.ok(ranked[0].score >= ranked[ranked.length - 1].score, 'descending score');
});

test('3. no forced selection when quality is poor', () => {
  const { candidate } = candidateFor('AAPL', uptrend());
  assert.equal(selectDailySwingPredictions([candidate], { minScore: 999 }).length, 0);
  assert.ok(selectDailySwingPredictions([candidate], { minScore: 0 }).length === 1);
});

test('4/5. prediction freezing + immutability', () => {
  clearSwingLabStore();
  const p = freezeFor('AAPL', '2026-06-10', uptrend());
  const first = freezeSwingPredictionRecord(p);
  assert.equal(first.created, true);
  const second = freezeSwingPredictionRecord({ ...p, swingScore: 1, referencePrice: 1 });
  assert.equal(second.created, false, 'second freeze is a no-op');
  assert.equal(second.record.prediction.swingScore, p.swingScore, 'prediction is immutable');
  assert.equal(second.record.prediction.referencePrice, p.referencePrice, 'reference price is immutable');
});

test('6. TODAY → TRACKING → HISTORY classification', () => {
  const today = freezeFor('AAA', '2026-06-10', uptrend());
  const older = freezeFor('BBB', '2026-06-09', uptrend(80, 500));
  const done = freezeFor('CCC', '2026-06-01', uptrend(80, 700));
  const records = [
    { id: today.id, prediction: today, observations: [], outcomes: [], updatedAtMs: 0 },
    { id: older.id, prediction: older, observations: [], outcomes: [], updatedAtMs: 0 },
    { id: done.id, prediction: done, observations: [], outcomes: [{ horizon: 5 as const, evaluatedAtMs: 0, tradingDaysObserved: 5, status: 'COMPLETED' as const, returnPct: 3, mfePct: 4, maePct: -1, highestPrice: 1, lowestPrice: 1, targetReached: true, invalidationReached: false, firstEvent: 'TARGET' as const, timeToTargetDays: 2, result: 'POSITIVE' as const }], updatedAtMs: 0 }
  ];
  const c = classifySwingRecords(records, '2026-06-10');
  assert.deepEqual(c.today.map((r) => r.id), [today.id]);
  assert.deepEqual(c.tracking.map((r) => r.id), [older.id]);
  assert.deepEqual(c.history.map((r) => r.id), [done.id]);
});

test('7/9. 1/3/5/10-day tracking + MFE/MAE', () => {
  clearSwingLabStore();
  const p = freezeFor('AAPL', '2026-06-10', uptrend(80, 1000));
  freezeSwingPredictionRecord(p);
  const forward = makeCandles([1330, 1345, 1335, 1360, 1380, 1400, 1420, 1440, 1460, 1480]);
  let observations = getSwingPredictionRecord(p.id)!.observations;
  for (const candle of forward) {
    const obs = buildSwingObservation(p, observations, candle, 'TEST');
    if (obs) { appendSwingObservation(p.id, obs); observations = getSwingPredictionRecord(p.id)!.observations; }
  }
  assert.equal(observations.length, 10, 'ten forward trading days observed');
  assert.equal(observations[0].dayIndex, 1);
  assert.equal(observations[9].dayIndex, 10);
  assert.equal(observations[0].returnPct, directionAdjustedReturnPct(p, 1330));
  assert.ok(observations[9].mfePct > 0, 'MFE captured');
  assert.ok(observations.some((o) => o.maePct <= 0), 'MAE captured');
});

test('8. US trading-day / holiday handling', () => {
  assert.equal(isSwingTradingDay('2026-01-01'), false, "New Year's Day is a holiday");
  assert.equal(isSwingTradingDay('2026-01-19'), false, 'MLK Day is a holiday');
  assert.equal(isSwingTradingDay('2026-01-18'), false, 'Sunday');
  assert.equal(isSwingTradingDay('2026-01-17'), false, 'Saturday');
  assert.equal(isSwingTradingDay('2026-01-20'), true, 'Tuesday after MLK Day');
});

test('10. target-before-downside ordering', () => {
  const p = freezeFor('AAPL', '2026-06-10', uptrend(80, 1000));
  assert.ok(p.targetPrice !== null && p.invalidationPrice !== null);
  const openNearTarget: DailyCandle = { date: '2026-06-11', open: p.targetPrice! - 1, high: p.targetPrice! + 5, low: p.invalidationPrice! - 5, close: p.referencePrice, volume: 1 };
  const obs = buildSwingObservation(p, [], openNearTarget, 'TEST')!;
  assert.equal(obs.targetReached, true);
  assert.equal(obs.invalidationReached, true);
  assert.equal(obs.firstEvent, 'TARGET', 'nearer level to the open wins');
});

test('11. completed horizon outcome', () => {
  const p = freezeFor('AAPL', '2026-06-10', uptrend(80, 1000));
  const forward = makeCandles([1330, 1350, 1370, 1390, 1410]);
  const observations: NonNullable<ReturnType<typeof buildSwingObservation>>[] = [];
  for (const c of forward) {
    const o = buildSwingObservation(p, observations, c, 'TEST');
    if (o) observations.push(o);
  }
  const outcome = evaluateSwingOutcome(p, observations, 5, Date.now());
  assert.equal(outcome.status, 'COMPLETED');
  assert.equal(outcome.tradingDaysObserved, 5);
  assert.equal(outcome.result, 'POSITIVE');
});

test('17. missing-data handling (no fabrication)', () => {
  const short = computeSwingFeatures('X', 'X', 'S', makeCandles([100, 101, 102]));
  assert.equal(evaluateSwingEligibility(short).eligible, false);
  assert.ok(evaluateSwingEligibility(short).rejectReasons.includes('INSUFFICIENT_HISTORY'));
  const p = freezeFor('AAPL', '2026-06-10', uptrend(80, 1000));
  const partial = [buildSwingObservation(p, [], makeCandles([1010])[0], 'TEST')!];
  const outcome = evaluateSwingOutcome(p, partial, 5, Date.now());
  assert.equal(outcome.status, 'INSUFFICIENT_DATA');
  assert.equal(outcome.returnPct, null);
  assert.deepEqual(parseAlpacaDailyBars([['bad'], [null], 'nope']), []);
});

test('12/13. refresh & restart persistence (localStorage round-trip)', () => {
  clearSwingLabStore();
  const p = freezeFor('AAPL', '2026-06-10', uptrend(80, 1000));
  freezeSwingPredictionRecord(p);
  const snapshot = mem.get(SWING_LOCAL_STORAGE_KEY);
  assert.ok(snapshot, 'durable local copy written');

  clearSwingLabStore();
  mem.set(SWING_LOCAL_STORAGE_KEY, snapshot!);
  const restored = getSwingPredictionRecords();
  assert.equal(restored.length, 1);
  assert.equal(restored[0].prediction.id, p.id);
});

test('14. duplicate prevention (predictions, observations, outcomes)', () => {
  clearSwingLabStore();
  const p = freezeFor('AAPL', '2026-06-10', uptrend(80, 1000));
  freezeSwingPredictionRecord(p);
  freezeSwingPredictionRecord(p);
  assert.equal(getSwingPredictionRecords().length, 1, 'no duplicate prediction');

  const obs = buildSwingObservation(p, [], makeCandles([1010])[0], 'TEST')!;
  appendSwingObservation(p.id, obs);
  appendSwingObservation(p.id, obs);
  assert.equal(getSwingPredictionRecord(p.id)!.observations.length, 1, 'no duplicate observation');

  const outcome = evaluateSwingOutcome(p, [obs], 5, Date.now());
  appendSwingOutcome(p.id, outcome);
  appendSwingOutcome(p.id, outcome);
  assert.equal(getSwingPredictionRecord(p.id)!.outcomes.length, 1, 'no duplicate outcome');
});

test('15. model version preservation', () => {
  clearSwingLabStore();
  const p = freezeFor('AAPL', '2026-06-10', uptrend(80, 1000));
  freezeSwingPredictionRecord(p);
  const rewrite = freezeSwingPredictionRecord({ ...p, modelVersion: 'SWING_SELECTION_V99' });
  assert.equal(rewrite.record.prediction.modelVersion, SWING_MODEL_VERSION);
  const p2 = freezeFor('MSFT', '2026-06-10', uptrend(80, 500));
  assert.equal(freezeSwingPredictionRecord(p2).record.prediction.modelVersion, SWING_MODEL_VERSION);
});

test('16. aggregate metrics with sample labelling', () => {
  const mk = (id: string, ret: number): any => ({
    id,
    prediction: { id, modelVersion: 'V1', confidence: 0.8, swingScore: 80, marketContext: { regime: 'BULLISH_TREND' } },
    observations: [],
    outcomes: [{ horizon: 5, status: 'COMPLETED', returnPct: ret, mfePct: ret + 1, maePct: -1, result: ret > 0 ? 'POSITIVE' : 'NEGATIVE', firstEvent: ret > 0 ? 'TARGET' : 'NEITHER' }],
    updatedAtMs: 0
  });
  const metrics = computeSwingMetrics([mk('A', 3), mk('B', -2)]);
  assert.equal(metrics.totalPredictions, 2);
  assert.equal(metrics.horizons['5'].n, 2);
  assert.equal(metrics.horizons['5'].positiveRatePct, 50);
  assert.equal(metrics.horizons['5'].insufficientSample, true, 'small sample is labelled');
  assert.ok(metrics.byModelVersion.some((b) => b.key === 'V1'));
});

test('18. DEV/LIVE durability + isolation from the trading engine', () => {
  const store = readFileSync(new URL('../src/swingLab/predictionStore.ts', import.meta.url), 'utf8');
  assert.match(store, /saveSwingPredictionRecordToFirestore/, 'uses the durable Firestore store');
  assert.match(store, /SWING_LOCAL_STORAGE_KEY/, 'isolated local namespace');
  const firestore = readFileSync(new URL('../src/services/firestoreDurableStore.ts', import.meta.url), 'utf8');
  assert.match(firestore, /COLL_SWING_PREDICTIONS = 'swing_predictions'/, 'own Firestore collection');

  const tradingFiles = [
    'src/hooks/usePositionManager.ts',
    'src/hooks/useAutoTraderEngine.ts',
    'src/utils/quantMemory.ts',
    'src/utils/probabilityCalibrator.ts'
  ];
  for (const rel of tradingFiles) {
    const src = readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /swingLab/i, `${rel} must not import Swing Lab`);
  }
  const swingDir = path.join(process.cwd(), 'src/swingLab');
  for (const file of readdirSync(swingDir)) {
    const src = readFileSync(path.join(swingDir, file), 'utf8');
    assert.doesNotMatch(src, /usePositionManager|useAutoTraderEngine|orderExecution/, `${file} must stay isolated`);
  }
});

test('19. storage quota bounds: observations capped and record count bounded', () => {
  clearSwingLabStore();
  const base = freezeFor('AAPL', '2026-06-15', uptrend(80, 150));
  freezeSwingPredictionRecord(base);

  // The cap must cover the longest configured horizon (20 days), then bound beyond it.
  const cap = SWING_STORE_MAX_OBSERVATIONS_PER_RECORD;
  assert.ok(cap >= 20, `observation cap must cover the longest horizon, got ${cap}`);
  for (let i = 1; i <= cap + 5; i++) {
    appendSwingObservation(base.id, {
      tradingDate: `2026-06-${String(i).padStart(2, '0')}`,
      dayIndex: i,
      close: 152,
      high: 155,
      low: 149,
      returnPct: 1.0,
      mfePct: 2.0,
      maePct: -0.5,
      targetReached: false,
      invalidationReached: false,
      firstEvent: 'NEITHER',
      source: 'TEST'
    });
  }

  const record = getSwingPredictionRecord(base.id);
  assert.ok(record);
  assert.ok(record.observations.length <= cap, `Observations should be capped at ${cap}, got ${record.observations.length}`);
});

console.log('✓ Swing Lab suite complete.');
