import assert from 'node:assert';
import { evaluateAutoTraderCandidatePolicy } from '../src/utils/autoTraderCandidatePolicy';

// Phase 4 prove: Shadow DOES NOT require high score / positive EV / high delta /
// Live confidence tier / profitability threshold. It still REQUIRES fresh quote,
// token, lot size, LTP, depth, volume, OI (for options), and non-expired setup —
// all of which are captured by the `executionQuoteApproved` evidence requirement.

const baseShadow = {
  mode: 'SHADOW' as const,
  executionQuoteApproved: true,
  signalExecutionApproved: true,
  strategyMatched: true
};

// Low-score, negative-EV, low-delta candidates still enter Shadow when quote/depth valid.
const lowScoreNegativeEvLowDelta = evaluateAutoTraderCandidatePolicy({
  ...baseShadow,
  netExpectedValueINR: -40,
  goldenGateScore: 12,
  delta: 0.05,
  winProbabilityPct: 20,
  isBadTradeWarning: true,
  isCounterTrend: true
});
assert.strictEqual(lowScoreNegativeEvLowDelta.qualified, true,
  'Shadow does not filter by score/EV/delta/quality');

// Missing quote / depth evidence still blocks Shadow (evidence must stay honest).
const missingQuote = evaluateAutoTraderCandidatePolicy({
  ...baseShadow,
  executionQuoteApproved: false,
  netExpectedValueINR: 999,
  goldenGateScore: 100,
  delta: 0.9
});
assert.strictEqual(missingQuote.qualified, false,
  'Shadow still rejected when no verified executable quote/depth');
assert.ok((missingQuote.reason || '').toLowerCase().includes('quote'),
  'reason names the quote evidence gap');

// Same setup with fresh quote/depth evidence is approved — evidence, not quality, decides.
const freshQuote = evaluateAutoTraderCandidatePolicy({
  ...baseShadow,
  executionQuoteApproved: true,
  netExpectedValueINR: 0,
  goldenGateScore: 0,
  delta: 0,
  winProbabilityPct: 0
});
assert.strictEqual(freshQuote.qualified, true,
  'Shadow approval depends on quote/depth evidence, not on profitability');

// User-selected single-strategy Shadow filter is the only additional Shadow gate.
const filtered = evaluateAutoTraderCandidatePolicy({
  ...baseShadow,
  strategyMatched: false,
  netExpectedValueINR: 100,
  goldenGateScore: 50,
  delta: 0.5
});
assert.strictEqual(filtered.qualified, false,
  'strategy filter is explicit and visible when configured');

// Live applies strict quality gates that Shadow must NOT inherit.
const live = evaluateAutoTraderCandidatePolicy({
  mode: 'LIVE',
  executionQuoteApproved: true,
  signalExecutionApproved: false,
  strategyMatched: true,
  netExpectedValueINR: -5,
  delta: 0.1,
  goldenGateScore: 10,
  winProbabilityPct: 20
});
assert.strictEqual(live.qualified, false,
  'Live still enforces strict quality gates');

console.log('Shadow policy broadness (Phase 4) assertions passed.');
