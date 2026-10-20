import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRegimeInstrumentDiagnostics } from '../src/utils/regimeInstrumentDiagnostics.js';

const row = (o: any): any => ({
  id: o.id,
  symbol: o.symbol,
  marketRegime: o.marketRegime,
  optionType: o.optionType ?? 'NA',
  positionSide: o.positionSide ?? 'LONG',
  result: o.result,
  rMultiple: o.r,
  netPnlUSD: o.net,
  grossPnlUSD: o.net,
  tradingMode: 'SHADOW'
});

test('regime x instrument diagnostic groups calls, puts and equity sides', () => {
  const report = buildRegimeInstrumentDiagnostics([
    row({ id: '1', symbol: 'SPY260102C00600000', marketRegime: 'BULLISH_TREND', result: 'WIN', r: 1, net: 10 }),
    row({ id: '2', symbol: 'SPY260102C00600000', marketRegime: 'BULLISH_TREND', result: 'LOSS', r: -0.5, net: -5 }),
    row({ id: '3', symbol: 'SPY260102P00600000', marketRegime: 'BEARISH_TREND', result: 'LOSS', r: -0.2, net: -2 }),
    row({ id: '4', symbol: 'AAPL', marketRegime: 'BULLISH_TREND', result: 'WIN', r: 0.3, net: 3, positionSide: 'LONG' }),
    row({ id: '5', symbol: 'TSLA', marketRegime: 'BEARISH_TREND', result: 'LOSS', r: -0.1, net: -1, positionSide: 'SHORT' })
  ], { eligible: () => true });

  const bullCe = report.buckets.find((b) => b.regime === 'BULLISH_TREND' && b.instrument === 'CE');
  assert.ok(bullCe);
  assert.equal(bullCe!.n, 2);
  assert.equal(bullCe!.wins, 1);
  assert.equal(bullCe!.netPnlUSD, 5);
  assert.equal(bullCe!.avgR, 0.25);
  assert.equal(bullCe!.profitFactor, 2);

  assert.ok(report.buckets.some((b) => b.regime === 'BEARISH_TREND' && b.instrument === 'PE'));
  assert.ok(report.buckets.some((b) => b.instrument === 'EQUITY_LONG'));
  assert.ok(report.buckets.some((b) => b.instrument === 'EQUITY_SHORT'));
  assert.equal(report.researchOnly, true);
  assert.equal(report.mayAlterTrading, false);
});

test('diagnostic excludes untrusted rows unless a test predicate is supplied', () => {
  const untrusted = buildRegimeInstrumentDiagnostics([
    row({ id: '1', symbol: 'SPY260102C00600000', marketRegime: 'BULLISH_TREND', result: 'WIN', r: 1, net: 10 })
  ]);
  assert.equal(untrusted.buckets.length, 0);
  assert.equal(untrusted.excludedRows, 1);
});
