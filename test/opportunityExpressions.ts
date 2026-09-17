// test/opportunityExpressions.ts
// GGMD-016: opportunity identity + append-only expression history. One
// opportunity retains multiple expressions and revisions; counterfactual
// expressions stay observational and never masquerade as executed fills.
import assert from 'node:assert/strict';
import {
  generateOpportunityId,
  registerOpportunityExpression,
  getOpportunityExpressionHistory,
  getAllOpportunityExpressions
} from '../src/utils/opportunityExpressions.js';

const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k)
};

const opp = generateOpportunityId('SPY', 'thesis-1');

const call = registerOpportunityExpression({
  opportunityId: opp,
  symbol: 'SPY',
  thesis: 'bullish breakout',
  instrument: 'LONG_CALL',
  tradingsymbol: 'SPY 580C',
  chosen: true,
  reason: 'best capital efficiency',
  decisionTimeInputs: { spot: 572.1, delta: 0.55 }
});
assert.equal(call.revision, 1);
assert.equal(call.chosen, true);

const put = registerOpportunityExpression({
  opportunityId: opp,
  symbol: 'SPY',
  thesis: 'bullish breakout',
  instrument: 'LONG_PUT',
  tradingsymbol: 'SPY 580P',
  chosen: false,
  reason: 'counterfactual alternative'
});
assert.equal(put.revision, 2);
assert.equal(put.chosen, false);

const stock = registerOpportunityExpression({
  opportunityId: opp,
  symbol: 'SPY',
  thesis: 'bullish breakout',
  instrument: 'LONG_STOCK',
  tradingsymbol: 'SPY',
  chosen: false,
  reason: 'higher capital required'
});
assert.equal(stock.revision, 3);

const history = getOpportunityExpressionHistory(opp);
assert.equal(history.length, 3, 'one opportunity retains all three expressions');
assert.equal(history[0].revision, 1);
assert.equal(history[2].revision, 3);
assert.equal(history[0].instrument, 'LONG_CALL');

// Revisions are never overwritten; re-registering appends a new revision.
const callAgain = registerOpportunityExpression({
  opportunityId: opp,
  symbol: 'SPY',
  instrument: 'LONG_CALL',
  tradingsymbol: 'SPY 585C',
  chosen: true,
  reason: 'rolled strike'
});
assert.equal(callAgain.revision, 4);
assert.equal(getOpportunityExpressionHistory(opp).length, 4, 'prior revisions preserved');

// Counterfactual expressions are observational: chosen=false is preserved and
// cannot be relabeled as the executed fill by later reads.
const counterfactuals = getOpportunityExpressionHistory(opp).filter((e) => !e.chosen);
assert.equal(counterfactuals.length, 2);
assert.ok(counterfactuals.every((e) => e.chosen === false));
assert.equal(history[0].chosen, true, 'the chosen marker stays with its own revision');

// Distinct opportunities are isolated.
const other = generateOpportunityId('QQQ', 'thesis-2');
registerOpportunityExpression({ opportunityId: other, symbol: 'QQQ', instrument: 'LONG_STOCK', tradingsymbol: 'QQQ', chosen: true, reason: 'x' });
assert.equal(getOpportunityExpressionHistory(other).length, 1);
assert.equal(getOpportunityExpressionHistory(opp).length, 4, 'other opportunity does not pollute this one');

// Global store is bounded and append-only by design; getAll returns newest-first.
const all = getAllOpportunityExpressions();
assert.ok(all.length >= 5);

console.log('opportunityExpressions (GGMD-016) tests passed');
