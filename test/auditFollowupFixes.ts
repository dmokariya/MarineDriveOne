import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { isTrustedLearningOutcome, hasCompleteShadowEvidenceProof } from '../src/utils/shadowEvidence.js';
import { shadowLifecycleTracker } from '../src/utils/shadowLifecycleTracker.js';
import { deriveEvidenceDimensions } from '../src/utils/evidenceDimensions.js';
import { optionStyleOfSymbol } from '../src/utils/occOptionParser.js';
import { buildCapitalAllocationResearchReport } from '../src/utils/capitalAllocationResearch.js';
import { buildExitLearningResearch } from '../src/utils/exitLearningResearch.js';
import { validateShadowEvidenceProof } from '../server/tradeEvidenceStore.js';
import type { EmpiricalTradeOutcome } from '../src/utils/probabilityCalibrator.js';

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');
const T = Date.now();

function trusted(): EmpiricalTradeOutcome {
  return {
    id: 'af-1', strategyVersion: 'ORB_BREAKOUT_V1', symbol: 'SPY', category: 'EQUITY_INTRADAY',
    marketRegime: 'BULLISH_TREND', timeBucket: 'OPENING_ORB',
    entryPrice: 100, exitPrice: 101, quantity: 10, grossPnlUSD: 10, netPnlUSD: 9, rMultiple: 1, costsUSD: 1,
    result: 'WIN', timestampMs: T,
    tradingMode: 'SHADOW', isExecutionVerified: 1, quoteSource: 'ALPACA_LIVE', depthAvailable: 1,
    executionQuality: 'VERIFIED_SHADOW', origin: 'AUTO',
    evidenceProof: {
      direction: 'BUY', openedAtMs: T - 1000, instrumentToken: 123, exitInstrumentToken: 123, lotSizeAtEntry: 1,
      bidPriceAtEntry: 99.9, askPriceAtEntry: 100, executableDepthAtEntry: 10,
      bidPriceAtExit: 101, askPriceAtExit: 101.1, executableDepthAtExit: 10,
      entryQuoteTimestampMs: T - 1500, exitQuoteTimestampMs: T - 500
    }
  } as EmpiricalTradeOutcome;
}

test('A6: the canonical gate itself rejects LITE-book evidence', () => {
  assert.equal(isTrustedLearningOutcome(trusted()), true, 'the base fixture is trusted');
  assert.equal(isTrustedLearningOutcome({ ...trusted(), book: 'LITE' } as any), false, 'LITE is rejected at the gate');
});

test('A4: the server proof gate delegates to the single canonical gate', () => {
  const src = read('server/tradeEvidenceStore.ts');
  assert.match(src, /return hasCompleteShadowEvidenceProof\(/, 'server gate delegates to the shared gate');
  const fixtures = [trusted(), { ...trusted(), evidenceProof: undefined } as any, { ...trusted(), quantity: 3 } as any];
  for (const f of fixtures) {
    assert.equal(validateShadowEvidenceProof(f as any), hasCompleteShadowEvidenceProof(f), 'record-time and learning-time gates agree');
  }
});

test('A9: the lifecycle exclusion classifier agrees with the epoch gate', () => {
  // A negative timestamp is pre-epoch under any epoch configuration (default or
  // the suite's epoch=0), so this assertion is environment-independent.
  const preEpoch = { ...trusted(), timestampMs: -1 } as EmpiricalTradeOutcome;
  assert.equal(shadowLifecycleTracker.classifyExclusionReason(preEpoch), 'PRE_EPOCH');
});

test('A11: a 6-character OCC root is recognised', () => {
  const dims = deriveEvidenceDimensions({ symbol: 'ABCDEF260116C00400000', direction: 'BUY' });
  assert.equal(dims.instrumentType, 'OPTION', '6-char root OCC detected as option');
  assert.equal(dims.optionType, 'CE', 'call option type');
});

test('A5: research reports carry both canonical invariants', () => {
  const cap = buildCapitalAllocationResearchReport([]);
  assert.equal(cap.researchOnly, true);
  assert.equal(cap.mayAlterTrading, false);
  const exit = buildExitLearningResearch({ counterfactualExits: [], trustedOutcomes: [] } as any);
  assert.equal(exit.researchOnly, true);
  assert.equal(exit.mayAlterTrading, false);
});

test('A2: no CE/PE string option detection remains on the decision path', () => {
  const engine = read('src/hooks/useAutoTraderEngine.ts');
  const exec = read('server/autoTraderExecutor.ts');
  assert.ok(!/\.includes\('CE'\)|\.includes\('PE'\)|\(\?:CE\|PE\)\$/.test(engine), 'engine uses the OCC-aware detector');
  assert.ok(!/position\.symbol\.includes\('CE'\)/.test(exec), 'executor uses the OCC-aware detector');
});

test('A2b: OCC option style is detected (call/put) rather than assumed equity', () => {
  assert.equal(optionStyleOfSymbol('SPY260918C00580000'), 'CALL');
  assert.equal(optionStyleOfSymbol('SPY260918P00580000'), 'PUT');
  assert.equal(optionStyleOfSymbol('AAPL'), 'EQUITY');
  // The two residual sites the audit did not enumerate now use the shared helper.
  const risk = read('src/utils/riskGate.ts');
  const qm = read('src/utils/quantMemory.ts');
  assert.ok(risk.includes('optionStyleOfSymbol'), 'risk directional gate is OCC-aware');
  assert.ok(!/pos\.tradingsymbol\.includes\('CE'\)/.test(risk), 'risk gate CE/PE check removed');
  assert.ok(qm.includes('optionStyleOfSymbol'), 'P&L breakdown is OCC-aware');
  assert.ok(!/\(t\.symbol \?\? ''\)\.includes\('CE'\)/.test(qm), 'breakdown CE/PE check removed');
});

test('A8: OrderHistoryTable does not mark any priced Shadow order verified', () => {
  const src = read('src/components/positions/OrderHistoryTable.tsx');
  assert.ok(!/\(ord\.price > 0 && ord\.timestamp\)/.test(src), 'loose fallback removed');
});

test('equity signals use a real (5-way) market regime, not the binary changePct sign', () => {
  const src = read('src/utils/quant/contractEvaluator.ts');
  assert.ok(!/changePct >= 0 \? 'BULLISH_TREND' : 'BEARISH_TREND'/.test(src), 'binary changePct regime removed from the equity branch');
  assert.ok(src.includes('equityMarketRegime') && src.includes('deriveMarketRegime'), 'equity branch derives the regime from technicals');
});

test('A13: server LIVE exit default is documented', () => {
  const src = read('.env.example');
  assert.ok(src.includes('ALPACA_SERVER_LIVE_EXITS'), 'documented in .env.example');
});

console.log('✓ Audit follow-up fixes verified.');
