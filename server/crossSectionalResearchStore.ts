// server/crossSectionalResearchStore.ts
// Read-only adapter: maps existing MarineDrive evidence into the pure
// cross-sectional research module so the Brain can OBSERVE peer-relative
// candidate ranking without acting on it.
//
// Two deliberately separate populations:
//   - TRUSTED: closed outcomes that carry a genuine decision-time snapshot.
//   - COUNTERFACTUAL: rejected candidates (the rejection logbook), which carry
//     decision-time score/rvol/delta plus a later "would have" outcome.
//
// Counterfactual rows are never merged into trusted evidence; the pure module
// stamps each section with its evidence class. This module places no orders,
// changes no eligibility, and imports no execution code.

import { getStoredRejectedTrades, type StoredRejectedTradeRecord } from './dataFileLogger.js';
import type { DbEmpiricalOutcome } from './tradeEvidenceStore.js';
import {
  attachCrossSectionalOutcomes,
  buildCrossSectionalBrainObservation,
  buildCrossSectionalSnapshot,
  evaluateCrossSectionalCohorts,
  DEFAULT_WINDOW_MS,
  type CrossSectionalBrainObservation,
  type CrossSectionalObservation,
  type CrossSectionalOutcome,
  type CrossSectionalResearchSection
} from '../src/utils/crossSectionalResearch.js';

const MAX_REJECTED_SCAN = 1000;

export interface BrainCrossSectionalResearch {
  trusted: CrossSectionalResearchSection | null;
  counterfactual: CrossSectionalResearchSection | null;
  observation: CrossSectionalBrainObservation;
  summary: {
    trustedObserved: number;
    trustedSkippedNoDecisionTime: number;
    counterfactualObserved: number;
    counterfactualResolved: number;
    windowMs: number;
    asOfMs: number;
  };
}

interface AdapterRecord {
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

function trustedRecord(record: unknown): AdapterRecord | null {
  if (!record || typeof record !== 'object') return null;
  const r = record as DbEmpiricalOutcome & {
    decisionTimeSnapshot?: {
      capturedAtMs?: number;
      volatilityContext?: { rvol?: number; atr?: number };
    };
    relativeStrengthRatio?: number;
  };
  const snapshot = r.decisionTimeSnapshot;
  const capturedAtMs = asNumber(snapshot?.capturedAtMs);
  // Without a genuine decision-time stamp we cannot place the candidate in time
  // point-in-time; it is skipped rather than approximated from the close time.
  if (capturedAtMs === undefined) return null;
  const observation: CrossSectionalObservation = {
    candidateId: r.decisionId || r.id,
    symbol: r.symbol,
    side: sideFrom(r.positionSide),
    capturedAtMs,
    strategyVersion: r.strategyVersion,
    category: r.instrumentType,
    marketRegime: r.marketRegime,
    sessionBucket: r.timeBucket,
    rvol: asNumber(snapshot?.volatilityContext?.rvol),
    benchmarkRelativeReturnPct: asNumber(r.relativeStrengthRatio),
    atrPct: asNumber(snapshot?.volatilityContext?.atr)
  };
  const outcome: CrossSectionalOutcome = {
    kind: 'TRUSTED',
    netPnlUSD: asNumber(r.netPnlUSD),
    rMultiple: asNumber(r.rMultiple),
    result: r.result,
    costsUSD: asNumber(r.costsUSD)
  };
  return { observation, outcome };
}

function counterfactualRecord(r: StoredRejectedTradeRecord): AdapterRecord {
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
  let trustedObserved = 0;
  let trustedSkippedNoDecisionTime = 0;
  let counterfactualObserved = 0;
  let counterfactualResolved = 0;
  try {
    const trustedRecords: AdapterRecord[] = [];
    for (const record of (records || []).slice(0, MAX_REJECTED_SCAN)) {
      const adapted = trustedRecord(record);
      if (adapted) trustedRecords.push(adapted);
      else if (record && typeof record === 'object') trustedSkippedNoDecisionTime += 1;
    }
    trustedObserved = trustedRecords.length;
    if (trustedRecords.length > 0) {
      const snapshot = buildCrossSectionalSnapshot(trustedRecords.map((r) => r.observation), { windowMs, asOfMs: nowMs });
      const outcomeMap: Record<string, CrossSectionalOutcome> = {};
      for (const r of trustedRecords) if (r.outcome) outcomeMap[r.observation.candidateId] = r.outcome;
      trusted = evaluateCrossSectionalCohorts({
        label: 'trusted_outcomes',
        evidenceClass: 'TRUSTED',
        snapshot,
        results: attachCrossSectionalOutcomes(snapshot, outcomeMap)
      });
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
    observation: buildCrossSectionalBrainObservation({ trusted, counterfactual }),
    summary: {
      trustedObserved,
      trustedSkippedNoDecisionTime,
      counterfactualObserved,
      counterfactualResolved,
      windowMs,
      asOfMs: nowMs
    }
  };
}
