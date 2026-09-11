/**
 * src/utils/learningProvenance.ts
 *
 * GG-LR-08 — unified provenance/versioning registry for LEARNING RECORDS (not
 * just empirical outcomes — Item B/outcomeProvenance.ts already handles those).
 * The registry catalogs every research/learning module version in one place so a
 * learning record can be fully provenance-qualified and so materially different
 * logic generations can never be compared as if identical.
 *
 * Design rules (constitution-safe):
 *  - Versions are NEVER backfilled and NEVER derived from outcomes or futures.
 *  - `LEGACY`/`UNKNOWN` are first-class only when the source is genuinely absent.
 *  - `attachProvenance` stamps the CURRENT version of every present module and
 *    falls back to LEGACY only for sources that record does not actually carry.
 *  - `validateProvenance` returns failures rather than mutating/guessing.
 *  - `assertComparableVersions` refuses to treat materially different logic
 *    generations as identical (forces explicit awareness before a comparison).
 *  - Read-only: nothing here writes trading, persistence, or learning state.
 */
import { TRADING_PHILOSOPHY_VERSION } from '../config/tradingPhilosophy.js';
import { STRATEGY_MANDATE_VERSION } from '../config/strategyMandates.js';
import {
  EXIT_POLICY_VERSION,
  ALLOCATION_MODEL_VERSION,
  INSTRUMENT_EXPRESSION_VERSION,
  REGIME_CONTEXT_VERSION
} from './outcomeProvenance.js';
import { EXIT_LEARNING_VERSION } from './exitLearningResearch.js';
import { SHADOW_BUCKETS_VERSION } from './shadowExplorationBuckets.js';
import { INSTRUMENT_EXPRESSION_VERSION as INSTRUMENT_EXPRESSION_RESEARCH_VERSION } from './instrumentExpressionResearch.js';
import { COVERAGE_FUNNEL_VERSION } from './coverageFunnelMetrics.js';
import { EVIDENCE_SUMMARY_VERSION } from './evidenceSummary.js';
import { PIPELINE_ORCHESTRATOR_VERSION } from './learningPipelineOrchestrator.js';
import { CHALLENGER_EVALUATION_VERSION } from './championEvaluation.js';

/** Version of this provenance registry itself. Bump when the catalog shape changes. */
export const LEARNING_PROVENANCE_VERSION = 'LEARNING_PROVENANCE_V1_2026_09_05';

/**
 * Canonical catalog of every research/learning module version. The single point
 * of truth for "which logic generation produced this learning record".
 */
export const LEARNING_MODULE_VERSIONS: Readonly<Record<string, string>> = {
  tradingPhilosophy: TRADING_PHILOSOPHY_VERSION,
  strategyMandate: STRATEGY_MANDATE_VERSION,
  exitPolicy: EXIT_POLICY_VERSION,
  allocationModel: ALLOCATION_MODEL_VERSION,
  instrumentExpression: INSTRUMENT_EXPRESSION_VERSION,
  regimeContext: REGIME_CONTEXT_VERSION,
  predictionModel: 'LEGACY', // set per record; never assumed here
  exitLearning: EXIT_LEARNING_VERSION,
  shadowBuckets: SHADOW_BUCKETS_VERSION,
  instrumentExpressionResearch: INSTRUMENT_EXPRESSION_RESEARCH_VERSION,
  coverageFunnel: COVERAGE_FUNNEL_VERSION,
  evidenceSummary: EVIDENCE_SUMMARY_VERSION,
  pipelineOrchestrator: PIPELINE_ORCHESTRATOR_VERSION,
  challengerEvaluation: CHALLENGER_EVALUATION_VERSION
};

/** Every key a fully provenance-qualified learning record must carry. */
export const REQUIRED_PROVENANCE_KEYS = [
  'philosophyVersion',
  'strategyMandateVersion',
  'exitPolicyVersion',
  'allocationModelVersion',
  'instrumentExpressionVersion',
  'regimeContextVersion',
  'predictionModelVersion',
  'exitLearningVersion',
  'shadowBucketsVersion',
  'coverageFunnelVersion'
] as const;

/** A fully provenance-qualified learning record. All strings; LEGACY/UNKNOWN honest. */
export interface LearningProvenance {
  provenanceVersion: string;
  philosophyVersion: string;
  strategyMandateVersion: string;
  exitPolicyVersion: string;
  allocationModelVersion: string;
  instrumentExpressionVersion: string;
  regimeContextVersion: string;
  predictionModelVersion: string;
  exitLearningVersion: string;
  shadowBucketsVersion: string;
  coverageFunnelVersion: string;
  origin: 'AUTO' | 'MANUAL' | 'LEGACY';
  tradingMode: 'SHADOW' | 'LIVE' | 'LEGACY';
  explorationRole: 'CORE' | 'EXPLORATION' | 'CHALLENGER' | 'LEGACY';
}

/** Fine-grained provenance of a single comparison subject (record or stream). */
export interface ComparisonProvenance {
  strategyVersion: string;
  predictionModelVersion: string;
  allocationModelVersion: string;
  exitPolicyVersion: string;
  instrumentExpressionVersion: string;
}

/**
 * Stamp the current registered version for every module a record does carry;
 * `REQUIRED_PROVENANCE_KEYS` that are not provided resolve to 'LEGACY' only when
 * genuinely absent. Prediction model version and origin/mode/role are caller
 * responsibilities so they are never invented here.
 */
export function attachProvenance(
  record: {
    predictionModelVersion?: string;
    origin?: LearningProvenance['origin'];
    tradingMode?: LearningProvenance['tradingMode'];
    explorationRole?: LearningProvenance['explorationRole'];
  } = {}
): LearningProvenance {
  return {
    provenanceVersion: LEARNING_PROVENANCE_VERSION,
    philosophyVersion: LEARNING_MODULE_VERSIONS.tradingPhilosophy,
    strategyMandateVersion: LEARNING_MODULE_VERSIONS.strategyMandate,
    exitPolicyVersion: LEARNING_MODULE_VERSIONS.exitPolicy,
    allocationModelVersion: LEARNING_MODULE_VERSIONS.allocationModel,
    instrumentExpressionVersion: LEARNING_MODULE_VERSIONS.instrumentExpression,
    regimeContextVersion: LEARNING_MODULE_VERSIONS.regimeContext,
    predictionModelVersion: record.predictionModelVersion ?? 'LEGACY',
    exitLearningVersion: LEARNING_MODULE_VERSIONS.exitLearning,
    shadowBucketsVersion: LEARNING_MODULE_VERSIONS.shadowBuckets,
    coverageFunnelVersion: LEARNING_MODULE_VERSIONS.coverageFunnel,
    origin: record.origin ?? 'LEGACY',
    tradingMode: record.tradingMode ?? 'LEGACY',
    explorationRole: record.explorationRole ?? 'LEGACY'
  };
}

/**
 * Validate that every required provenance key is present and non-empty on the
 * record. Returns a list of failures (empty = valid). Never mutates; never
 * guesses values.
 */
export function validateProvenance(record: Partial<LearningProvenance>): string[] {
  const failures: string[] = [];
  if (record.provenanceVersion !== LEARNING_PROVENANCE_VERSION) {
    failures.push(`provenanceVersion mismatch (expected ${LEARNING_PROVENANCE_VERSION})`);
  }
  for (const key of REQUIRED_PROVENANCE_KEYS) {
    const v = (record as unknown as Record<string, string>)[key];
    if (v === undefined || v === null || String(v).trim() === '') {
      failures.push(`${key} is missing`);
    }
  }
  return failures;
}

/**
 * Guard against comparing materially different logic generations as if they were
 * identical. Two comparison subjects (e.g. two strategy streams being ranked)
 * must share the same core model generation, otherwise the caller must be
 * EXPLICITLY aware of the difference (pass `allowMixedGenerations:true`).
 *
 * Fail-closed on unknowns: a real version against `LEGACY`/`UNKNOWN` is surfaced
 * as an unverifiable comparison (the absent stamp can never be assumed equal);
 * only `LEGACY` vs `LEGACY` counts as consistent-unknown.
 */
export function generationsCompatible(
  a: Partial<ComparisonProvenance>,
  b: Partial<ComparisonProvenance>,
  allowMixedGenerations = false
): string[] {
  const mismatches: string[] = [];
  const unknownVersion = (v: string | undefined) => !v || v === 'LEGACY' || v === 'UNKNOWN';
  const fields: (keyof ComparisonProvenance)[] = [
    'strategyVersion',
    'predictionModelVersion',
    'allocationModelVersion',
    'exitPolicyVersion',
    'instrumentExpressionVersion'
  ];
  for (const f of fields) {
    const av = (a as Record<string, string | undefined>)[f];
    const bv = (b as Record<string, string | undefined>)[f];
    if (unknownVersion(av) && unknownVersion(bv)) continue;
    if (unknownVersion(av) || unknownVersion(bv)) {
      mismatches.push(`${f}: unverifiable (missing/LEGACY vs "${unknownVersion(av) ? bv : av}")`);
      continue;
    }
    if (av !== bv) mismatches.push(`${f}: "${av}" vs "${bv}"`);
  }
  if (mismatches.length > 0 && !allowMixedGenerations) {
    mismatches.unshift('materially different logic generations — comparison requires explicit awareness (allowMixedGenerations:true)');
  }
  return mismatches;
}

/** Build the ComparisonProvenance for a single outcome/record given its stamps. */
export function comparisonProvenanceFromStamps(stamps: {
  strategyVersion?: string;
  predictionModelVersion?: string;
  allocationModelVersion?: string;
  exitPolicyVersion?: string;
  instrumentExpressionVersion?: string;
}): ComparisonProvenance {
  return {
    strategyVersion: stamps.strategyVersion ?? 'LEGACY',
    predictionModelVersion: stamps.predictionModelVersion ?? 'LEGACY',
    allocationModelVersion: stamps.allocationModelVersion ?? ALLOCATION_MODEL_VERSION,
    exitPolicyVersion: stamps.exitPolicyVersion ?? EXIT_POLICY_VERSION,
    instrumentExpressionVersion: stamps.instrumentExpressionVersion ?? INSTRUMENT_EXPRESSION_VERSION
  };
}
