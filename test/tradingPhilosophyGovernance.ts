import assert from 'node:assert/strict';
import {
  MARINEDRIVE_TRADING_PHILOSOPHY,
  isDiagnosticOnlyObjective,
  isPrimaryOptimizationObjective,
  learningActionIsAllowed,
  validateTradeCountObjective
} from '../src/config/tradingPhilosophy.js';
import { inferStrategyMandate, attachStrategyMandateMetadata } from '../src/config/strategyMandates.js';

function test(name: string, fn: () => void): void {
  fn();
  console.log(`✓ ${name}`);
}

test('MarineDrive primary objective is sustainable risk-adjusted capital growth', () => {
  assert.equal(MARINEDRIVE_TRADING_PHILOSOPHY.primaryObjective, 'MAXIMIZE_SUSTAINABLE_RISK_ADJUSTED_CAPITAL_GROWTH');
  assert.equal(isPrimaryOptimizationObjective('maximize sustainable risk adjusted capital growth'), true);
  assert.equal(MARINEDRIVE_TRADING_PHILOSOPHY.priorityOrder[0], 'SURVIVAL');
  assert.equal(MARINEDRIVE_TRADING_PHILOSOPHY.zeroTradeDaysAllowed, true);
});

test('win rate, trade count and daily profit are diagnostic only', () => {
  assert.equal(isDiagnosticOnlyObjective('win rate'), true);
  assert.equal(isDiagnosticOnlyObjective('trade-count'), true);
  assert.equal(isDiagnosticOnlyObjective('daily profit'), true);
  assert.equal(isPrimaryOptimizationObjective('win rate'), false);
});

test('Live trading cannot optimize for a target trade count', () => {
  const live = validateTradeCountObjective('LIVE', 10);
  const shadow = validateTradeCountObjective('SHADOW', 100);
  const quietLiveDay = validateTradeCountObjective('LIVE', null);
  assert.equal(live.allowed, false);
  assert.match(live.reason, /never optimize/i);
  assert.equal(shadow.allowed, true);
  assert.equal(quietLiveDay.allowed, true);
});

test('learning autonomy permits research but blocks production-risk mutation', () => {
  // All allowed actions pass
  for (const allowed of MARINEDRIVE_TRADING_PHILOSOPHY.allowedAutomaticLearningActions) {
    assert.equal(learningActionIsAllowed(allowed), true, `${allowed} should be allowed`);
  }
  // All forbidden actions fail
  for (const forbidden of MARINEDRIVE_TRADING_PHILOSOPHY.forbiddenAutomaticActions) {
    assert.equal(learningActionIsAllowed(forbidden), false, `${forbidden} must be forbidden`);
  }
  // Explicit governance checks
  assert.equal(MARINEDRIVE_TRADING_PHILOSOPHY.learningMayRewriteProductionRules, false);
  assert.equal(MARINEDRIVE_TRADING_PHILOSOPHY.learningMayDirectlyLoosenRisk, false);
  assert.equal(MARINEDRIVE_TRADING_PHILOSOPHY.learningMayAutoPromoteLive, false);
});

test('strategy mandates make win rate diagnostic for asymmetric strategies', () => {
  const mandate = inferStrategyMandate('BREAKOUT_MOMENTUM_V1');
  assert.equal(mandate.mandate, 'ASYMMETRIC');
  assert.equal(mandate.winRateTreatment, 'DIAGNOSTIC_ONLY');
  assert.equal(mandate.evaluationFocus.includes('payoff ratio'), true);
  assert.equal(mandate.mayChangeProductionRulesAutomatically, false);
});

test('unknown strategies default to research mandate with versioned metadata', () => {
  const mandate = inferStrategyMandate('NEW_EXPERIMENTAL_IDEA');
  const enriched = attachStrategyMandateMetadata({ strategyVersion: 'NEW_EXPERIMENTAL_IDEA', id: 'T1' });
  assert.equal(mandate.mandate, 'RESEARCH');
  assert.equal(enriched.strategyMandate, 'RESEARCH');
  assert.match(enriched.strategyMandateVersion, /^MANDATE_V1_/);
});

test('uncertain historical records keep legacy provenance instead of invented mandate metadata', () => {
  const enriched = attachStrategyMandateMetadata({ id: 'legacy-outcome' });
  assert.equal(enriched.strategyMandate, 'LEGACY');
  assert.equal(enriched.strategyMandateVersion, 'LEGACY');
});

console.log('Trading philosophy governance tests passed.');
