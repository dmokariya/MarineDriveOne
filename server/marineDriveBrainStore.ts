// server/marineDriveBrainStore.ts
// MD-BRAIN-01: durable US/Alpaca Shadow Brain lifecycle state + bounded event log.
// Restart-safe via the canonical durable store. Idempotent by event id.
// Read-only with respect to execution: never enables LIVE, never places orders.

import { loadDurableJson, saveDurableJson, type DurableDocRef } from './durableServerState.js';
import { getLearningEvidenceWindow } from './tradeEvidenceStore.js';
import { isHumanDisabledStrategy } from '../src/config/marineDriveStrategyStatus.js';
import { STRATEGY_REGISTRY } from '../src/utils/strategyRegistry.js';
import {
  MD_BRAIN_VERSION,
  admitBrainEvidence,
  applyBrainAllocation,
  brainBlocksAutoTrader,
  evaluateBrain,
  type BrainEvent,
  type BrainHealth,
  type BrainLifecycleState,
  type BrainSnapshot
} from '../src/utils/marineDriveBrain.js';
import { brainFilterDamping, brainRankDeltas, computeBrainDiagnostics } from '../src/utils/marineDriveBrainDiagnostics.js';
import { computeCohortEdgeGates, type CohortEdgeRow } from '../src/utils/cohortEdgeGate.js';
import { computeLiteComparison } from '../src/utils/marineDriveLiteComparison.js';
import { buildBrainCrossSectionalResearch } from './crossSectionalResearchStore.js';
import type { CrossSectionalOosResult } from '../src/utils/crossSectionalResearch.js';
import { policyMetricsFromClosed, type PolicyClosedOutcome } from '../src/utils/marineDriveLitePolicy.js';
import type { LiteOutcomeRecord } from '../src/utils/marineDriveLiteBook.js';
import { getCachedLiteBook, isLiteBookEnabled, loadLiteBook } from './marineDriveLiteStore.js';
import { getAutoTraderStatus } from './autoTraderState.js';
import { getSelectionFilterDecisions } from './marineDriveSelectionStore.js';
import { LEARNING_EPOCH_ID } from '../src/utils/learningEpoch.js';
import { isTrustedLearningOutcome } from '../src/utils/shadowEvidence.js';

const REF: DurableDocRef = {
  collection: 'marinedrive_server_state',
  docId: 'brain_state',
  fileName: 'marinedrive_brain.json'
};

const MAX_EVENTS = 500;
const SNAPSHOT_STALE_MS = 5 * 60_000;
// W8: the Brain reads the bounded REPRESENTATIVE evidence window (newest rows +
// older canonically-trusted rows) instead of the latest-1000, so a large recent
// unverified tail cannot crowd older trusted samples out of Brain evaluation.
// Bounded and canonical-gated upstream; this changes only the Advisory input.

export interface BrainPersistedState {
  statuses: Record<string, BrainLifecycleState>;
  cohortDeltas: Record<string, number>;
  cohortEdgeGates: Record<string, number>;
  filterDamping: number;
  events: BrainEvent[];
  lastEvaluatedAtMs: number;
  health: BrainHealth;
  healthReason: string | null;
  trustedOutcomes: number;
  brainVersion: string;
  learningEpochId: string;
}

let cache: BrainPersistedState | null = null;
/**
 * In-process cache of the latest genuine OOS cross-sectional verdict. Only a
 * `SUPPORTED_OOS` verdict unlocks a (bounded, SHADOW-only) ranking nudge in the
 * executor. It is re-derived on each Brain evaluation; absence fails closed.
 */
let crossSectionalOosCache: CrossSectionalOosResult | null = null;

export function emptyBrainState(): BrainPersistedState {
  return {
    statuses: {},
    cohortDeltas: {},
    cohortEdgeGates: {},
    filterDamping: 1,
    events: [],
    lastEvaluatedAtMs: 0,
    health: 'HEALTHY',
    healthReason: null,
    trustedOutcomes: 0,
    brainVersion: MD_BRAIN_VERSION,
    learningEpochId: LEARNING_EPOCH_ID
  };
}

function sanitizeEvent(value: unknown): BrainEvent | null {
  if (!value || typeof value !== 'object') return null;
  const r = value as Record<string, unknown>;
  if (typeof r.id !== 'string' || !r.id) return null;
  if (typeof r.kind !== 'string') return null;
  return {
    id: r.id,
    atMs: Number.isFinite(Number(r.atMs)) ? Number(r.atMs) : 0,
    kind: r.kind as BrainEvent['kind'],
    symbol: typeof r.symbol === 'string' ? r.symbol : null,
    strategyVersion: typeof r.strategyVersion === 'string' ? r.strategyVersion : null,
    decision: typeof r.decision === 'string' ? r.decision : String(r.kind),
    reason: typeof r.reason === 'string' ? r.reason : '',
    reasonCode: typeof r.reasonCode === 'string' ? r.reasonCode : '',
    usedInDecision: r.usedInDecision && typeof r.usedInDecision === 'object' ? r.usedInDecision as Record<string, unknown> : {},
    researchOnly: r.researchOnly && typeof r.researchOnly === 'object' ? r.researchOnly as Record<string, unknown> : {},
    next: Array.isArray(r.next) ? r.next as BrainEvent['next'] : [],
    brainVersion: typeof r.brainVersion === 'string' ? r.brainVersion : MD_BRAIN_VERSION,
    book: r.book === 'SHADOW' || r.book === 'LIVE' ? r.book : 'NONE'
  };
}

export async function loadBrainState(): Promise<BrainPersistedState> {
  const parsed = await loadDurableJson<Partial<BrainPersistedState>>(REF);
  if (!parsed || typeof parsed !== 'object') {
    cache = emptyBrainState();
    return cache;
  }
  const statuses: Record<string, BrainLifecycleState> = {};
  if (parsed.statuses && typeof parsed.statuses === 'object') {
    for (const [k, v] of Object.entries(parsed.statuses)) {
      if (v === 'EXPLORING' || v === 'PROBATION' || v === 'PROMOTED' || v === 'DETERIORATING' || v === 'DEMOTED' || v === 'DISABLED') {
        statuses[k] = isHumanDisabledStrategy(k) ? 'DISABLED' : v;
      }
    }
  }
  const events = Array.isArray(parsed.events)
    ? parsed.events.map(sanitizeEvent).filter((e): e is BrainEvent => e !== null).slice(-MAX_EVENTS)
    : [];
  if (parsed.learningEpochId !== LEARNING_EPOCH_ID || parsed.brainVersion !== MD_BRAIN_VERSION) {
    cache = { ...emptyBrainState(), events };
    void saveBrainState(cache, true).catch(() => undefined);
    return cache;
  }
  cache = {
    statuses,
    cohortDeltas: parsed.cohortDeltas && typeof parsed.cohortDeltas === 'object' ? parsed.cohortDeltas as Record<string, number> : {},
    cohortEdgeGates: parsed.cohortEdgeGates && typeof parsed.cohortEdgeGates === 'object' ? parsed.cohortEdgeGates as Record<string, number> : {},
    filterDamping: typeof parsed.filterDamping === 'number' ? parsed.filterDamping : 1,
    events,
    lastEvaluatedAtMs: Number.isFinite(Number(parsed.lastEvaluatedAtMs)) ? Number(parsed.lastEvaluatedAtMs) : 0,
    health: parsed.health === 'DEGRADED' || parsed.health === 'PAUSED' ? parsed.health : 'HEALTHY',
    healthReason: typeof parsed.healthReason === 'string' ? parsed.healthReason : null,
    trustedOutcomes: Number.isFinite(Number(parsed.trustedOutcomes)) ? Number(parsed.trustedOutcomes) : 0,
    brainVersion: MD_BRAIN_VERSION,
    learningEpochId: LEARNING_EPOCH_ID
  };
  return cache;
}

export async function saveBrainState(state: BrainPersistedState, forceFirestore = false): Promise<boolean> {
  cache = state;
  return saveDurableJson(REF, state, { forceFirestore, minIntervalMs: 10 * 60_000 });
}

export function getCachedBrainStatuses(): Record<string, BrainLifecycleState> {
  return cache?.statuses ?? {};
}

const BRAIN_EVAL_INTERVAL_MS = 5 * 60_000;

/**
 * Throttled evaluation for the server AutoTrader loop. Returns the cached
 * lifecycle statuses, refreshing them at most once per interval so the SHADOW
 * ranking hint stays current without scanning evidence on every cycle.
 *
 * Phase 6: Brain is an ADVISORY ranking input only. This function never throws —
 * a Brain evaluation failure must never abort scanning or block entries. Callers
 * read `getCachedBrainHealth()` to make any unavailability explicit.
 */
export async function ensureBrainEvaluated(nowMs: number = Date.now()): Promise<Record<string, BrainLifecycleState>> {
  try {
    const current = cache ?? await loadBrainState();
    if (nowMs - current.lastEvaluatedAtMs > BRAIN_EVAL_INTERVAL_MS) {
      const next = await evaluateAndCommitBrain(nowMs);
      return next.statuses;
    }
    return current.statuses;
  } catch {
    // Advisory only: fall back to the last known statuses (or none). Execution and
    // risk gates never depend on this value.
    return cache?.statuses ?? {};
  }
}

/** Phase 6: read-only Brain health so unavailability is explicit, never an empty "approval". */
export function getCachedBrainHealth(): { health: BrainHealth; healthReason: string | null; lastEvaluatedAtMs: number; trustedOutcomes: number } | null {
  if (!cache) return null;
  return {
    health: cache.health,
    healthReason: cache.healthReason,
    lastEvaluatedAtMs: cache.lastEvaluatedAtMs,
    trustedOutcomes: cache.trustedOutcomes
  };
}

export function mergeBrainEvents(existing: BrainEvent[], incoming: BrainEvent[]): BrainEvent[] {
  const byId = new Map<string, BrainEvent>();
  for (const e of existing) byId.set(e.id, e);
  for (const e of incoming) byId.set(e.id, e);
  return [...byId.values()].sort((a, b) => a.atMs - b.atMs).slice(-MAX_EVENTS);
}

function strategyVersions(): string[] {
  return Object.keys(STRATEGY_REGISTRY);
}

function readEvidence(): unknown[] {
  try {
    return getLearningEvidenceWindow().rows as unknown[];
  } catch {
    return [];
  }
}

function inferInstrumentType(row: Record<string, unknown>): string {
  const explicit = String(row.instrumentType || '').toUpperCase();
  if (explicit === 'OPTION' || explicit === 'EQUITY') return explicit;
  const cat = String(row.category || '').toUpperCase();
  return cat.includes('FNO') || cat.includes('OPTION') ? 'OPTION' : 'EQUITY';
}

export function trustedCohortRows(records: readonly unknown[]): CohortEdgeRow[] {
  const out: CohortEdgeRow[] = [];
  for (const item of records || []) {
    if (!item || typeof item !== 'object') continue;
    if (!isTrustedLearningOutcome(item as any)) continue;
    const r = item as Record<string, unknown>;
    out.push({
      instrumentType: inferInstrumentType(r),
      direction: String(r.positionSide || r.direction || 'UNKNOWN'),
      marketRegime: String(r.marketRegime || 'UNKNOWN'),
      rMultiple: Number(r.rMultiple) || 0,
      // Option side is preserved so CE and PE cohorts are gated separately.
      optionType: String(r.optionType || 'NA').toUpperCase()
    });
  }
  return out;
}

export async function evaluateAndCommitBrain(nowMs: number = Date.now()): Promise<BrainPersistedState> {
  const previous = cache ?? await loadBrainState();
  let records: unknown[];
  try {
    records = getLearningEvidenceWindow().rows as unknown[];
  } catch {
    const paused: BrainPersistedState = {
      ...previous,
      health: 'PAUSED',
      healthReason: 'LEARNING DEGRADED — evidence store unavailable',
      lastEvaluatedAtMs: nowMs
    };
    await saveBrainState(paused);
    return paused;
  }
  const admitted = admitBrainEvidence(records);
  const versions = strategyVersions();
  const humanDisabled = versions.filter((v) => isHumanDisabledStrategy(v));
  const result = evaluateBrain({
    outcomes: admitted.outcomes,
    previous: previous.statuses,
    humanDisabled,
    strategyVersions: versions,
    nowMs,
    integrityOk: admitted.integrityOk
  });
  // MD-XSECT-RESEARCH-01: read-only cross-sectional OOS verdict. Derived from
  // persisted decision-time contexts; cached so the executor can consult it
  // without recomputing. A failure here never blocks the lifecycle evaluation.
  try {
    crossSectionalOosCache = buildBrainCrossSectionalResearch(admitted.outcomes, nowMs).oos;
  } catch {
    crossSectionalOosCache = null;
  }
  const next: BrainPersistedState = {
    statuses: result.statuses,
    cohortDeltas: Object.fromEntries(brainRankDeltas(records)),
    cohortEdgeGates: Object.fromEntries(computeCohortEdgeGates(trustedCohortRows(records))),
    filterDamping: brainFilterDamping(await getSelectionFilterDecisions()),
    events: mergeBrainEvents(previous.events, result.events),
    lastEvaluatedAtMs: nowMs,
    health: result.health,
    healthReason: result.healthReason,
    trustedOutcomes: admitted.outcomes.length,
    brainVersion: MD_BRAIN_VERSION,
    learningEpochId: LEARNING_EPOCH_ID
  };
  await saveBrainState(next);
  return next;
}

export function getCachedBrainCohortDeltas(): Record<string, number> {
  return cache?.cohortDeltas ?? {};
}

/** Latest OOS cross-sectional verdict, or null when none is available (fails closed). */
export function getCachedCrossSectionalOos(): CrossSectionalOosResult | null {
  return crossSectionalOosCache;
}

export function resetCrossSectionalOosForTests(): void {
  crossSectionalOosCache = null;
}

export function getCachedBrainFilterDamping(): number {
  return cache?.filterDamping ?? 1;
}

export function getCachedCohortEdgeGates(): Record<string, number> {
  return cache?.cohortEdgeGates ?? {};
}

export async function appendBrainEvents(incoming: BrainEvent[]): Promise<void> {
  if (!incoming.length) return;
  const previous = cache ?? await loadBrainState();
  await saveBrainState({ ...previous, events: mergeBrainEvents(previous.events, incoming) });
}

export async function buildBrainSnapshot(nowMs: number = Date.now()): Promise<BrainSnapshot> {
  const state = cache ?? await loadBrainState();
  const stale = nowMs - state.lastEvaluatedAtMs > SNAPSHOT_STALE_MS;
  const current = stale ? await evaluateAndCommitBrain(nowMs) : state;
  const records = readEvidence();
  const admitted = admitBrainEvidence(records);
  const versions = strategyVersions();
  const humanDisabled = versions.filter((v) => isHumanDisabledStrategy(v));
  const evaluated = evaluateBrain({
    outcomes: admitted.outcomes,
    previous: current.statuses,
    humanDisabled,
    strategyVersions: versions,
    nowMs,
    integrityOk: current.health !== 'PAUSED' && admitted.corruptedExcluded === 0,
    applyTransitions: false
  });
  const dayStart = Date.UTC(new Date(nowMs).getUTCFullYear(), new Date(nowMs).getUTCMonth(), new Date(nowMs).getUTCDate());
  const today = current.events.filter((e) => e.atMs >= dayStart);
  const counts: Record<BrainLifecycleState, number> = {
    EXPLORING: 0, PROBATION: 0, PROMOTED: 0, DETERIORATING: 0, DEMOTED: 0, DISABLED: 0
  };
  for (const row of evaluated.evaluations) counts[row.state] += 1;
  const liteDoc = getCachedLiteBook() ?? await loadLiteBook();
  // FULL and LITE run together whenever SHADOW/Paper evidence collection is active.
  const autoStatus = getAutoTraderStatus(nowMs);
  const fullRunning = autoStatus.desiredRunning && autoStatus.effectiveMode === 'SHADOW';
  const liteEnabled = isLiteBookEnabled();
  const liteRunning = liteEnabled && fullRunning;
  const toPolicyClosed = (c: LiteOutcomeRecord): PolicyClosedOutcome => ({
    strategyVersion: c.strategyVersion,
    symbol: c.symbol,
    direction: c.direction === 'SELL' ? 'SHORT' : 'LONG',
    grossPnlUSD: c.grossPnlUSD,
    netPnlUSD: c.netPnlUSD,
    closedAtMs: c.closedAtMs
  });
  const liteClosed = liteDoc.closed.map(toPolicyClosed);
  const liteComparison = computeLiteComparison(records);
  const crossSectionalResearch = buildBrainCrossSectionalResearch(admitted.outcomes, nowMs);
  crossSectionalOosCache = crossSectionalResearch.oos;
  const selectionDecisions = await getSelectionFilterDecisions();
  const liteByStrategy = [...new Set(liteDoc.closed.map((c) => c.strategyVersion))].sort().map((v) => ({
    strategyVersion: v,
    metrics: policyMetricsFromClosed(liteDoc.closed.filter((c) => c.strategyVersion === v).map(toPolicyClosed))
  }));
  return {
    version: MD_BRAIN_VERSION,
    health: current.health,
    healthReason: current.healthReason,
    generatedAtMs: nowMs,
    lastEvaluatedAtMs: current.lastEvaluatedAtMs,
    observedStrategies: evaluated.evaluations.length,
    counts,
    trustedOutcomes: admitted.outcomes.length,
    decisionsToday: today.length,
    tradesAcceptedToday: today.filter((e) => e.kind === 'TRADE').length,
    tradesRejectedToday: today.filter((e) => e.kind === 'SKIP').length,
    lastDecision: current.events.length ? current.events[current.events.length - 1] : null,
    nextEvaluation: 'after the next Shadow close (or within 60s on this screen)',
    evidenceStoreHealth: current.health === 'PAUSED' ? 'UNAVAILABLE' : 'OK',
    strategies: evaluated.evaluations,
    events: current.events.slice(-200).reverse(),
    liveAutonomous: false,
    forbidden: evaluated.forbidden,
    diagnostics: computeBrainDiagnostics(records, selectionDecisions),
    liteComparison,
    crossSectional: {
      trusted: crossSectionalResearch.trusted,
      counterfactual: crossSectionalResearch.counterfactual,
      oos: crossSectionalResearch.oos,
      observation: crossSectionalResearch.observation,
      summary: crossSectionalResearch.summary
    },
    books: {
      full: { running: fullRunning, mode: autoStatus.effectiveMode },
      lite: { enabled: liteEnabled, running: liteRunning }
    },
    liteBook: {
      enabled: liteEnabled,
      running: liteRunning,
      openCount: liteDoc.state.positions.length,
      closedCount: liteDoc.closed.length,
      lastCycleAtMs: liteDoc.updatedAtMs,
      metrics: policyMetricsFromClosed(liteClosed),
      fullMetrics: liteComparison.full,
      byStrategy: liteByStrategy,
      positions: liteDoc.state.positions.slice(0, 50).map((p) => ({
        id: p.id,
        symbol: p.symbol,
        strategyVersion: p.strategyVersion,
        direction: p.direction,
        entryPrice: Number(p.entryPrice) || 0,
        currentPrice: Number(p.currentPrice) || 0,
        quantity: Number(p.quantity) || 0,
        openedAtMs: Number(p.openedAtMs) || 0,
        stopLossPrice: Number(p.stopLossPrice ?? p.initialStopLossPrice) || 0,
        targetPrice: Number(p.targetPrice) || 0,
        mfePct: Number(p.mfePct) || 0,
        mfeR: Number(p.mfeR) || 0,
        maePct: Number(p.maePct) || 0,
        maeR: Number(p.maeR) || 0,
        quoteSource: p.quoteSource || 'SHADOW_SIMULATED'
      })),
      closed: liteDoc.closed.slice(-50).reverse().map((c) => ({
        id: c.id,
        book: c.book || 'LITE',
        symbol: c.symbol,
        strategyVersion: c.strategyVersion,
        direction: c.direction,
        entryPrice: Number(c.entryPrice) || 0,
        exitPrice: Number(c.exitPrice) || 0,
        quantity: Number(c.quantity) || 0,
        rMultiple: Number(c.rMultiple) || 0,
        netPnlUSD: c.netPnlUSD,
        grossPnlUSD: c.grossPnlUSD,
        costsUSD: c.costsUSD,
        result: c.result,
        closedAtMs: c.closedAtMs,
        openedAtMs: Number(c.openedAtMs) || 0,
        exitReason: c.exitReason,
        quoteSource: c.quoteSource || 'SHADOW_SIMULATED'
      })),
      rejections: liteDoc.rejections,
      buckets: liteDoc.buckets,
      disposition: liteDoc.disposition
    }
  };
}

export { applyBrainAllocation, brainBlocksAutoTrader };
