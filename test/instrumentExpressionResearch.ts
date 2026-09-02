import test from 'node:test';
import assert from 'node:assert/strict';
import { buildInstrumentExpressionResearch, expressionKeyFor, INSTRUMENT_EXPRESSION_VERSION } from '../src/utils/instrumentExpressionResearch';
import type { EmpiricalTradeOutcome } from '../src/utils/probabilityCalibrator';

function outcome(id: string, overrides: Partial<EmpiricalTradeOutcome> & Record<string, unknown> = {}): EmpiricalTradeOutcome {
  return {
    id,
    strategyVersion: 'ORB_BREAKOUT_V1',
    symbol: 'NIFTY26SEP24800CE',
    category: 'INDEX_FNO',
    underlying: 'NIFTY',
    instrumentType: 'OPTION',
    optionType: 'CE',
    positionSide: 'LONG',
    expiryClass: 'WEEKLY',
    marketRegime: 'BULLISH_TREND',
    timeBucket: 'OPENING_ORB',
    entryPrice: 100,
    exitPrice: 108,
    quantity: 65,
    grossPnlINR: 520,
    netPnlINR: 470,
    rMultiple: 0.72,
    costsINR: 50,
    result: 'WIN',
    timestampMs: new Date('2026-08-01T10:00:00+05:30').getTime(),
    tradingMode: 'LIVE',
    isExecutionVerified: true,
    quoteSource: 'ZERODHA_KITE_LIVE',
    depthAvailable: true,
    executionQuality: 'VERIFIED_DEPTH',
    brokerOrderId: `B-${id}`,
    brokerExitId: `X-${id}`,
    origin: 'AUTO',
    evidenceConfidencePct: 82,
    outOfSampleConfirmed: true,
    volatilityRegime: 'NORMAL',
    ...overrides
  } as EmpiricalTradeOutcome;
}

function outcomeFor(expression: string, id: number, pnl: number): EmpiricalTradeOutcome {
  const marketRegime: 'BULLISH_TREND' | 'CHOPPY_SIDEWAYS' = id % 2 === 0 ? 'BULLISH_TREND' : 'CHOPPY_SIDEWAYS';
  const base = {
    id: `${expression}-${id}`,
    netPnlINR: pnl,
    grossPnlINR: pnl,
    result: pnl > 0 ? 'WIN' as const : pnl < 0 ? 'LOSS' as const : 'BREAKEVEN' as const,
    rMultiple: pnl > 0 ? 0.7 : -0.9,
    timestampMs: new Date(`2026-08-${String((id % 15) + 1).padStart(2, '0')}T10:00:00+05:30`).getTime(),
    marketRegime
  };
  switch (expression) {
    case 'EQUITY_CASH':
      return outcome(`eq-${id}`, { ...base, symbol: 'RELIANCE', underlying: 'RELIANCE', category: 'EQUITY_INTRADAY', instrumentType: 'EQUITY', optionType: 'NA', expiryClass: 'NA', type: 'EQ' });
    case 'FUTURE':
      return outcome(`fut-${id}`, { ...base, symbol: 'NIFTY26SEP25FUT', instrumentType: 'FUTURE', optionType: 'NA' });
    case 'OPTION_MONTHLY':
      return outcome(`optm-${id}`, { ...base, symbol: 'NIFTY26SEP24800CE', instrumentType: 'OPTION', optionType: 'CE', expiryClass: 'MONTHLY' });
    default:
      return outcome(`optw-${id}`, { ...base, symbol: 'NIFTY26SEP24800CE', instrumentType: 'OPTION', optionType: 'CE', expiryClass: 'WEEKLY' });
  }
}

test('expressionKeyFor maps the four instrument expressions', () => {
  assert.equal(expressionKeyFor(outcome('e', { instrumentType: 'EQUITY', expiryClass: 'NA' })), 'EQUITY_CASH');
  assert.equal(expressionKeyFor(outcome('f', { instrumentType: 'FUTURE' })), 'FUTURE');
  assert.equal(expressionKeyFor(outcome('w', { instrumentType: 'OPTION', expiryClass: 'WEEKLY' })), 'OPTION_WEEKLY');
  assert.equal(expressionKeyFor(outcome('m', { instrumentType: 'OPTION', expiryClass: 'MONTHLY' })), 'OPTION_MONTHLY');
});

test('instrument-expression research groups trusted evidence by expression', () => {
  const all: EmpiricalTradeOutcome[] = [];
  for (let i = 0; i < 30; i++) all.push(outcomeFor('EQUITY_CASH', i, 120));
  for (let i = 0; i < 30; i++) all.push(outcomeFor('FUTURE', i, 90));
  for (let i = 0; i < 30; i++) all.push(outcomeFor('OPTION_WEEKLY', i, 200));
  for (let i = 0; i < 30; i++) all.push(outcomeFor('OPTION_MONTHLY', i, 60));

  const report = buildInstrumentExpressionResearch(all);
  const expressions = new Set(report.groups.map(g => g.expression));
  assert.ok(expressions.has('EQUITY_CASH'));
  assert.ok(expressions.has('FUTURE'));
  assert.ok(expressions.has('OPTION_WEEKLY'));
  assert.ok(expressions.has('OPTION_MONTHLY'));

  const weekly = report.groups.find(g => g.expression === 'OPTION_WEEKLY');
  assert.ok(weekly, 'weekly expression group exists');
  assert.ok(weekly.metrics.sampleSize >= 30, 'weekly sample counted');
  assert.ok(weekly.metrics.netExpectancyINR > weekly.metrics.sampleSize, 'weekly positive net expectancy reflects positive pnls');
});

test('instrument-expression research is research-only and never auto-switches', () => {
  const all: EmpiricalTradeOutcome[] = [];
  for (let i = 0; i < 30; i++) all.push(outcomeFor('OPTION_WEEKLY', i, 200));
  for (let i = 0; i < 30; i++) all.push(outcomeFor('OPTION_MONTHLY', i, 60));

  const report = buildInstrumentExpressionResearch(all);
  assert.equal(report.maySwitchInstruments, false, 'never auto-switches instrument expression');
  assert.equal(report.switchRequiresExplicitApproval, true, 'any switch requires explicit approval');
  assert.equal(report.researchOnly, true, 'report is research-only');
  assert.equal(report.version, INSTRUMENT_EXPRESSION_VERSION);
});

test('untrusted outcomes are excluded from instrument-expression research', () => {
  const trusted = outcomeFor('OPTION_WEEKLY', 1, 100);
  const untrusted = outcome('x', { tradingMode: 'SHADOW', executionQuality: 'ESTIMATED', quoteSource: 'SHADOW_SIMULATED', isExecutionVerified: false, brokerOrderId: undefined, brokerExitId: undefined });
  const report = buildInstrumentExpressionResearch([trusted, untrusted]);
  const total = report.groups.reduce((s, g) => s + g.metrics.sampleSize, 0);
  assert.equal(total, 1, 'only the trusted outcome contributes');
});

test('comparisons surface the best strategy version per expression', () => {
  const all: EmpiricalTradeOutcome[] = [];
  for (let i = 0; i < 30; i++) all.push(outcomeFor('OPTION_WEEKLY', i, 200));
  const report = buildInstrumentExpressionResearch(all);
  const row = report.comparisons.find(c => c.expression === 'OPTION_WEEKLY');
  assert.ok(row, 'comparison row present');
  assert.equal(row.bestStrategyVersion, 'ORB_BREAKOUT_V1');
});
