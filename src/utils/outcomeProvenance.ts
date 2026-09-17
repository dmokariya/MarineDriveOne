// src/utils/outcomeProvenance.ts
// Item B (data-collection infra): provenance + version stamps placed on every
// empirical outcome AT CREATION TIME so learning can be traced to the exact
// philosophy, exit policy, allocation model, instrument expression, prediction
// model, regime context, and exploration role that produced it.
//
// Rules: versions are never backfilled and never derived from outcomes. When a
// source context is absent on an old/legacy record, the stamp falls back to
// 'LEGACY'/'UNKNOWN' so calibration never mistakes a missing stamp for a
// specific version. Read-only helpers; nothing here mutates trading or learning.

import { TRADING_PHILOSOPHY_VERSION } from '../config/tradingPhilosophy';
import { STRATEGY_MANDATE_VERSION } from '../config/strategyMandates';

/** Current instrument-expression / instrument-type coverage version. */
export const INSTRUMENT_EXPRESSION_VERSION = 'INSTRUMENT_EXPRESSION_V1_2026_08_31';
/** Current exit-policy / exit-learning version. */
export const EXIT_POLICY_VERSION = 'EXIT_POLICY_V1_2026_08_31';
/** Current capital-allocation model version (research-only; not live-approved). */
export const ALLOCATION_MODEL_VERSION = 'ALLOCATION_MODEL_V1_2026_08_31';
/** Current regime-context classification version. */
export const REGIME_CONTEXT_VERSION = 'REGIME_CONTEXT_V1_2026_08_31';
/** Current evidence-config generation freeze version (stamped on closed-trade records). */
export const EVIDENCE_CONFIG_FREEZE_VERSION = 'MD-EVIDENCE-CONFIG-V1';

/** Role an outcome's strategy/setup plays in exploration. */
export type ExplorationRole =
  | 'CORE'
  | 'EXPLORATION'
  | 'CHALLENGER'
  | 'LEGACY';

/**
 * Version + role provenance stamped onto an outcome at creation time. Every
 * stamp is a plain string; missing sources resolve to 'LEGACY'/'UNKNOWN'.
 */
export interface OutcomeProvenanceStamps {
  philosophyVersion: string;
  strategyMandateVersion: string;
  exitPolicyVersion: string;
  allocationModelVersion: string;
  instrumentExpressionVersion: string;
  predictionModelVersion: string;
  regimeContextVersion: string;
  evidenceConfigVersion: string;
  explorationRole: ExplorationRole;
}

/**
 * What a caller can report about the source of a new outcome so stamps can be
 * filled honestly at creation. All fields optional; absence -> LEGACY/UNKNOWN.
 */
export interface OutcomeProvenanceSource {
  strategyVersion?: string;
  predictionVersion?: string;
  explorationRole?: ExplorationRole;
}

function normalizeRole(role: ExplorationRole | undefined): ExplorationRole {
  if (role === 'CORE' || role === 'EXPLORATION' || role === 'CHALLENGER') return role;
  return 'LEGACY';
}

/**
 * Build the provenance stamps for a brand-new outcome. Uses the current version
 * constants for entities that are always present on a fresh record; falls back
 * to 'LEGACY' or 'UNKNOWN' when the specific source (e.g. prediction version)
 * is not available. Never backfills an old outcome.
 */
export function buildOutcomeProvenanceStamps(
  source?: OutcomeProvenanceSource
): OutcomeProvenanceStamps {
  return {
    philosophyVersion: TRADING_PHILOSOPHY_VERSION,
    strategyMandateVersion: STRATEGY_MANDATE_VERSION,
    exitPolicyVersion: EXIT_POLICY_VERSION,
    allocationModelVersion: ALLOCATION_MODEL_VERSION,
    instrumentExpressionVersion: INSTRUMENT_EXPRESSION_VERSION,
    predictionModelVersion: source?.predictionVersion ?? 'LEGACY',
    regimeContextVersion: REGIME_CONTEXT_VERSION,
    evidenceConfigVersion: EVIDENCE_CONFIG_FREEZE_VERSION,
    explorationRole: normalizeRole(source?.explorationRole)
  };
}
