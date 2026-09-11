import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyProfitGiveback } from '../src/utils/profitGivebackLearning';
import { captureTargetPlan, measureTargetReachability, buildTargetReachabilityReport } from '../src/utils/targetReachability';
import type { ActivePosition } from '../src/types';

test('classifies profitable MFE giveback into time-stop as profit-capture failure', () => {
  const learning = classifyProfitGiveback({
    exitReason: 'TIME_STOP_EXPIRED',
    peakProfitPct: 12.4,
    peakProfitR: 1.6,
    exitPnlPct: -0.3,
    exitPnlR: -0.3
  });

  assert.equal(learning.exitQuality, 'PROFIT_GIVEBACK_TIME_STOP');
  assert.equal(learning.peakProfitPct, 12.4);
  assert.equal(learning.peakProfitR, 1.6);
  assert.equal(learning.exitPnlPct, -0.3);
  assert.equal(learning.givebackPct, 12.7);
  assert.equal(learning.givebackR, 1.9);
  assert.match(learning.lesson, /Price moved favorably/);
  assert.equal(learning.researchOnly, true);
  assert.equal(learning.measurementBasis, 'OBSERVED_GROSS_LTP_PEAK_TO_NET_EXIT');
});

test('does not mislabel a trade with no meaningful favorable move as profit giveback', () => {
  const learning = classifyProfitGiveback({
    exitReason: 'TIME_STOP_EXPIRED',
    peakProfitPct: 0,
    peakProfitR: 0,
    exitPnlPct: -0.2,
    exitPnlR: -0.05
  });

  assert.equal(learning.exitQuality, 'NO_FAVORABLE_EXCURSION');
});

test('missing, null and invalid peaks remain unknown instead of invented zero', () => {
  for (const peak of [undefined, null, NaN, Infinity, -1]) {
    const result = classifyProfitGiveback({ exitReason: 'TIME_STOP_EXPIRED', peakProfitPct: peak, exitPnlPct: -1 });
    assert.equal(result.peakProfitPct, null);
    assert.equal(result.givebackPct, null);
    assert.equal(result.peakProfitR, null);
    assert.equal(result.exitQuality, 'UNCLASSIFIED');
  }
});

test('retained net profit and missing exits do not become loss giveback', () => {
  assert.equal(classifyProfitGiveback({ exitReason: 'TIME_STOP', peakProfitPct: 10, exitPnlPct: 2 }).exitQuality, 'PROFIT_CAPTURED');
  assert.equal(classifyProfitGiveback({ exitReason: 'TIME_STOP', peakProfitPct: 10 }).exitQuality, 'UNCLASSIFIED');
});

test('giveback metadata survives authoritative evidence write/read without upgrading evidence', async () => {
  const { initTradeEvidenceStore, recordOutcomeToDb, getOutcomesFromDb } = await import('../server/tradeEvidenceStore');
  await initTradeEvidenceStore();
  const learning = classifyProfitGiveback({ exitReason: 'TIME_STOP_EXPIRED', peakProfitPct: 12.4, exitPnlPct: -0.3 });
  learning.targetReachability = measureTargetReachability({ mfePct: 12.4, entryTimeContext: {
    targetPlan: captureTargetPlan(100, 85, 122, 'BUY', 12)
  }} as ActivePosition, 'TIME_STOP_EXPIRED');
  const saved = recordOutcomeToDb({
    id: 'giveback-roundtrip', userId: 'giveback-test', tradingMode: 'SHADOW', isExecutionVerified: false,
    strategyVersion: 'TEST', symbol: 'TEST', category: 'EQUITY_INTRADAY', marketRegime: 'CHOPPY_SIDEWAYS',
    timeBucket: 'MIDDAY_CONSOLIDATION', entryPrice: 100, exitPrice: 100, quantity: 1,
    grossPnlINR: 0, netPnlINR: -0.3, costsINR: 0.3, rMultiple: 0, result: 'LOSS', timestampMs: Date.now()
  });
  assert.equal(saved.success, true);
  const restored = getOutcomesFromDb({ userId: 'giveback-test' })[0];
  assert.equal(restored.isExecutionVerified, false);
});

test('original target snapshot survives later level changes and does not claim executable reach', () => {
  const formula = { version: 'OPTION_PREMIUM_MULTIPLIER_V1' as const, multiplier: 1.22, basisEntry: 100, generatedTarget: 122 };
  assert.equal(captureTargetPlan(100, 85, 122, 'BUY', 12, formula).source, formula.version);
  assert.equal(captureTargetPlan(100, 85, 130, 'BUY', 12, formula).formula, null);
  const plan = captureTargetPlan(100, 85, 122, 'BUY', 12);
  const pos = { targetPrice: 105, stopLossPrice: 101, mfePct: 12.4, entryTimeContext: { targetPlan: plan } } as ActivePosition;
  const measured = measureTargetReachability(pos, 'TIME_STOP_EXPIRED');
  assert.equal(measured.observedTargetTouched, false);
  assert.equal(measured.plan?.target, 122);
  assert.equal(measured.plan?.targetInitialR, 1.4667);
  assert.equal(measured.executableTargetReached, null);
  assert.equal(measured.targetReachedWithinIntendedHorizon, null);
  assert.equal(measureTargetReachability({ mfePct: 50 } as ActivePosition, 'STOP').observedTargetTouched, null);
  assert.equal(captureTargetPlan(100, 110, 80, 'SELL', 12).targetInitialR, 2);
  assert.equal(captureTargetPlan(100, 90, 80, 'SELL', 12).targetInitialR, null);
});

test('reachability report keeps unknown and unverified evidence explicit', () => {
  const measure = measureTargetReachability({ mfePct: 25, entryTimeContext: { targetPlan: captureTargetPlan(100, 85, 122, 'BUY', 12) } } as ActivePosition, 'TARGET_HIT');
  const report = buildTargetReachabilityReport([
    { id: 'one', strategyVersion: 'TEST', symbol: 'TEST', profitGivebackLearning: { targetReachability: measure } },
    { id: 'legacy', strategyVersion: 'TEST', symbol: 'TEST' }
  ] as any);
  assert.equal(report.groups[0].unknown, 1);
  assert.equal(report.groups[0].trustedOutcomes, 0);
  assert.equal(report.groups[0].observedTouchRatePct, 100);
  assert.equal(report.groups[0].evidenceTier, 'OBSERVATION_ONLY');
  assert.equal(report.mayChangeExits, false);
});