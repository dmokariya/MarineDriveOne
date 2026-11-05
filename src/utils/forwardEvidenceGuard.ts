// src/utils/forwardEvidenceGuard.ts
// HARD BOUNDARY: BACKTEST / REPLAY / HISTORICAL simulations must NEVER enter
// trusted forward-learning evidence.
//
// This module detects EXPLICIT non-forward provenance markers so ingestion points
// can refuse them (and reports can label them) WITHOUT touching the protected
// trust gate in shadowEvidence.ts. It cannot detect a record that carries no
// provenance marker and fabricates self-consistent quotes; rejecting THAT is the
// canonical `isTrustedLearningOutcome` proof check's job. The purpose here is to
// make the explicit backtest/replay/historical path impossible to admit by
// accident. It only ever refuses evidence; it never admits any.

import { isTrustedLearningOutcome } from './shadowEvidence.js';
import type { EmpiricalTradeOutcome } from './probabilityCalibrator.js';

/** Fields that can carry provenance on a candidate evidence record. */
export interface ForwardProvenanceView {
  id?: unknown;
  origin?: unknown;
  ownership?: unknown;
  provenance?: unknown;
  evidenceProvenance?: unknown;
  evidenceClass?: unknown;
  datasetTier?: unknown;
  executionMode?: unknown;
  quoteSource?: unknown;
}

/** Explicit origin values that are never forward, broker-executed evidence. */
export const NON_FORWARD_ORIGINS: ReadonlySet<string> = new Set([
  'BACKTEST',
  'BACKTEST_WALKFORWARD_LTP',
  'HISTORICAL',
  'REPLAY',
  'COUNTERFACTUAL',
  'SIMULATION',
  'RESEARCH',
  'HFT_SIM'
]);

/** Provenance labels that are never forward, broker-executed evidence. */
export const NON_FORWARD_PROVENANCE: ReadonlySet<string> = new Set([
  'BACKTEST',
  'HISTORICAL',
  'REPLAY',
  'COUNTERFACTUAL',
  'SIMULATION',
  'RESEARCH'
]);

/** Legacy/synthetic quote sources that must never be treated as live evidence. */
export const NON_FORWARD_QUOTE_SOURCES: ReadonlySet<string> = new Set([
  'ZERODHA_KITE_LIVE',
  'ZERODHA_KITE',
  'ZERODHA_KITE_TICK_STREAM',
  'ESTIMATED_TICK',
  'DEMO',
  'SYNTHETIC',
  'DATASET_SYNTHETIC_RESEARCH'
]);

function upper(value: unknown): string {
  return String(value ?? '').toUpperCase().trim();
}

/**
 * Returns a human-readable reason when a record explicitly carries BACKTEST /
 * REPLAY / HISTORICAL provenance, otherwise null. Never returns a reason for a
 * normal AUTO/MANUAL record that merely lacks an optional stamp.
 */
export function nonForwardProvenanceReason(record: ForwardProvenanceView | null | undefined): string | null {
  if (!record) return null;

  const origin = upper(record.origin);
  if (origin && (NON_FORWARD_ORIGINS.has(origin) || origin.startsWith('BACKTEST'))) return `origin=${origin}`;

  // Shared Alpaca account: another app's position/order is never MarineDrive
  // forward evidence, even if it carries otherwise-valid broker fills.
  if (upper(record.ownership) === 'EXTERNAL') return 'ownership=EXTERNAL';

  const provenance = upper(record.provenance ?? record.evidenceProvenance ?? record.evidenceClass);
  if (provenance && NON_FORWARD_PROVENANCE.has(provenance)) return `provenance=${provenance}`;

  const datasetTier = upper(record.datasetTier);
  if (datasetTier && (datasetTier.includes('SYNTHETIC') || datasetTier.includes('BACKTEST') || datasetTier.includes('HISTORICAL') || datasetTier.includes('REPLAY'))) {
    return `datasetTier=${datasetTier}`;
  }

  const executionMode = upper(record.executionMode);
  if (executionMode === 'BACKTEST' || executionMode === 'HFT_SIM') return `executionMode=${executionMode}`;

  const quoteSource = upper(record.quoteSource);
  if (quoteSource && NON_FORWARD_QUOTE_SOURCES.has(quoteSource)) return `quoteSource=${quoteSource}`;

  const id = String(record.id ?? '').toLowerCase();
  if (id.startsWith('real-bt-') || id.startsWith('backtest-') || id.startsWith('hist-') || id.startsWith('replay-')) {
    return `id=${record.id}`;
  }

  return null;
}

/**
 * A record is eligible for forward learning only when it carries NO explicit
 * non-forward provenance AND passes the canonical trust gate. This is a strict
 * composition: it can only remove eligibility, never grant it.
 */
export function isForwardLearningEligible(outcome: EmpiricalTradeOutcome): boolean {
  return nonForwardProvenanceReason(outcome as ForwardProvenanceView) === null && isTrustedLearningOutcome(outcome);
}

// ---------------------------------------------------------------------------
// Evidence BOOK tag: FULL vs LITE
//
// The isolated LITE_V1 second book runs the same market data with a frozen
// strategy subset. Its evidence must be distinguishable from the FULL book's
// evidence and can never train FULL learning. The tag is descriptive only — the
// eligibility guarantee is enforced at ingest (LITE rows are forced untrusted).
// ---------------------------------------------------------------------------

export type EvidenceBook = 'FULL' | 'LITE';
export const FULL_BOOK: EvidenceBook = 'FULL';
export const LITE_BOOK: EvidenceBook = 'LITE';

export interface EvidenceBookView {
  book?: unknown;
  decisionPolicy?: unknown;
}

/**
 * Canonical book tag for a record. Only an explicit LITE marker yields 'LITE';
 * everything else (including FULL/absent) is 'FULL', the only live book.
 */
export function evidenceBookOf(record: EvidenceBookView | null | undefined): EvidenceBook {
  if (!record) return FULL_BOOK;
  if (upper(record.book) === 'LITE') return LITE_BOOK;
  if (upper(record.decisionPolicy) === 'LITE_V1') return LITE_BOOK;
  return FULL_BOOK;
}

/** True when a record is LITE-book evidence (never FULL learning). */
export function isLiteBookEvidence(record: EvidenceBookView | null | undefined): boolean {
  return evidenceBookOf(record) === LITE_BOOK;
}
