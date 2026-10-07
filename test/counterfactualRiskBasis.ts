import assert from 'node:assert/strict';
import { matchCounterfactualRiskBasis } from '../src/utils/counterfactualRiskBasis.js';
import type { CounterfactualExitObservation } from '../src/utils/opportunityReplay.js';

const observation = { tradeId: 'trade-2', symbol: 'SPY', direction: 'BUY', actualEntryPrice: 500 } as CounterfactualExitObservation;
const sources = [
  { tradeId: 'trade-1', symbol: 'SPY', direction: 'BUY' as const, entryPrice: 500, initialStopLossPrice: 495 },
  { tradeId: 'trade-2', symbol: 'SPY', direction: 'BUY' as const, entryPrice: 500, initialStopLossPrice: 498 }
];
assert.equal(matchCounterfactualRiskBasis(observation, sources)?.initialStopLossPrice, 498);
assert.equal(matchCounterfactualRiskBasis({ ...observation, tradeId: 'legacy' }, sources), undefined);
assert.equal(matchCounterfactualRiskBasis({ ...observation, direction: 'SELL' }, sources), undefined);
assert.equal(matchCounterfactualRiskBasis({ ...observation, actualEntryPrice: 501 }, sources), undefined);
assert.equal(matchCounterfactualRiskBasis(observation, [sources[1], sources[1]]), undefined);
assert.equal(matchCounterfactualRiskBasis(observation, [{ ...sources[1], initialStopLossPrice: 0 }]), undefined);
console.log('counterfactualRiskBasis: identity, entry provenance, ambiguity, and legacy exclusions passed');
