// server/crossSectionalResearchStore.ts
// Read-only adapter: maps existing MarineDrive evidence into the pure
// cross-sectional research module so the Brain can OBSERVE peer-relative
// candidate ranking without acting on it.
//
// TRUSTED population (Gap 1): each outcome carries its OWN immutable
// decision-time cross-sectional context, frozen at entry. Ranking is read from
// that context — never recomputed against later peers. Legacy outcomes without
// it stay UNRANKED and are never backfilled.
//
// COUNTERFACTUAL population: rejected candidates (rejection logbook), which
// carry decision-time score/rvol/delta plus a later "would have" outcome. They
// are held in a separate evidence class and never become provider evidence.
//
// Gap 2: a genuine time-split OOS verdict is produced from the persisted trusted
// contexts. Only SUPPORTED_OOS may influence candidate priority.

import { getStoredRejectedTrades, type StoredRejectedTradeRecord } from './dataFileLogger.js';
import type { DbEmpiricalOutcome } from './tradeEvidenceStore.js';
import {
  attachCrossSectionalOutcomes,
  buildCrossSectionalBrainObservation,
  buildCrossSectionalSnapshot,
  evaluateCrossSectionalCohorts,
  evaluateCrossSectionalOos,
  evaluatePersistedCrossSectional,
  DEFAULT_WINDOW_MS,
  type CrossSectionalBrainObservation,
  type CrossSectionalObservation,
  type CrossSectionalOutcome,
  type CrossSectionalOosResult,
  type CrossSectionalOosRow,
  type CrossSectionalPersistedContext,
  type CrossSectionalResearchSection
} from '../src/utils/crossSectionalResearch.js';

const MAX_REJECTED_SCAN = 1000;

export interface BrainCrossSectionalResearch {
  trusted: CrossSectionalResearchSection | null;
  counterfactual: CrossSectionalResearchSection | null;
  oos: CrossSectionalOosResult | null;
  observation: CrossSectionalBrainObservation;
  summary: {
    trustedObserved: number;
    /** Trusted outcomes with no persisted decision-time context (legacy/unranked). */
    trustedLegacyUnranked: number;
    counterfactualObserved: number;
    counterfactualResolved: number;
    windowMs: number;
    asOfMs: number;
  };
}

interface PersistedTrustedRow {
  context: CrossSectionalPersistedContext;
  outcome: CrossSectionalOutcome;
}

interface CounterfactualRecord {
  observation: CrossSectionalObservation;
  outcome: CrossSectionalOutcome | null;
}

function sideFrom(value: unknown): 'LONG' | 'SHORT' | 'UNKNOWN' {
  const s = String(value || '').toUpperCase();
  if (s === 'SHORT' || s === 'SELL') return 'SHORT';
  if (s === 'LONG' || s === 'BUY') return 'LONG';
  return 'UNKNOWN';
}

function asNumber(value: unknown): number | undefined {
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function trustedRow(record: unknown): PersistedTrustedRow | null {
  if (!record || typeof record !== 'object') return null;
  const r = record as DbEmpiricalOutcome;
  const context = r.crossSectionalContext;
  // No persisted decision-time context ⇒ legacy/UNAVAILABLE. Never reconstruct
  // from the close-time record: that would be lookahead, not what was known.
  if (!context || typeof context !== 'object') return null;
  return {
    context,
    outcome: {
      kind: 'TRUSTED',
      netPnlUSD: asNumber(r.netPnlUSD),
      rMultiple: asNumber(r.rMultiple),
      result: r.result,
      costsUSD: asNumber(r.costsUSD)
    }
  };
}

function counterfactualRecord(r: StoredRejectedTradeRecord): CounterfactualRecord {
  const resolved = r.simulatedOutcomeStatus === 'WOULD_HAVE_WON' || r.simulatedOutcomeStatus === 'WOULD_HAVE_LOST';
  return {
    observation: {
      candidateId: r.id,
      symbol: r.symbol,
      side: sideFrom(r.direction),
      capturedAtMs: asNumber(r.createdAtMs) ?? 0,
      strategyVersion: 'REJECTED_CANDIDATE',
      category: r.category,
      score: asNumber(r.score),
      rvol: asNumber(r.rvol)
    },
    outcome: resolved
      ? {
          kind: 'COUNTERFACTUAL',
          pctReturn: asNumber(r.hypotheticalPnLPct),
          result: r.simulatedOutcomeStatus
        }
      : null
  };
}

/**
 * Build the bounded, read-only cross-sectional research view of existing
 * evidence. Never throws into the caller: a failure returns a NO_DATA view.
 */
export function buildBrainCrossSectionalResearch(
  records: readonly unknown[],
  nowMs: number = Date.now()
): BrainCrossSectionalResearch {
  const windowMs = DEFAULT_WINDOW_MS;
  let trusted: CrossSectionalResearchSection | null = null;
  let counterfactual: CrossSectionalResearchSection | null = null;
  let oos: CrossSectionalOosResult | null = null;
  let trustedObserved = 0;
  let trustedLegacyUnranked = 0;
  let counterfactualObserved = 0;
  let counterfactualResolved = 0;
  try {
    const trustedRows: PersistedTrustedRow[] = [];
    for (const record of (records || []).slice(0, MAX_REJECTED_SCAN)) {
      const row = trustedRow(record);
      if (row) trustedRows.push(row);
      else if (record && typeof record === 'object') trustedLegacyUnranked += 1;
    }
    trustedObserved = trustedRows.length;
    if (trustedRows.length > 0) {
      trusted = evaluatePersistedCrossSectional({
        label: 'trusted_outcomes',
        evidenceClass: 'TRUSTED',
        rows: trustedRows
      });
      const oosRows: CrossSectionalOosRow[] = trustedRows
        .filter((row) => row.context.rank !== null && (row.context.cohort === 'TOP_DECILE' || row.context.cohort === 'BOTTOM_DECILE'))
        .filter((row) => Number.isFinite(row.outcome.rMultiple))
        .map((row) => ({
          capturedAtMs: row.context.capturedAtMs,
          cohort: row.context.cohort,
          metric: Number(row.outcome.rMultiple)
        }));
      if (oosRows.length > 0) oos = evaluateCrossSectionalOos(oosRows);
    }

    const rejected = getStoredRejectedTrades().slice(0, MAX_REJECTED_SCAN).map(counterfactualRecord);
    counterfactualObserved = rejected.length;
    counterfactualResolved = rejected.filter((r) => r.outcome !== null).length;
    if (rejected.length > 0) {
      const snapshot = buildCrossSectionalSnapshot(rejected.map((r) => r.observation), { windowMs, asOfMs: nowMs });
      const outcomeMap: Record<string, CrossSectionalOutcome> = {};
      for (const r of rejected) if (r.outcome) outcomeMap[r.observation.candidateId] = r.outcome;
      counterfactual = evaluateCrossSectionalCohorts({
        label: 'rejected_candidates',
        evidenceClass: 'COUNTERFACTUAL',
        snapshot,
        results: attachCrossSectionalOutcomes(snapshot, outcomeMap)
      });
    }
  } catch (err) {
    // Read-only observer: never surface a failure into the Brain lifecycle.
    console.warn('[Cross-Sectional Research] observation unavailable:', err instanceof Error ? err.message : String(err));
  }

  return {
    trusted,
    counterfactual,
    oos,
    observation: buildCrossSectionalBrainObservation({ trusted, counterfactual, oos }),
    summary: {
      trustedObserved,
      trustedLegacyUnranked,
      counterfactualObserved,
      counterfactualResolved,
      windowMs,
      asOfMs: nowMs
    }
  };
}
