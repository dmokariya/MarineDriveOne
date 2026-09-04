import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { synthesizeEodLearningDigest, generateMarkdownEodLearningDigest, saveEodLearningDigest, getSampleTier } from '../server/eodLearningDigest';
import { recordOutcomeToDb, initTradeEvidenceStore } from '../server/tradeEvidenceStore';
import { checkSlippageCircuitBreaker } from '../src/utils/executionModel';

// Initialize db
await initTradeEvidenceStore();

// Test 0: Slippage circuit breaker with < 5 records must return null and INSUFFICIENT_SAMPLE (no fake 0.15%)
const slippageCheck = checkSlippageCircuitBreaker();
assert.equal(slippageCheck.avgSlippagePct, null, 'Slippage with < 5 records must be null');
assert.equal(slippageCheck.status, 'INSUFFICIENT_SAMPLE', 'Status must be INSUFFICIENT_SAMPLE');
assert.ok(slippageCheck.reason.includes('UNVERIFIED') || slippageCheck.reason.includes('Insufficient'), 'Reason must indicate unverified/insufficient sample');

// Test 0b: Sample tier classifications
const tier1 = getSampleTier(1);
assert.equal(tier1.tier, 'INSUFFICIENT');
assert.equal(tier1.isRecommendationEligible, false);

const tier25 = getSampleTier(25);
assert.equal(tier25.tier, 'PRELIMINARY');
assert.equal(tier25.isRecommendationEligible, false);

const tier75 = getSampleTier(75);
assert.equal(tier75.tier, 'EMERGING');
assert.equal(tier75.isRecommendationEligible, false);

const tier105 = getSampleTier(105);
assert.equal(tier105.tier, 'ELIGIBLE');
assert.equal(tier105.isRecommendationEligible, true);

// Insert mock trades with small sample (N=1 each)
recordOutcomeToDb({
  id: 'EOD-TEST-1',
  symbol: 'NIFTY26AUG24800CE',
  strategyVersion: 'VWAP_PULLBACK_V1',
  category: 'INDEX_FNO',
  marketRegime: 'BULLISH_TREND',
  timeBucket: 'OPENING_ORB',
  entryPrice: 120,
  exitPrice: 155,
  quantity: 50,
  grossPnlINR: 1750,
  netPnlINR: 1680,
  rMultiple: 2.1,
  costsINR: 70,
  result: 'WIN',
  timestampMs: Date.now()
});

recordOutcomeToDb({
  id: 'EOD-TEST-2',
  symbol: 'BANKNIFTY26AUG51200PE',
  strategyVersion: 'BREAKOUT_V1',
  category: 'INDEX_FNO',
  marketRegime: 'CHOPPY_SIDEWAYS',
  timeBucket: 'MIDDAY_CONSOLIDATION',
  entryPrice: 240,
  exitPrice: 215,
  quantity: 30,
  grossPnlINR: -750,
  netPnlINR: -820,
  rMultiple: -1.0,
  costsINR: 70,
  result: 'LOSS',
  timestampMs: Date.now()
});

// Test 1: Synthesize EOD Learning Digest with N=1 samples
const report = synthesizeEodLearningDigest();
assert.ok(report.totalTrades >= 2, 'Must include recorded trades');
assert.ok(report.wins >= 1, 'Must record at least one win');
assert.ok(report.losses >= 1, 'Must record at least one loss');
assert.ok(report.strategies.length >= 2, 'Must summarize strategies');
assert.ok(report.regimes.length >= 2, 'Must summarize regimes');

// Verify that with N=1, no overconfident language or premature rule changes are made
for (const keyLearning of report.keyLearnings) {
  assert.ok(!keyLearning.includes('demonstrated solid edge'), `Key learning should not claim solid edge for N=1: ${keyLearning}`);
}

// Recommended rules must prevent premature rule adjustments
assert.ok(
  report.recommendedRules.some(r => r.includes('exploratory observation phase') || r.includes('out-of-sample confirmation')),
  'Must caution that strategies are in exploratory observation phase and require out-of-sample confirmation'
);

// Test 2: Generate Markdown
const md = generateMarkdownEodLearningDigest(report);
assert.ok(md.includes('# MarineDrive End-of-Day (EOD) Learning Intelligence Digest'), 'Must include title header');
assert.ok(md.includes('What Won vs. What Didn\'t'), 'Must include strategy win/loss section');
assert.ok(md.includes('Market Regime Edge Matrix'), 'Must include regime edge matrix');
assert.ok(md.includes('VWAP_PULLBACK_V1'), 'Must include strategy name');
assert.ok(md.includes('Observation Only (N < 20)'), 'Must display observation tier in tables');

// Test 3: Save to an isolated temporary directory so tracked repo files
// (docs/EOD_LEARNING_DIGEST.md, data/eod_learning_digest.json) are never dirtied.
const tempOutDir = fs.mkdtempSync(path.join(os.tmpdir(), 'marinedrive-eod-test-'));
const saveResult = saveEodLearningDigest(undefined, tempOutDir);
assert.ok(saveResult.success, 'Saving digest must succeed');
assert.ok(fs.existsSync(saveResult.mdPath), 'Markdown digest file must exist on disk');
assert.ok(fs.existsSync(saveResult.jsonPath), 'JSON digest file must exist on disk');
// The saved files must live under the temp output dir, never the repo.
assert.ok(saveResult.mdPath.startsWith(tempOutDir), 'Markdown must be written to the temp dir (not the repo)');
assert.ok(saveResult.jsonPath.startsWith(tempOutDir), 'JSON must be written to the temp dir (not the repo)');

console.log('✓ All EOD Consolidated Learning Digest and Sample Tier tests passed cleanly!');
