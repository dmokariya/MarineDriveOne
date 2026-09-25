import test from 'node:test';
import assert from 'node:assert/strict';
import { alphaBetaRegression, conditionalByUnderlyingDirection, type AlphaBetaRow } from '../src/utils/alphaBetaAnalysis.js';

function row(underlyingReturnPct: number, tradeReturnPct: number): AlphaBetaRow {
  return { instrumentType: 'OPTION', direction: 'LONG', underlyingReturnPct, tradeReturnPct };
}

test('alphaBetaRegression recovers a linear beta relationship', () => {
  // y = 2x + 1 exactly, n=25
  const rows = Array.from({ length: 25 }, (_, i) => row((i - 12) * 0.5, 2 * ((i - 12) * 0.5) + 1));
  const r = alphaBetaRegression(rows);
  assert.equal(r.n, 25);
  assert.equal(r.beta, 2);
  assert.equal(r.alpha, 1);
  assert.equal(r.r2, 1);
  assert.equal(r.verdict, 'BETA_DRIVEN');
});

test('alphaBetaRegression flags pure alpha (no beta, positive residual)', () => {
  // trade return independent of underlying, consistently positive
  const rows = Array.from({ length: 25 }, (_, i) => row((i % 5) - 2, 0.8));
  const r = alphaBetaRegression(rows);
  assert.equal(r.beta, 0);
  assert.equal(r.alpha, 0.8);
  assert.equal(r.verdict, 'ALPHA_PRESENT');
});

test('alphaBetaRegression flags no relation when residual is negative', () => {
  const rows = Array.from({ length: 25 }, (_, i) => row((i % 5) - 2, -0.5));
  const r = alphaBetaRegression(rows);
  assert.equal(r.verdict, 'NO_RELATION');
});

test('alphaBetaRegression is INSUFFICIENT below the minimum sample', () => {
  const rows = Array.from({ length: 10 }, (_, i) => row(i, i));
  assert.equal(alphaBetaRegression(rows).verdict, 'INSUFFICIENT');
});

test('conditionalByUnderlyingDirection splits favorable/adverse/flat', () => {
  const rows = [
    row(2, 5), row(1.5, 4),   // favorable
    row(-2, -5), row(-1.5, -4), // adverse
    row(0.05, 0.1)             // flat
  ];
  const s = conditionalByUnderlyingDirection(rows);
  assert.equal(s.favorable.n, 2);
  assert.equal(s.adverse.n, 2);
  assert.equal(s.flat.n, 1);
  assert.equal(s.favorable.winRatePct, 100);
  assert.equal(s.adverse.winRatePct, 0);
});

console.log('Alpha/beta decomposition: verified.');
