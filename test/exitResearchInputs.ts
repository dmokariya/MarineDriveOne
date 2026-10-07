import assert from 'node:assert/strict';
import { buildExitResearchInputs } from '../server/exitResearchInputs.js';
import { buildExitLearningResearch } from '../src/utils/exitLearningResearch.js';
import type { EmpiricalTradeOutcome } from '../src/utils/probabilityCalibrator.js';
import type { ExitPathRecord } from '../src/utils/exitPathAnalysis.js';
import { setLearningEpochForTests, resetLearningEpochForTests } from '../src/utils/learningEpoch.js';
const now = Date.now();
setLearningEpochForTests(now - 60_000);
const outcome = { id: 'srv-trade-1', tradingMode: 'SHADOW', isExecutionVerified: true,
  quoteSource: 'ALPACA_LIVE', executionQuality: 'VERIFIED_SHADOW', origin: 'AUTO', marketRegime: 'BULLISH_TREND',
  strategyVersion: 'ORB_BREAKOUT_V1', symbol: 'SPY', entryPrice: 100, exitPrice: 102, quantity: 1,
  timestampMs: now, netPnlUSD: 2, evidenceProof: { direction: 'BUY', instrumentToken: 'SPY', exitInstrumentToken: 'SPY',
    lotSizeAtEntry: 1, openedAtMs: now - 10_000, entryQuoteTimestampMs: now - 10_500,
    exitQuoteTimestampMs: now - 500, bidPriceAtEntry: 99.9, askPriceAtEntry: 100,
    bidPriceAtExit: 102, askPriceAtExit: 102.1, executableDepthAtEntry: 10, executableDepthAtExit: 10 }
} as EmpiricalTradeOutcome;
const path: ExitPathRecord = { quoteEvidenceVersion: 'BROKER_OBSERVED_PATH_V1', id: 'trade-1', symbol: 'SPY', direction: 'BUY', entryPrice: 100,
  initialStopLossPrice: 99, openedAtMs: now - 10_000, closedAtMs: now, exitPrice: 102, exitReason: 'TARGET',
  ticks: [{ t: now - 9000, p: 100.5 }, { t: now, p: 102 }, { t: now + 1000, p: 115 }] };
const inputs = buildExitResearchInputs([outcome], [path]);
assert.equal(inputs.counterfactualExits.length, 1);
assert.equal(inputs.riskBases[0].tradeId, path.id);
assert.equal(inputs.replays[0].observedTicks.length, 3);
assert.equal(inputs.replays[0].simulatedExitPrice, undefined, 'never invent hypothetical fills');
assert.equal(buildExitLearningResearch({ ...inputs, trustedOutcomes: [outcome] }).hypotheses.length, 1);
assert.equal(buildExitResearchInputs([outcome], [{ ...path, id: 'other-trade' }]).counterfactualExits.length, 0);
assert.equal(buildExitResearchInputs([outcome], [{ ...path, quoteEvidenceVersion: undefined }]).counterfactualExits.length, 0);
assert.equal(buildExitResearchInputs([{ ...outcome, isExecutionVerified: false }], [path]).counterfactualExits.length, 0);
assert.equal(buildExitResearchInputs([outcome], [{ ...path, ticks: path.ticks.slice(0, 2) }]).status, 'INSUFFICIENT_PATH_EVIDENCE');
resetLearningEpochForTests();
console.log('exitResearchInputs: observed hypotheses, identity/trust exclusions, and absent-path status passed');
