// src/utils/marineDriveLiteComparison.ts
// MD-LITE-01 retrospective LITE comparison (read-only, US/Alpaca).
//
// Compares the LITE_V1 strategy subset against the FULL trusted Shadow book using
// evidence that was already recorded. It does NOT run a second book, does not place
// orders, and never alters FULL/LIVE/risk. Because the LITE subset is drawn from
// FULL evidence, it is a subset comparison — it cannot show what LITE would have
// rejected.

import { isTrustedLearningOutcome } from './shadowEvidence.js';
import type { EmpiricalTradeOutcome } from './probabilityCalibrator.js';
import {
  FULL_POLICY_VERSION,
  LITE_POLICY_VERSION,
  isLiteStrategy,
  policyMetricsFromClosed,
  type PolicyClosedOutcome,
  type PolicyMetrics
} from './marineDriveLitePolicy.js';

export const LITE_COMPARISON_VERSION = 'MD_LITE_COMPARE_V1';

export interface LiteStrategyRow {
  strategyVersion: string;
  metrics: PolicyMetrics;
}

export interface LiteComparison {
  version: string;
  researchOnly: true;
  mayAlterTrading: false;
  basis: 'RETROSPECTIVE_TRUSTED_FULL_EVIDENCE';
  litePolicyVersion: string;
  fullPolicyVersion: string;
  trustedOutcomes: number;
  liteSharePct: number;
  full: PolicyMetrics;
  lite: PolicyMetrics;
  other: PolicyMetrics;
  byLiteStrategy: LiteStrategyRow[];
  note: string;
}

function directionOf(o: EmpiricalTradeOutcome): 'LONG' | 'SHORT' {
  const raw = String(o.evidenceProof?.direction || o.positionSide || '').toUpperCase();
  return raw === 'SELL' || raw === 'SHORT' ? 'SHORT' : 'LONG';
}

function toClosed(o: EmpiricalTradeOutcome): PolicyClosedOutcome {
  return {
    strategyVersion: String(o.strategyVersion || ''),
    symbol: String(o.symbol || ''),
    direction: directionOf(o),
    grossPnlUSD: Number(o.grossPnlUSD) || 0,
    netPnlUSD: Number(o.netPnlUSD) || 0,
    closedAtMs: Number(o.timestampMs) || 0
  };
}

export function computeLiteComparison(outcomes: readonly unknown[]): LiteComparison {
  const trusted: EmpiricalTradeOutcome[] = [];
  for (const item of outcomes || []) {
    if (!item || typeof item !== 'object') continue;
    const o = item as EmpiricalTradeOutcome;
    if (!isTrustedLearningOutcome(o)) continue;
    trusted.push(o);
  }

  const lite = trusted.filter((o) => isLiteStrategy(o.strategyVersion));
  const other = trusted.filter((o) => !isLiteStrategy(o.strategyVersion));

  const liteVersions = [...new Set(lite.map((o) => String(o.strategyVersion || '')))].sort();
  const byLiteStrategy: LiteStrategyRow[] = liteVersions.map((v) => ({
    strategyVersion: v,
    metrics: policyMetricsFromClosed(lite.filter((o) => String(o.strategyVersion || '') === v).map(toClosed))
  }));

  const full = policyMetricsFromClosed(trusted.map(toClosed));
  const liteMetrics = policyMetricsFromClosed(lite.map(toClosed));
  const otherMetrics = policyMetricsFromClosed(other.map(toClosed));

  return {
    version: LITE_COMPARISON_VERSION,
    researchOnly: true,
    mayAlterTrading: false,
    basis: 'RETROSPECTIVE_TRUSTED_FULL_EVIDENCE',
    litePolicyVersion: LITE_POLICY_VERSION,
    fullPolicyVersion: FULL_POLICY_VERSION,
    trustedOutcomes: trusted.length,
    liteSharePct: full.trades > 0 ? +((liteMetrics.trades / full.trades) * 100).toFixed(1) : 0,
    full,
    lite: liteMetrics,
    other: otherMetrics,
    byLiteStrategy,
    note: 'Retrospective: the LITE subset is drawn from FULL evidence (LITE ⊆ FULL). It is not a second book, so it cannot show what LITE would have rejected.'
  };
}
