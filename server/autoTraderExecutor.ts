// server/autoTraderExecutor.ts
// Server-side AutoTrader execution engine (GG-ZERO-IDLE-02, US/Alpaca adaptation).
//
// The browser used to be the only executor: when no tab was open the terminal
// stopped scanning, evaluating, entering, exiting and reconciling. This module
// runs the SAME canonical pure functions from `src/utils/` from the existing
// Node/Cloud Run process, so execution continues with no browser attached.
//
// SAFETY / EVIDENCE INVARIANTS
//   - Reuses the canonical scanner, execution-eligibility gate, candidate policy,
//     portfolio risk governor, risk guardian and shadow-evidence preparation.
//     No formula, threshold, sizing, or gate is changed here.
//   - SHADOW-only in this phase. LIVE entries remain browser/ARM-gated; the server
//     never places a real order. A LIVE intent therefore does not execute
//     server-side and is surfaced honestly rather than silently downgraded.
//   - A closed position writes exactly one outcome to the server evidence store
//     with full entry+exit depth proof (`ALPACA_LIVE`, `VERIFIED_SHADOW`), so the
//     learning chain is fed without any browser.
//   - Exits are fail-closed: without a fresh, matching, executable opposite-side
//     quote the position stays OPEN and is retried; no price is invented.
//   - The loop is bounded, unref'd, and never holds the process open.

import fs from 'fs';
import path from 'path';
import type { ActivePosition, LiveTradeSignal, CandleData, SignalPerformanceRecord } from '../src/types.js';
import { getDynamicTradeableContractsMemo } from '../src/data/contracts.js';
import { scanGoldenFunnelUniverse } from '../src/utils/quant/signalScanner.js';
import { lookupLiveQuote, calculateDynamicShadowMetrics } from '../src/utils/quoteLookup.js';
import { evaluateExecutionQuoteEligibility } from '../src/utils/executionEligibility.js';
import {
  evaluateAutoTraderCandidatePolicy,
  isAutoTraderSignalLifecycleEligible
} from '../src/utils/autoTraderCandidatePolicy.js';
import { availableAutoSlots } from '../src/utils/autoTraderCapacity.js';
import { rankAutoTraderCandidates, underlyingKey } from '../src/utils/autoTraderShadowRotation.js';
import { ensureBrainEvaluated, getCachedBrainStatuses, getCachedBrainCohortDeltas, getCachedBrainFilterDamping, getCachedCohortEdgeGates, getCachedBrainHealth, getCachedCrossSectionalOos } from './marineDriveBrainStore.js';
import { scheduleExecutorAdvisory } from './executorAdvisory.js';
import { produceCasCandidates } from '../src/utils/casCandidateProducer.js';
import {
  buildCrossSectionalSnapshot,
  buildCrossSectionalPersistedContext,
  buildCrossSectionalPriority,
  type CrossSectionalObservation,
  type CrossSectionalOosVerdict,
  type CrossSectionalPersistedContext
} from '../src/utils/crossSectionalResearch.js';
import { getUsSessionBucket } from '../src/utils/decisionTimeSnapshot.js';
import { runLiteBookCycle, isLiteBookEnabled, reapExpiredLiteBookPositions, getCachedLiteBook, loadLiteBook } from './marineDriveLiteStore.js';
import { recordSelectionCycle } from './marineDriveSelectionStore.js';
import { candidateThesisKey } from '../src/utils/marineDriveLitePolicy.js';
import { buildSelectionDecisionRecord } from '../src/utils/marineDriveSelectionLedger.js';
import {
  buildDispositionFunnel,
  classifyAutoTraderDisposition,
  emptyDispositionFunnel,
  type AutoTraderDisposition,
  type DispositionEntry,
  type DispositionFunnel
} from '../src/utils/autoTraderDisposition.js';
import { getExecutedTodayByStrategy, recordStrategyExecution, underQuotaStrategyVersions } from '../src/utils/strategyCoverage.js';
import { getStrategyMaxHoldingMins } from '../src/utils/strategyRegistry.js';
import { prepareShadowPositionEntry, prepareShadowPositionExit, type PreparedShadowExit } from '../src/utils/shadowExecutionPreparation.js';
import { shadowProbeConfigFromEnv, type ShadowProbeConfig } from '../src/utils/shadowProbeCohort.js';
import { evaluatePortfolioRiskGovernor } from '../src/utils/portfolioRiskGovernor.js';
import { evaluateAllOpenPositionsRisk } from '../src/utils/positionRiskGuardian.js';
import { normalizeQuantityToLot } from '../src/utils/shadowEvidence.js';
import { deriveEvidenceDimensions } from '../src/utils/evidenceDimensions.js';
import { EVIDENCE_CONFIG_FREEZE_VERSION } from '../src/utils/outcomeProvenance.js';
import { calculateTransactionCosts } from '../src/utils/riskGate.js';
import { calculateCompletedTradeCapitalProductivity } from '../src/utils/capitalProductivityMetrics.js';
import { reconcileExitReasonForFill } from '../src/utils/exitReasonCoherence.js';
import { classifyTradeResult } from '../src/utils/tradeResult.js';
import { etDateKey, etMinutesOfDay } from '../src/utils/etClock.js';
import { fetchServerQuotes, extractSpotIndices, type ServerQuoteBundle } from './serverQuoteProvider.js';
import { fetchServerCandles } from './serverCandleProvider.js';
import { filterTradableEquities } from './serverAssetProvider.js';
import { loadExitPaths, noteOpenTick, notePositionClose, observePostExit, getExitPathRecords } from './exitPathStore.js';
import { getAlpacaServerAdapter } from './adapters/alpacaAdapter.js';
import { submitEconomicOrder, deriveEconomicIntentId, type LiveOrderAdapter } from './serverLiveExecution.js';
import { assertNewExposureAuthority, getLiveControl, type NewExposureAuthority } from './liveControlState.js';
import { buildLiveEntryIntentKey, claimLiveEntryIntent, updateLiveEntryIntent, releaseLiveEntryIntent } from './liveEntryIntentStore.js';
import { upsertLivePositionMeta } from './livePositionStore.js';
import { parseOCCSymbol, isOptionSymbol, US_OPTION_LOT_SIZE } from '../src/utils/occOptionParser.js';
import { mapAlpacaExchange } from '../src/utils/alpacaReconciliation.js';
import { recordOutcomeToDb, hasOutcomeById, revalidateForceCloseOutcomes, type DbEmpiricalOutcome } from './tradeEvidenceStore.js';
import { getAutoTraderStatus, recordHeartbeat, markServerExecutorInactive } from './autoTraderState.js';
import { recordCycleTiming, getCycleTimingSnapshot, resetCycleTimingsForTests } from './cycleTimings.js';
import { evaluateAutomaticEntryAdmission } from './entryAdmissionGate.js';
import { getExecutorLease, resetExecutorLeaseForTests, type ExecutorLeaseStatus } from './executorLease.js';
import { resolveStrategyVersion } from '../src/utils/strategyAttribution.js';
import { publishStrategyAttributionSummary, getStrategyAttributionSummary, classifyAttributionGap, type StrategyAttributionSummary } from '../src/utils/strategyAttributionDiagnostics.js';
import { recordSignalTelemetry, updateSignalOutcome } from './telemetryStore.js';
import { buildTelemetryRecord } from './signalTelemetryMapping.js';
import { notify } from './alertPipeline.js';
import { saveDurableJson, loadDurableJson, type DurableDocRef } from './durableServerState.js';

const DATA_DIR = (process.env.MARINEDRIVE_DATA_DIR || process.env.GOLDENGATE_DATA_DIR || path.join(process.cwd(), 'data'));
const STATE_FILE = path.join(DATA_DIR, 'autotrader_executor_state.json');

/**
 * Durable executor state. On Cloud Run the container disk is replaced on every
 * revision, so open Shadow positions/counters are persisted through the server
 * durable store (Firestore when configured) with the local file as a mirror.
 * A browserless executor's positions therefore survive an instance replacement.
 */
const EXECUTOR_STATE_REF: DurableDocRef = {
  collection: 'marinedrive_server_state',
  docId: 'autotrader_executor_state',
  fileName: 'autotrader_executor_state.json'
};

const EXIT_RESERVATION_TTL_MS = 120_000;
const SYMBOL_COOLDOWN_MS = 5 * 60 * 1000;
const MAX_RECENTLY_EXITED = 200;
const MAX_OPEN_POSITIONS = 120;
const MAX_BATCH_PER_CYCLE = 2;
// Shadow exploration default: broad capacity so the FULL book gathers diverse
// evidence per session. Bounded by MAX_OPEN_POSITIONS and the free-tier guard.
const DEFAULT_MAX_CONCURRENT = 100;
/**
 * Phase 3: when the first hydration finds no usable checkpoint yet (e.g. the
 * durable doc has not propagated on a cold instance), retry a bounded number of
 * times instead of waiting a full day or never retrying.
 */
const HYDRATION_RETRY_INTERVAL_MS = 60_000;
const MAX_HYDRATION_RETRIES = 5;
const CORE_ETFS = ['SPY', 'QQQ', 'DIA', 'IWM', 'XLK', 'XLF'];

/**
 * Pace/evidence concentration: strategies that held up out-of-sample in the last
 * historical walk-forward report (`data/historical_research.json`), cached for an
 * hour. Used only as a bounded SHADOW ranking hint; never affects LIVE and never
 * eliminates a candidate.
 */
const FOCUS_STRATEGIES_TTL_MS = 60 * 60_000;
let focusStrategiesCache: { atMs: number; set: ReadonlySet<string> } | null = null;

/**
 * Operator-directed SHADOW probe (`MARINEDRIVE_SHADOW_PROBE_BUCKETS` /
 * `_UNTIL`). Read at most once a minute; inactive when unset, malformed, or
 * expired. Rank-only and SHADOW-only — it never gates execution or LIVE.
 */
const SHADOW_PROBE_TTL_MS = 60_000;
let shadowProbeCache: { atMs: number; config: ShadowProbeConfig } | null = null;
let lastShadowProbeLogSignature = '';
function getShadowProbeConfig(nowMs: number): ShadowProbeConfig {
  if (shadowProbeCache && nowMs - shadowProbeCache.atMs < SHADOW_PROBE_TTL_MS) return shadowProbeCache.config;
  const config = shadowProbeConfigFromEnv(nowMs);
  const signature = config.active ? [...config.buckets].sort().join('|') : 'inactive';
  if (signature !== lastShadowProbeLogSignature) {
    lastShadowProbeLogSignature = signature;
    if (config.active) {
      console.log(`[Server Executor] SHADOW probe active: ${config.buckets.size} bucket(s), until ${new Date(config.untilMs as number).toISOString()}`);
    }
  }
  shadowProbeCache = { atMs: nowMs, config };
  return config;
}
function getFocusStrategies(nowMs: number): ReadonlySet<string> {
  if (focusStrategiesCache && nowMs - focusStrategiesCache.atMs < FOCUS_STRATEGIES_TTL_MS) return focusStrategiesCache.set;
  const set = new Set<string>();
  try {
    const file = path.join(DATA_DIR, 'historical_research.json');
    if (fs.existsSync(file)) {
      const report = JSON.parse(fs.readFileSync(file, 'utf8')) as { walkForward?: Array<{ strategyVersion?: unknown; verdict?: unknown }> };
      for (const row of report.walkForward ?? []) {
        if (row?.verdict === 'SURVIVOR' && typeof row.strategyVersion === 'string' && row.strategyVersion) set.add(row.strategyVersion);
      }
    }
  } catch { /* absent/unreadable report -> no focus set (unchanged ranking) */ }
  focusStrategiesCache = { atMs: nowMs, set };
  return set;
}

export interface ServerCycleSummary {
  startedAtMs: number;
  completedAtMs: number;
  durationMs: number;
  quotesRequested: number;
  quotesTrusted: number;
  candidatesScanned: number;
  candidatesEligible: number;
  entriesExecuted: number;
  exitsTriggered: number;
  openPositionsAfter: number;
  /** true when the account is OPRA-entitled (options can become ALPACA_LIVE). */
  optionEntitled?: boolean;
  /** Phase 1: normalized FULL-book disposition funnel (observability only). */
  disposition?: DispositionFunnel;
  errors: string[];
}

export interface ServerExecutorStatus {
  running: boolean;
  mode: 'SHADOW' | 'LIVE';
  effectiveMode: 'SHADOW' | 'LIVE';
  active: boolean;
  lastCycleAtMs: number | null;
  cycleCount: number;
  maxConcurrentPositions: number;
  sessionTradesCount: number;
  targetSessionTrades: number | null;
  openPositionCount: number;
  openPositions: ActivePosition[];
  lastSummary: ServerCycleSummary | null;
  /** Read-only strategy-attribution diagnostic from the last scan (DATA_GAP vs STRICT_RULES). */
  strategyAttribution?: (StrategyAttributionSummary & { gap: string }) | null;
  /** Read-only evidence-gated cohort penalties (INSTRUMENT|DIRECTION|REGIME -> GS delta). */
  cohortEdgeGates?: Record<string, number>;
  /** Count of captured entry->post-exit price paths (exit counterfactual data). */
  exitPathCount?: number;
  /** Phase 1: normalized FULL-book disposition funnel from the last cycle. */
  lastDisposition?: DispositionFunnel | null;
  /** Phase 3: how persisted state was recovered on the last hydration. */
  lastHydration?: ServerHydrationRecovery | null;
  /**
   * Phase 6: advisory Brain health. `null`/non-HEALTHY means ranking hints are
   * unavailable or degraded — execution is unaffected and this is surfaced, never
   * silently treated as approval.
   */
  brain?: { health: string; healthReason: string | null; lastEvaluatedAtMs: number; trustedOutcomes: number } | null;
  /** S1: distributed executor ownership (LEADER / FOLLOWER / UNAVAILABLE). */
  ownership?: ExecutorLeaseStatus;
  /** Observability: per-position reasons exits are currently blocked (bounded). */
  exitBlocks?: ExitBlock[];
  /**
   * Local single-instance: sleep/blackout recovery state. When `pending`, NEW
   * autonomous exposure is paused until fresh market truth is re-established;
   * exits/protection/reconciliation are unaffected.
   */
  wakeRecovery?: { pending: boolean; detectedAtMs: number | null; gapMs: number | null };
  /** Local perf diagnostics: bounded p50/p95/max cycle-stage durations (ms). */
  timings?: import('./cycleTimings.js').CycleTimingSnapshot;
}

export interface ServerHydrationRecovery {
  recoveredAtMs: number;
  /** Age of the persisted checkpoint at recovery (null when no checkpoint). */
  persistedAgeMs: number | null;
  /** OPEN positions restored to the live book. */
  restoredPositions: number;
  /** Option contracts that expired during the outage; classified, never exited. */
  expiredContracts: number;
  /** Persisted OPEN positions skipped because a close outcome already exists. */
  alreadyClosed: number;
  /** Positions older than MAX_RESTORE_AGE_MS; not restored (stale across an outage). */
  staleCrossSession: number;
  /** True when no usable persisted checkpoint existed. */
  skipped: boolean;
}

interface RecentlyExited {
  exitPrice: number;
  reason: string;
  exitedAtMs: number;
}

/**
 * Observability only: why an OPEN position could not be evaluated for exit this
 * cycle (untrusted/missing quote) or why its triggered exit was deferred
 * (no verified executable exit evidence). Never changes exit behavior.
 */
export interface ExitBlock {
  symbol: string;
  reason: string;
}

interface PersistedExecutorState {
  version: 1;
  savedAtMs: number;
  /** ET trading date (YYYY-MM-DD) the session quota counter belongs to. */
  sessionDateET: string;
  sessionTradesCount: number;
  openPositions: ActivePosition[];
  recentlyExited: Array<[string, RecentlyExited]>;
}

// ─── Singleton state ─────────────────────────────────────────────────────────

const openPositions = new Map<string, ActivePosition>();
const inFlightSymbols = new Set<string>();
const recentlyExitedSymbols = new Map<string, RecentlyExited>();
const exitsInFlight = new Map<string, number>();

// Quote source seam. Production uses the real Alpaca REST provider; tests inject
// a deterministic provider so the full entry/exit cycle can be exercised offline.
let serverQuoteFetcher: (symbols: string[]) => Promise<ServerQuoteBundle> = fetchServerQuotes;

export function setServerQuoteFetcherForTests(fn: (symbols: string[]) => Promise<ServerQuoteBundle>): void {
  serverQuoteFetcher = fn;
}

// Candle fetch seam for tests (production uses the real 5m Alpaca bar provider).
let serverCandleFetcher: (symbols: string[]) => Promise<Record<string, CandleData[]>> = fetchServerCandles;

export function setServerCandleFetcherForTests(fn: (symbols: string[]) => Promise<Record<string, CandleData[]>>): void {
  serverCandleFetcher = fn;
}

// S3: Alpaca adapter seam for tests. Production uses the real server adapter; a
// fake adapter lets the actual executor LIVE path be exercised without real orders.
let serverAlpacaAdapterProvider: () => LiveOrderAdapter & { hasCredentials?: () => boolean; isPaper?: boolean } =
  () => getAlpacaServerAdapter() as unknown as LiveOrderAdapter & { hasCredentials?: () => boolean; isPaper?: boolean };

export function setServerAlpacaAdapterForTests(fn: (() => LiveOrderAdapter & { hasCredentials?: () => boolean; isPaper?: boolean }) | null): void {
  serverAlpacaAdapterProvider = fn || (() => getAlpacaServerAdapter() as unknown as LiveOrderAdapter & { hasCredentials?: () => boolean; isPaper?: boolean });
}

let loopHandle: ReturnType<typeof setInterval> | null = null;
let lastCycleAtMs: number | null = null;
let cycleCount = 0;
let sessionTradesCount = 0;
/** Per-underlying ENTRIES made today (ET), for the SHADOW anti-concentration nudge. */
let sessionEntriesByUnderlying = new Map<string, number>();
let sessionDateET = '';
let targetSessionTrades: number | null = null;

/**
 * Hard ceiling on server-owned SHADOW entries per ET session, independent of the
 * operator's target, so a session cannot bury the sample in >1,000 mostly-
 * unstrategized trades. Override with MARINEDRIVE_MAX_SESSION_TRADES; an operator's
 * own LOWER target always wins. Exits/reconciliation are never affected.
 */
export function resolveServerSessionTradeCeiling(env: NodeJS.ProcessEnv = process.env): number {
  const fallback = 350;
  const raw = Number(env.MARINEDRIVE_MAX_SESSION_TRADES);
  if (!Number.isFinite(raw) || raw <= 0) return fallback;
  return Math.max(1, Math.min(10_000, Math.floor(raw)));
}
const SERVER_SESSION_TRADE_CEILING = resolveServerSessionTradeCeiling();

/** The effective per-session entry quota = min(operator target, server ceiling). */
function effectiveSessionQuota(): number {
  return targetSessionTrades !== null && targetSessionTrades > 0
    ? Math.min(targetSessionTrades, SERVER_SESSION_TRADE_CEILING)
    : SERVER_SESSION_TRADE_CEILING;
}

let maxConcurrentPositions = DEFAULT_MAX_CONCURRENT;
let strategyFilter = 'ALL';
let lastSummary: ServerCycleSummary | null = null;
/** Most recent per-position exit block reasons (bounded, single-slot). */
let lastExitBlocks: ExitBlock[] = [];
/** Time throttle for exit-block logging so a long freeze does not flood the log. */
let lastExitBlockLogAtMs = 0;
const EXIT_BLOCK_LOG_INTERVAL_MS = 5 * 60_000;
/** Time throttle for expired-position reap logging (same rationale as above). */
let lastExpiredReapLogAtMs = 0;
/** Signature of the last attribution summary logged (change-gated, bounded). */
let lastAttributionLogSignature = '';
/**
 * Laptop sleep / long blackout detection. The loop runs every ~3s, so a gap far
 * larger than ordinary timer jitter means the process was suspended (or the
 * machine slept). New autonomous exposure pauses until fresh market truth is
 * re-established on a later cycle; existing-position exits, protection and
 * reconciliation are NEVER paused by this.
 */
export const WAKE_GAP_MS = 60_000;
let wakeBlackoutPending = false;
let wakeBlackout: { detectedAtMs: number; gapMs: number } | null = null;

/**
 * Pure sleep/blackout decision: a gap far above the normal cadence (3s) means the
 * process was suspended. Small timer jitter must NOT be treated as a sleep.
 */
export function isWakeBlackout(prevCycleAtMs: number | null, nowMs: number, gapMs: number = WAKE_GAP_MS): boolean {
  return prevCycleAtMs != null && nowMs - prevCycleAtMs > gapMs;
}
/** Phase 1: most recent FULL-book disposition funnel (bounded, single-slot). */
let lastDisposition: DispositionFunnel | null = null;
/** Phase 3: last hydration/recovery outcome (bounded, single-slot). */
let lastHydrationRecovery: ServerHydrationRecovery | null = null;
/** Phase 3: bounded retry counter for a skipped initial hydration. */
let hydrationRetryCount = 0;
let lastHydratedAtMs = 0;
// Guards against overlapping cycle invocations from the 3s loop and the
// terminal-authenticated `POST /api/autotrader/cycle` trigger.
let executionCycleRunning = false;
// H5: monotonically increasing discriminator so two entries in one cycle never
// collide on `POS_SHD_SRV_${nowMs}` (which would silently overwrite one of them).
let shadowEntrySeq = 0;

// ─── Persistence ─────────────────────────────────────────────────────────────

function ensureDir(): void {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  } catch {
    // best effort; the executor still runs in memory
  }
}

function buildExecutorStatePayload(): PersistedExecutorState {
  return {
    version: 1,
    savedAtMs: Date.now(),
    sessionDateET: sessionDateET || etDateKey(Date.now()),
    sessionTradesCount,
    openPositions: [...openPositions.values()].slice(0, MAX_OPEN_POSITIONS),
    recentlyExited: [...recentlyExitedSymbols.entries()].slice(-MAX_RECENTLY_EXITED)
  };
}

/**
 * Reset the per-session trade counter when the ET trading date rolls over. Without
 * this the counter persisted forever, so once the quota was hit the executor never
 * entered again until a restart (it still heartbeats, but scans/entries stop).
 * Returns true when a reset occurred.
 */
function ensureSessionDate(nowMs: number = Date.now()): boolean {
  const today = etDateKey(nowMs);
  if (sessionDateET === today) return false;
  const hadTrades = sessionTradesCount > 0;
  sessionDateET = today;
  if (hadTrades) {
    sessionTradesCount = 0;
    sessionEntriesByUnderlying = new Map();
    persistExecutorState();
  }
  return hadTrades;
}

function persistExecutorState(): void {
  const payload = buildExecutorStatePayload();
  ensureDir();
  try {
    const tmp = `${STATE_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload), 'utf-8');
    fs.renameSync(tmp, STATE_FILE);
  } catch {
    // Never let persistence break execution.
  }
  // Durable copy (Firestore when configured). Fire-and-forget: execution never
  // waits on persistence, and a failure is recorded by the durable store.
  // `onlyIfNewerField` stops a stale follower snapshot from clobbering the lease
  // leader's book on a multi-instance deployment.
  void saveDurableJson(EXECUTOR_STATE_REF, payload, { onlyIfNewerField: 'savedAtMs' }).catch(() => {});
}

/**
 * Phase 3: true when a persisted position is an option contract whose expiry has
 * already passed. Such a contract can never be exited with verified broker
 * evidence, so recovery must classify it instead of resurrecting it as OPEN (which
 * would leave it stuck) or deleting it silently.
 */
/**
 * A SHADOW position older than this (single overnight + margin) is NOT restored on
 * hydration. The intended hold is intraday (~minutes); multi-day persistence only
 * happens when the app was down and the exit cycle could not flatten it (which is
 * exactly what leaves a stale backlog of days-old positions). Restoring is bounded
 * so a long outage cannot accumulate an unbounded stale book. SHADOW only; no exit
 * price is fabricated.
 */
const MAX_RESTORE_AGE_MS = 24 * 60 * 60_000;

function isExpiredOptionPosition(pos: Partial<ActivePosition>, nowMs: number): boolean {
  const symbol = String(pos.tradingsymbol || pos.symbol || '');
  const parsed = parseOCCSymbol(symbol);
  if (!parsed.isValid) return false;
  const expiryMs = parsed.expirationDate.getTime();
  return Number.isFinite(expiryMs) && expiryMs < nowMs;
}

/**
 * Restore open Shadow positions + unexpired cooldowns after a server restart so
 * exits keep being monitored.
 *
 * Phase 3 recovery semantics (replaces the former blanket 24h discard):
 *   - A genuinely open position is NEVER dropped merely because the checkpoint is
 *     old — US intraday strategies can hold across a session boundary / weekend /
 *     an outage, and the exit cycle owns flattening on the next fresh quote.
 *   - A position whose close outcome is already recorded is NOT resurrected.
 *   - An option contract that expired during the outage is classified (counted,
 *     surfaced) and left out of the open book; no exit price is invented.
 *   - Cooldowns are only restored while still inside the cooldown window.
 * Never throws and never resumes any live/broker execution.
 */
function applyHydratedExecutorState(parsed: Partial<PersistedExecutorState>, nowMs: number): { positions: number; skipped: boolean } {
  if (!parsed || typeof parsed.savedAtMs !== 'number') {
    lastHydrationRecovery = { recoveredAtMs: nowMs, persistedAgeMs: null, restoredPositions: 0, expiredContracts: 0, alreadyClosed: 0, staleCrossSession: 0, skipped: true };
    return { positions: 0, skipped: true };
  }
  const persistedAgeMs = Math.max(0, nowMs - parsed.savedAtMs);
  let restored = 0;
  let expiredContracts = 0;
  let alreadyClosed = 0;
  let staleCrossSession = 0;
  const expiredSymbols: string[] = [];
  const staleSymbols: string[] = [];
  if (Array.isArray(parsed.openPositions)) {
    for (const p of parsed.openPositions) {
      if (!p || p.status !== 'OPEN' || !p.id) continue;
      if (openPositions.size >= MAX_OPEN_POSITIONS) break;
      const id = String(p.id);
      if (openPositions.has(id)) continue;
      // Never resurrect a position whose close is already recorded.
      if (hasOutcomeById(`srv-${id}`)) {
        alreadyClosed += 1;
        continue;
      }
      // A contract that expired during the outage cannot be exited with evidence.
      if (isExpiredOptionPosition(p, nowMs)) {
        expiredContracts += 1;
        if (expiredSymbols.length < 10) expiredSymbols.push(String(p.symbol || id));
        continue;
      }
      // Stale across a long outage: do not resurrect an unbounded multi-day backlog.
      const openedAt = Number(p.openedAtMs) || 0;
      if (openedAt > 0 && nowMs - openedAt > MAX_RESTORE_AGE_MS) {
        staleCrossSession += 1;
        if (staleSymbols.length < 10) staleSymbols.push(String(p.symbol || id));
        continue;
      }
      openPositions.set(id, p as ActivePosition);
      restored += 1;
    }
  }
  if (Array.isArray(parsed.recentlyExited)) {
    for (const [symbol, info] of parsed.recentlyExited) {
      if (!symbol || !info || typeof info.exitedAtMs !== 'number') continue;
      // Only a cooldown that is still within its window is meaningful after restart.
      if (nowMs - info.exitedAtMs < SYMBOL_COOLDOWN_MS) recentlyExitedSymbols.set(symbol, info);
    }
  }
  const today = etDateKey(nowMs);
  sessionDateET = today;
  if (parsed.sessionDateET === today && Number.isFinite(parsed.sessionTradesCount as number)) {
    sessionTradesCount = Math.max(0, Math.floor(parsed.sessionTradesCount as number));
  } else {
    // New ET trading day (or a legacy payload without a date): quota resets.
    sessionTradesCount = 0;
  }
  if (expiredContracts > 0) {
    console.warn(`[Server Executor] Recovery classified ${expiredContracts} expired option position(s) (no exit evidence invented): ${expiredSymbols.join(', ')}`);
  }
  if (staleCrossSession > 0) {
    console.warn(`[Server Executor] Recovery skipped ${staleCrossSession} stale position(s) older than ${Math.round(MAX_RESTORE_AGE_MS / 3_600_000)}h (no exit evidence invented): ${staleSymbols.join(', ')}`);
  }
  lastHydratedAtMs = nowMs;
  lastHydrationRecovery = {
    recoveredAtMs: nowMs,
    persistedAgeMs,
    restoredPositions: restored,
    expiredContracts,
    alreadyClosed,
    staleCrossSession,
    skipped: false
  };
  return { positions: restored, skipped: false };
}

export function hydrateServerExecutorState(nowMs: number = Date.now()): { positions: number; skipped: boolean } {
  try {
    if (!fs.existsSync(STATE_FILE)) {
      lastHydratedAtMs = nowMs;
      lastHydrationRecovery = { recoveredAtMs: nowMs, persistedAgeMs: null, restoredPositions: 0, expiredContracts: 0, alreadyClosed: 0, staleCrossSession: 0, skipped: true };
      return { positions: 0, skipped: true };
    }
    const parsed = JSON.parse(fs.readFileSync(STATE_FILE, 'utf-8')) as Partial<PersistedExecutorState>;
    return applyHydratedExecutorState(parsed, nowMs);
  } catch {
    // Hydration failure must never prevent the server from starting.
    lastHydratedAtMs = nowMs;
    lastHydrationRecovery = { recoveredAtMs: nowMs, persistedAgeMs: null, restoredPositions: 0, expiredContracts: 0, alreadyClosed: 0, staleCrossSession: 0, skipped: true };
    return { positions: 0, skipped: true };
  }
}

/**
 * Durable hydration: prefer the Firestore copy (survives instance replacement),
 * fall back to the local file. Never throws.
 */
export async function hydrateServerExecutorStateDurable(nowMs: number = Date.now()): Promise<{ positions: number; skipped: boolean }> {
  try {
    const durable = await loadDurableJson<PersistedExecutorState>(EXECUTOR_STATE_REF);
    if (durable && typeof durable === 'object') {
      return applyHydratedExecutorState(durable, nowMs);
    }
  } catch {
    /* fall through to the local file */
  }
  return hydrateServerExecutorState(nowMs);
}

// ─── Small helpers ───────────────────────────────────────────────────────────

function normalizeRegime(regime?: string): DbEmpiricalOutcome['marketRegime'] {
  switch (regime) {
    case 'BULLISH_TREND':
    case 'BULL_TREND_STRONG':
    case 'BULL_TREND_PULLBACK':
      return 'BULLISH_TREND';
    case 'BEARISH_TREND':
    case 'BEAR_TREND_STRONG':
    case 'BEAR_TREND_PULLBACK':
      return 'BEARISH_TREND';
    case 'HIGH_VOLATILITY':
    case 'HIGH_VOLATILITY_EXPANSION':
      return 'HIGH_VOLATILITY';
    case 'CHOPPY_SIDEWAYS':
    case 'RANGE_BOUND_LOW_VOL':
    case 'RANGE_BOUND_HIGH_VOL':
    case 'BREAKOUT_PENDING':
      return 'CHOPPY_SIDEWAYS';
    default:
      return 'UNKNOWN';
  }
}

function etTimeBucket(nowMs: number): DbEmpiricalOutcome['timeBucket'] {
  const minutes = etMinutesOfDay(nowMs);
  if (minutes < 10 * 60 + 15) return 'OPENING_ORB';
  if (minutes < 13 * 60 + 30) return 'MIDDAY_CONSOLIDATION';
  return 'AFTERNOON_TREND';
}

function isOptionSignal(signal: LiveTradeSignal): boolean {
  return signal.optionStyle === 'CALL' || signal.optionStyle === 'PUT';
}

function reserveExit(id: string): void {
  exitsInFlight.set(id, Date.now() + EXIT_RESERVATION_TTL_MS);
}

function releaseExit(id: string): void {
  exitsInFlight.delete(id);
}

function isExitReserved(id: string): boolean {
  const deadline = exitsInFlight.get(id);
  return deadline !== undefined && deadline > Date.now();
}

function cleanExpiredExits(): void {
  const now = Date.now();
  for (const [id, deadline] of exitsInFlight) {
    if (deadline <= now) exitsInFlight.delete(id);
  }
}

/**
 * MD-EXPIRE-REAP-01: runtime counterpart to hydration's expired-contract
 * classification. An option contract that passes its expiry while the server is
 * running can never produce verified exit evidence; left on the book it blocks
 * every exit cycle with QUOTE_UNAVAILABLE_OR_UNTRUSTED and permanently consumes a
 * MAX_OPEN_POSITIONS slot. Reap it exactly as recovery does — removed from the
 * open book, no exit price fabricated. LIVE is never touched (broker
 * reconciliation owns a live contract). Returns the number of positions removed.
 */
export function reapExpiredOpenPositions(nowMs: number = Date.now()): number {
  let removed = 0;
  const symbols: string[] = [];
  for (const [id, pos] of openPositions) {
    if (pos.status !== 'OPEN' || pos.mode === 'LIVE') continue;
    if (!isExpiredOptionPosition(pos, nowMs)) continue;
    openPositions.delete(id);
    removed += 1;
    if (symbols.length < 10) symbols.push(String(pos.symbol || id));
  }
  if (removed === 0) return 0;
  persistExecutorState();
  const now = Date.now();
  if (now - lastExpiredReapLogAtMs >= EXIT_BLOCK_LOG_INTERVAL_MS) {
    lastExpiredReapLogAtMs = now;
    console.warn(`[Server Executor] Reaped ${removed} expired option position(s) from the open book (no exit evidence invented): ${symbols.join(', ')}`);
  }
  return removed;
}

function recordRecentlyExited(symbol: string, exitPrice: number, reason: string): void {
  recentlyExitedSymbols.set(symbol, { exitPrice, reason, exitedAtMs: Date.now() });
  if (recentlyExitedSymbols.size > MAX_RECENTLY_EXITED) {
    const oldest = recentlyExitedSymbols.keys().next().value;
    if (oldest) recentlyExitedSymbols.delete(oldest);
  }
}

function isRecentlyExited(symbol: string): boolean {
  const info = recentlyExitedSymbols.get(symbol);
  if (!info) return false;
  return Date.now() - info.exitedAtMs < SYMBOL_COOLDOWN_MS;
}

function openList(): ActivePosition[] {
  return [...openPositions.values()].filter((p) => p.status === 'OPEN');
}

// ─── Public state ────────────────────────────────────────────────────────────

export function getServerExecutorStatus(): ServerExecutorStatus {
  const status = getAutoTraderStatus();
  return {
    running: openList().length > 0 || lastCycleAtMs !== null,
    mode: status.effectiveMode,
    effectiveMode: status.effectiveMode,
    active: status.desiredRunning,
    lastCycleAtMs,
    cycleCount,
    maxConcurrentPositions,
    sessionTradesCount,
    targetSessionTrades,
    openPositionCount: openList().length,
    openPositions: openList(),
    lastSummary,
    strategyAttribution: (() => {
      const summary = getStrategyAttributionSummary();
      if (!summary) return null;
      return { ...summary, gap: classifyAttributionGap(summary) };
    })(),
    cohortEdgeGates: getCachedCohortEdgeGates(),
    exitPathCount: getExitPathRecords().length,
    lastDisposition,
    lastHydration: lastHydrationRecovery,
    brain: getCachedBrainHealth(),
    ownership: getExecutorLease().getStatus(),
    exitBlocks: lastExitBlocks,
    wakeRecovery: wakeBlackoutPending
      ? { pending: true, detectedAtMs: wakeBlackout?.detectedAtMs ?? null, gapMs: wakeBlackout?.gapMs ?? null }
      : { pending: false, detectedAtMs: null, gapMs: null },
    timings: getCycleTimingSnapshot()
  };
}

// ─── Entry ───────────────────────────────────────────────────────────────────

function selectEligibleCandidates(
  signals: LiveTradeSignal[],
  quotes: Record<string, any>,
  nowMs: number,
  mode: 'SHADOW' | 'LIVE' = 'SHADOW'
): { eligible: LiveTradeSignal[]; rejections: DispositionEntry[] } {
  const currentOpen = openList();
  const eligible: LiveTradeSignal[] = [];
  const rejections: DispositionEntry[] = [];
  const reject = (sig: LiveTradeSignal, disposition: AutoTraderDisposition, reason: string) => {
    rejections.push({ symbol: sig.symbol, disposition, reason, stage: 'gate', strategyVersion: sig.strategyVersion, direction: sig.direction });
  };
  for (const sig of signals) {
    if (currentOpen.some((p) => p.symbol.toUpperCase() === sig.symbol.toUpperCase())) {
      reject(sig, 'DUPLICATE_EXISTING_POSITION', 'Symbol already has an open position in the FULL book.');
      continue;
    }
    if (inFlightSymbols.has(sig.symbol.toUpperCase())) {
      reject(sig, 'REJECTED_EXECUTION', 'Entry already in flight for this symbol.');
      continue;
    }
    if (isRecentlyExited(sig.symbol)) {
      reject(sig, 'REJECTED_COOLDOWN', 'Symbol recently exited (re-entry cooldown).');
      continue;
    }

    const expMs = sig.expiresAtMs || ((sig.generatedAtMs || (nowMs - 180000)) + (sig.validDurationMins || 15) * 60000);
    if (!isAutoTraderSignalLifecycleEligible(mode, sig.status, expMs, nowMs)) {
      const disposition: AutoTraderDisposition = nowMs >= expMs ? 'REJECTED_EXPIRED' : 'REJECTED_LIFECYCLE';
      reject(sig, disposition, nowMs >= expMs ? 'Signal expired.' : `Signal lifecycle ineligible (status ${sig.status || 'UNKNOWN'}).`);
      continue;
    }

    const candidateQuote = lookupLiveQuote(sig.symbol, sig.zerodhaPayload?.tradingsymbol, quotes);
    const lotSize = Number(candidateQuote?.lotSize) || 0;
    const requestedQuantity = Number(sig.zerodhaPayload?.quantity) || lotSize || 1;
    const quantity = Number.isInteger(lotSize) && lotSize > 0
      ? (normalizeQuantityToLot(requestedQuantity, lotSize) || lotSize)
      : requestedQuantity;
    const isOption = isOptionSignal(sig);

    const executionEligibility = evaluateExecutionQuoteEligibility({
      quote: candidateQuote as any,
      direction: sig.direction,
      quantity,
      requireOpenInterest: isOption,
      nowMs,
      tradingMode: mode
    });
    if (!executionEligibility.approved) {
      const reason = executionEligibility.reason || 'Quote/depth not executable.';
      reject(sig, classifyAutoTraderDisposition(reason), reason);
      continue;
    }

    const etMinutes = etMinutesOfDay(nowMs);
    const candidatePolicy = evaluateAutoTraderCandidatePolicy({
      mode,
      executionQuoteApproved: executionEligibility.approved,
      signalExecutionApproved: sig.executionVerdict === 'EXECUTE_ORDER',
      strategyMatched: strategyFilter === 'ALL' || (resolveStrategyVersion(sig.strategyVersion)) === strategyFilter,
      strategyQualified: sig.isStrategyQualified,
      isMustTakeTrade: sig.isMustTakeTrade,
      isBadTradeWarning: sig.isBadTradeWarning,
      economicallyUnattractive: sig.economicallyUnattractive,
      isCounterTrend: sig.isCounterTrend,
      netExpectedValueUSD: sig.netExpectedValueUSD ?? sig.likelihoodCalculation?.expectedValueUSD ?? 0,
      delta: sig.greeks?.delta,
      goldenGateScore: sig.goldenGateScore,
      winProbabilityPct: sig.winProbabilityPct,
      strategyVersion: sig.strategyVersion,
      etMinutes,
      isOption,
      spreadPct: sig.spreadPct
    });
    if (!candidatePolicy.qualified) {
      const reason = candidatePolicy.reason || 'Candidate policy rejected the trade.';
      reject(sig, classifyPolicyDisposition(candidatePolicy.rejectionCategory, reason), reason);
      continue;
    }

    eligible.push(sig);
  }
  return { eligible, rejections };
}

/** Maps a candidate-policy rejection category to the normalized disposition. */
function classifyPolicyDisposition(
  category: 'P1_DATA_GATE' | 'P2_OPINION_GATE' | 'STRATEGY_FILTER' | 'SESSION_TIMING' | 'SPREAD_FRICTION' | undefined,
  reason: string
): AutoTraderDisposition {
  switch (category) {
    case 'P1_DATA_GATE': return classifyAutoTraderDisposition(reason);
    case 'STRATEGY_FILTER': return 'REJECTED_POLICY';
    case 'SPREAD_FRICTION': return 'REJECTED_LIQUIDITY';
    case 'SESSION_TIMING':
      return /outside us regular|market.*closed|holiday|not open/i.test(reason) ? 'MARKET_SESSION_CLOSED' : 'REJECTED_POLICY';
    case 'P2_OPINION_GATE': return 'REJECTED_POLICY';
    default: return classifyAutoTraderDisposition(reason);
  }
}

/**
 * MD-XSECT-RESEARCH-01: build a point-in-time cross-sectional observation from
 * a candidate at the decision instant. Only genuinely available fields are set;
 * a missing benchmark/beta stays absent so it is marked UNKNOWN, never guessed.
 */
function signalToCrossSectionalObservation(signal: LiveTradeSignal, nowMs: number): CrossSectionalObservation {
  const entryPrice = Number(signal.entryPrice) || 0;
  const atr = Number(signal.atr);
  const atrPct = entryPrice > 0 && Number.isFinite(atr) && atr > 0 ? +((atr / entryPrice) * 100).toFixed(4) : undefined;
  const rvol = Number(signal.priceAction?.rvol);
  const spreadPct = Number(signal.spreadPct);
  const score = Number(signal.goldenGateScore);
  const rel = Number(signal.relativeStrengthRatio);
  return {
    candidateId: signal.id || `${signal.symbol}-${nowMs}`,
    symbol: signal.symbol,
    side: signal.direction === 'SELL' ? 'SHORT' : 'LONG',
    capturedAtMs: nowMs,
    strategyVersion: signal.strategyVersion,
    category: signal.category,
    marketRegime: signal.marketRegime,
    sessionBucket: getUsSessionBucket(nowMs),
    score: Number.isFinite(score) ? score : undefined,
    rvol: Number.isFinite(rvol) ? rvol : undefined,
    spreadPct: Number.isFinite(spreadPct) ? spreadPct : undefined,
    benchmarkRelativeReturnPct: Number.isFinite(rel) ? rel : undefined,
    atrPct
  };
}

function executeServerShadowEntry(
  signal: LiveTradeSignal,
  quotes: Record<string, any>,
  nowMs: number,
  crossSectionalContext?: CrossSectionalPersistedContext
): { position: ActivePosition | null; disposition: AutoTraderDisposition; reason: string } {
  const q = lookupLiveQuote(signal.symbol, signal.zerodhaPayload?.tradingsymbol, quotes);
  if (!q) return { position: null, disposition: 'REJECTED_QUOTE', reason: 'No live quote available for entry.' };
  // MD-ALPHABETA-01: capture the underlying spot at entry so trade P&L can later
  // be split into market beta vs residual alpha. Observational only.
  const underlyingSym = signal.underlyingSymbol || signal.symbol;
  const underlyingEntryPrice = Number(lookupLiveQuote(underlyingSym, underlyingSym, quotes)?.lastPrice) || 0;

  const prep = prepareShadowPositionEntry(signal, q, nowMs);
  if (!prep.approved) {
    return { position: null, disposition: 'REJECTED_EXECUTION', reason: prep.blockReason || 'Shadow entry preparation not approved.' };
  }

  const riskResult = evaluatePortfolioRiskGovernor({
    mode: 'SHADOW',
    activePositions: openList(),
    candidate: {
      symbol: signal.symbol,
      underlying: signal.underlyingSymbol,
      direction: signal.direction,
      optionStyle: signal.optionStyle,
      entryPrice: prep.fillPrice,
      stopLossPrice: prep.slPrice,
      quantity: prep.quantity,
      lotSize: prep.resolvedLotSize,
      strategyVersion: signal.strategyVersion,
      eventState: signal.eventState,
      spreadPct: signal.spreadPct,
      liquidityVerified: prep.executableDepth >= prep.quantity
    }
  });
  if (!riskResult.approved) {
    return { position: null, disposition: 'REJECTED_RISK', reason: riskResult.decision || 'Portfolio Risk Governor rejected entry.' };
  }

  const executionQuantity = riskResult.adjustedQuantity || prep.quantity;
  shadowEntrySeq += 1;
  const entryNonce = `${nowMs}_${shadowEntrySeq}`;
  const shadowOrderId = `SHD_${entryNonce}`;
  const timestamp = new Date(nowMs).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
  const isOptionSell = signal.direction === 'SELL' && isOptionSignal(signal);

  const position: ActivePosition = {
    id: `POS_SHD_SRV_${entryNonce}`,
    orderId: shadowOrderId,
    symbol: signal.symbol,
    tradingsymbol: signal.zerodhaPayload?.tradingsymbol || signal.symbol,
    exchange: mapAlpacaExchange(signal.zerodhaPayload?.tradingsymbol || signal.symbol, q.exchange || signal.zerodhaPayload?.exchange),
    direction: signal.direction,
    quantity: executionQuantity,
    lotSizeAtEntry: prep.resolvedLotSize,
    entryPrice: prep.fillPrice,
    currentPrice: prep.currentLtp,
    highestPriceReached: prep.fillPrice,
    lowestPriceReached: prep.fillPrice,
    stopLossPrice: prep.slPrice,
    initialStopLossPrice: prep.slPrice,
    isBreakevenLocked: false,
    targetPrice: prep.tgPrice,
    trailingStopLossPrice: prep.slPrice,
    trailingDistancePct: 5.0,
    status: 'OPEN',
    mode: 'SHADOW',
    isPaper: true,
    origin: 'AUTO',
    strategyVersion: signal.strategyVersion || 'SHADOW_EXPLORATION_V1',
    executionStrategyTag: signal.executionStrategyTag || 'SINGLE_DIRECTIONAL',
    legRoleTag: signal.legRoleTag,
    comboGroupId: signal.comboGroupId,
    isDualLeg: signal.executionStrategyTag === 'DUAL_STRANGLE_COMBO',
    isOptionSell,
    underlyingSymbol: signal.underlyingSymbol,
    underlyingEntryPrice,
    winProbabilityPct: Number.isFinite(signal.winProbabilityPct as number) ? (signal.winProbabilityPct as number) : 0,
    unrealizedPnL: 0,
    unrealizedPnLPct: 0,
    pnlInR: 0,
    mfe: 0,
    mae: 0,
    mfePct: 0,
    maePct: 0,
    mfeR: 0,
    maeR: 0,
    distanceToSL: +(Math.abs(prep.currentLtp - prep.slPrice)).toFixed(2),
    distanceToTarget: +(Math.abs(prep.tgPrice - prep.currentLtp)).toFixed(2),
    timestamp,
    openedAtMs: nowMs,
    holdingTimeMins: 0,
    maxAllowedMins: getStrategyMaxHoldingMins(signal.strategyVersion),
    durationFormatted: '00:00',
    isLtpAvailable: true,
    isStale: false,
    instrumentToken: prep.instrumentToken,
    expiryDate: q.expiry,
    bidPriceAtEntry: prep.bestBid,
    askPriceAtEntry: prep.bestAsk,
    executableDepthAtEntry: prep.executableDepth,
    entryDepth: (signal.direction === 'BUY' ? q?.depth?.sell : q?.depth?.buy)?.slice(0, 5)
      .map((l: { price?: number; quantity?: number }) => ({ price: Number(l.price), quantity: Number(l.quantity) })),
    entryQuoteTimestampMs: prep.entryQuoteTimestampMs,
    quoteSource: prep.quoteSource,
    signalId: signal.id,
    decisionId: `DEC_SRV_${entryNonce}_${signal.symbol}`,
    entryTimeContext: {
      predictionVersion: 'entry-model-2026-08-31',
      marketRegime: signal.marketRegime,
      rvol: signal.priceAction?.rvol,
      atr: signal.atr,
      spreadPct: signal.spreadPct,
      goldenGateScore: signal.goldenGateScore,
      confidenceLevel: signal.confidenceLevel,
      keyMarketLevels: signal.keyMarketLevels,
      ...(crossSectionalContext ? { crossSectional: crossSectionalContext } : {}),
      portfolioRiskGovernor: {
        decision: riskResult.decision,
        portfolioHeatPctAfter: riskResult.portfolioHeatPctAfter,
        candidateRiskUSD: riskResult.candidateRiskUSD,
        reasonCodes: riskResult.reasonCodes,
        learningOverrideAllowed: false
      }
    }
  };

  openPositions.set(position.id, position);
  // Signal-performance telemetry (observability, bounded, deferred write).
  try { recordSignalTelemetry(buildTelemetryRecord(signal, position, nowMs)); } catch { /* observability */ }
  return { position, disposition: 'OPENED', reason: 'Position opened.' };
}

/**
 * S3: server-owned LIVE entry. The server is the SOLE autonomous LIVE submitter.
 * It submits through the deterministic/uncertainty-safe LIVE core and does NOT
 * fabricate a canonical position or evidence — the broker's acceptance is proven
 * by reconciliation into the canonical LIVE book (S2). A caller must have already
 * verified ownership, mode, arm, session, risk and account gates.
 */
export async function revalidateNewExposureAuthority(
  scope: 'AUTO_SHADOW' | 'AUTO_LIVE'
): Promise<NewExposureAuthority> {
  const nowMs = Date.now();
  // S1 leadership first: ownership loss is the strongest possible reason to deny.
  const ownership = await getExecutorLease().ensureLeadership(nowMs, { force: true });
  // Then the shared control record (STOP / arm / halt), read fresh.
  const authority = await assertNewExposureAuthority({
    controller: getLiveControl(),
    scope,
    isLeader: ownership.leader,
    nowMs
  });
  if (authority.allowed && scope !== 'AUTO_SHADOW') {
    // A LOCAL risk breach that has not yet been published must still stop this
    // submission, and the breach is published so every other instance stops too.
    const local = evaluateAutomaticEntryAdmission({ scope, nowMs });
    if (!local.allowed) {
      const haltCodes = new Set(['KILL_SWITCH_ACTIVE', 'DAILY_LOSS_LIMIT', 'CONSECUTIVE_LOSS_LIMIT']);
      if (haltCodes.has(local.code)) {
        void getLiveControl().setRiskHalt(true, { reason: local.reason }).catch(() => undefined);
        return { allowed: false, code: 'RISK_HALT', reason: local.reason, revision: authority.revision, epoch: authority.epoch };
      }
      // STOP / mode mismatch are operator intent, not a risk halt: report them
      // as themselves so a halt is never mis-diagnosed from a plain STOP.
      if (local.code === 'AUTOTRADER_STOPPED') {
        return { allowed: false, code: 'STOPPED', reason: local.reason, revision: authority.revision, epoch: authority.epoch };
      }
      if (local.code === 'MODE_MISMATCH') {
        return { allowed: false, code: 'MODE_MISMATCH', reason: local.reason, revision: authority.revision, epoch: authority.epoch };
      }
      return { allowed: false, code: 'RISK_HALT', reason: local.reason, revision: authority.revision, epoch: authority.epoch };
    }
  }
  return authority;
}

export async function executeServerLiveEntry(
  signal: LiveTradeSignal,
  quotes: Record<string, any>,
  nowMs: number
): Promise<{ position: ActivePosition | null; disposition: AutoTraderDisposition; reason: string }> {
  const adapter = serverAlpacaAdapterProvider();
  const hasCreds = typeof adapter.hasCredentials === 'function' ? adapter.hasCredentials() : true;
  const isPaper = adapter.isPaper === true;
  if (!hasCreds || isPaper) {
    return { position: null, disposition: 'REJECTED_EXECUTION', reason: 'LIVE broker unavailable (no credentials or PAPER host); no order submitted.' };
  }
  const q = lookupLiveQuote(signal.symbol, signal.zerodhaPayload?.tradingsymbol, quotes);
  if (!q || q.source !== 'ALPACA_LIVE') {
    return { position: null, disposition: 'REJECTED_QUOTE', reason: 'No trusted ALPACA_LIVE quote for LIVE entry.' };
  }
  // Broker is truth for existing exposure. Never open a SECOND economic entry on a
  // symbol the broker already holds (a different strategy/sizing produces a
  // different intent key, so the intent claim alone cannot see it).
  try {
    const brokerPositions = (await adapter.getPositions()) as any[];
    const existingExposure = (brokerPositions || []).find(
      (p) => String(p?.symbol ?? '').toUpperCase() === signal.symbol.toUpperCase() && Math.abs(Number(p?.qty ?? 0)) > 0
    );
    if (existingExposure) {
      return {
        position: null,
        disposition: 'DUPLICATE_EXISTING_POSITION',
        reason: `Broker already holds ${existingExposure.qty} ${signal.symbol}; no second economic entry.`
      };
    }
  } catch (posErr: unknown) {
    // Broker truth unavailable → fail closed for NEW exposure only.
    return { position: null, disposition: 'REJECTED_EXECUTION', reason: `Broker position check unavailable: ${posErr instanceof Error ? posErr.message : String(posErr)}` };
  }
  // ── FINAL AUTHORITY GATE (distributed control state) ──────────────────────
  // Everything above is local observation and can go stale between the cycle
  // scan and this submission. This is the last gate before real capital moves,
  // so it performs a FRESH read of the shared control record (STOP, arm expiry,
  // arm revocation, process-epoch change, risk halt, S1 ownership) and fails
  // CLOSED. Management paths (protect / reduce-only exit / flatten / reconcile)
  // never call this, so existing exposure is never stranded by a denial.
  const entryAuthority = await revalidateNewExposureAuthority('AUTO_LIVE');
  if (!entryAuthority.allowed) {
    return {
      position: null,
      disposition: 'REJECTED_EXECUTION',
      reason: `NEW_EXPOSURE_BLOCKED [${entryAuthority.code}]: ${entryAuthority.reason}`
    };
  }
  const prep = prepareShadowPositionEntry(signal, q, nowMs);
  if (!prep.approved) {
    return { position: null, disposition: 'REJECTED_EXECUTION', reason: prep.blockReason || 'LIVE entry preparation not approved.' };
  }
  const side: 'buy' | 'sell' = signal.direction === 'BUY' ? 'buy' : 'sell';
  // US OPTION SIZING: `prep.quantity` is canonical SHARES (100/contract). Alpaca
  // option `qty` is in CONTRACTS, so submit the broker-native quantity or the
  // order is 100x oversized. Mirrors the browser path (alpacaEntryExecution.ts).
  const resolvedLot = Number(prep.resolvedLotSize) || Number(q?.lotSize) || 1;
  const isOptionEntry = resolvedLot === US_OPTION_LOT_SIZE
    || signal.optionStyle === 'CALL' || signal.optionStyle === 'PUT'
    || Boolean(isOptionSymbol(signal.symbol));
  const effectiveLot = isOptionEntry ? (resolvedLot > 1 ? resolvedLot : US_OPTION_LOT_SIZE) : 1;
  const brokerQuantity = isOptionEntry
    ? Math.max(1, Math.round(prep.quantity / effectiveLot))
    : prep.quantity;
  const strategyVersion = signal.strategyVersion || 'SHADOW_EXPLORATION_V1';
  const sessionKey = etDateKey(nowMs);
  const intent = {
    action: 'ENTRY' as const,
    symbol: signal.symbol,
    side,
    quantity: brokerQuantity,
    strategyVersion,
    sessionKey
  };
  // S3 ECONOMIC IDEMPOTENCY. The deterministic client_order_id stops two orders
  // with the SAME basis from both filling; this durable server-side claim stops
  // two DIFFERENT orders (sizing drift, restart re-size, second instance) for the
  // SAME economic intent. Taken BEFORE the provider call.
  const intentKey = buildLiveEntryIntentKey({
    symbol: signal.symbol,
    direction: signal.direction,
    strategyVersion,
    sessionKey
  });
  const claim = await claimLiveEntryIntent({
    key: intentKey,
    clientOrderId: deriveEconomicIntentId(intent),
    symbol: signal.symbol,
    direction: signal.direction,
    quantity: brokerQuantity,
    strategyVersion,
    sessionKey,
    stopLossPrice: Number(signal.stopLossPrice) || null,
    targetPrice: Number(signal.targetPrice) || null,
    nowMs
  });
  if (claim.claimed === false) {
    return { position: null, disposition: 'DUPLICATE_EXISTING_POSITION', reason: claim.reason };
  }
  try {
    const finalAuthority = await revalidateNewExposureAuthority('AUTO_LIVE');
    if (!finalAuthority.allowed) {
      await updateLiveEntryIntent(intentKey, {
        status: 'REJECTED',
        providerOrderId: null,
        note: `FINAL_GATE [${finalAuthority.code}]: ${finalAuthority.reason}`
      }).catch(() => undefined);
      await releaseLiveEntryIntent(intentKey).catch(() => undefined);
      return {
        position: null,
        disposition: 'REJECTED_EXECUTION',
        reason: `NEW_EXPOSURE_BLOCKED_AT_SUBMISSION [${finalAuthority.code}]: ${finalAuthority.reason}`
      };
    }
    const res = await submitEconomicOrder(adapter, intent, {
      symbol: signal.symbol,
      qty: brokerQuantity,
      side,
      type: 'market',
      time_in_force: 'day'
    });
    if (res.status === 'ACCEPTED' || res.status === 'ALREADY_SUBMITTED') {
      // Broker truth is established by reconciliation; never invent a position or
      // learning evidence here (no fill is assumed). What we DO record is the
      // server-owned MANAGEMENT metadata, so S4 can protect/manage this exposure
      // with no browser attached.
      await upsertLivePositionMeta({
        symbol: signal.symbol.toUpperCase(),
        direction: signal.direction,
        quantity: brokerQuantity,
        stopLossPrice: Number(signal.stopLossPrice) || null,
        targetPrice: Number(signal.targetPrice) || null,
        orderId: res.orderId || res.clientOrderId,
        openedAtMs: nowMs,
        origin: 'SERVER'
      }).catch(() => undefined);
      await updateLiveEntryIntent(intentKey, {
        status: res.status,
        providerOrderId: res.orderId || null,
        note: 'Accepted by provider; awaiting broker reconciliation into the canonical LIVE book.'
      }).catch(() => undefined);
      // Broker truth is established by reconciliation; never invent a position or
      // learning evidence here (no fill is assumed).
      return {
        position: null,
        disposition: 'OPENED',
        reason: `LIVE ${res.status} (${res.orderId || res.clientOrderId}); awaiting broker reconciliation.`
      };
    }
    if (res.status === 'SUBMISSION_UNCERTAIN') {
      // The broker MAY hold this order. Keep the claim: releasing it would allow a
      // second real order for one economic intent.
      await updateLiveEntryIntent(intentKey, {
        status: 'UNCERTAIN',
        providerOrderId: null,
        note: res.reason || 'Response lost; not retried.'
      }).catch(() => undefined);
      return { position: null, disposition: 'REJECTED_EXECUTION', reason: `SUBMISSION_UNCERTAIN ${res.clientOrderId}: ${res.reason || 'response lost; will not blind-retry'}` };
    }
    // Definitive broker rejection: no order exists, so the claim may be released
    // and the setup reconsidered later in the same session.
    await updateLiveEntryIntent(intentKey, { status: 'REJECTED', providerOrderId: null, note: res.reason || 'Rejected.' }).catch(() => undefined);
    await releaseLiveEntryIntent(intentKey).catch(() => undefined);
    return { position: null, disposition: 'REJECTED_EXECUTION', reason: res.reason || 'LIVE order rejected.' };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    // A thrown error is NOT proof the broker rejected: keep the claim.
    await updateLiveEntryIntent(intentKey, { status: 'UNCERTAIN', providerOrderId: null, note: message }).catch(() => undefined);
    return { position: null, disposition: 'REJECTED_EXECUTION', reason: message };
  }
}

// ─── Exit ────────────────────────────────────────────────────────────────────

function recordClosedOutcome(position: ActivePosition, exitPrice: number, exitReason: string, nowMs: number): boolean {
  const quantity = Number(position.quantity) || 0;
  const entryPrice = Number(position.entryPrice) || 0;
  if (quantity <= 0 || entryPrice <= 0 || exitPrice <= 0) return false;

  const priceDiff = position.direction === 'BUY' ? exitPrice - entryPrice : entryPrice - exitPrice;
  const grossPnl = +(priceDiff * quantity).toFixed(2);
  const isOption = isOptionSymbol(String(position.instrumentToken || position.symbol));
  const costSegment: 'OPTION' | 'EQUITY_INTRADAY' = isOption ? 'OPTION' : 'EQUITY_INTRADAY';
  const costs = +calculateTransactionCosts(entryPrice, exitPrice, quantity, costSegment, 'OPRA').totalCostUSD.toFixed(2);
  const netPnl = +(grossPnl - costs).toFixed(2);

  const stop = Number(position.stopLossPrice || position.initialStopLossPrice) || (position.direction === 'BUY' ? entryPrice * 0.95 : entryPrice * 1.05);
  const entryRisk = Math.max(0.1, Math.abs(entryPrice - stop)) * quantity;
  const rMultiple = entryRisk > 0 ? +(netPnl / entryRisk).toFixed(2) : 0;
  // Risk-relative result (was an absolute ±$10 band that mislabeled real losses).
  const result: DbEmpiricalOutcome['result'] = classifyTradeResult({ rMultiple, netPnl });
  // Signal-performance telemetry outcome (observability, never affects trading).
  try {
    const telemetryStatus: SignalPerformanceRecord['status'] =
      /TARGET/i.test(exitReason) ? 'TARGET_HIT' :
      /STOP/i.test(exitReason) ? 'SL_HIT' :
      /TIME/i.test(exitReason) ? 'TIME_EXIT' : 'CANCELLED';
    updateSignalOutcome(String(position.id), {
      status: telemetryStatus,
      mfe: Number(position.mfe) || 0,
      mae: Number(position.mae) || 0,
      mfePct: Number(position.mfePct) || 0,
      maePct: Number(position.maePct) || 0,
      finalPnlUSD: netPnl,
      exitPrice,
      exitTimestamp: new Date(nowMs).toISOString(),
      timeToExitMins: position.holdingTimeMins
    });
  } catch { /* observability */ }
  // Same authoritative excursion measurement the browser path persists, so
  // SHADOW/LIVE lifecycle parity holds and exit-retention research sees it.
  const capitalProductivityMetrics = calculateCompletedTradeCapitalProductivity(position, netPnl, costs);

  const dims = deriveEvidenceDimensions({
    symbol: position.symbol,
    exchange: position.exchange,
    direction: position.direction,
    isOptionSell: position.isOptionSell,
    expiryDate: position.expiryDate
  });

  const outcome: DbEmpiricalOutcome = {
    id: `srv-${position.id}`,
    tradingMode: 'SHADOW',
    isExecutionVerified: true,
    quoteSource: position.quoteSource || 'SHADOW_SIMULATED',
    depthAvailable: true,
    executionQuality: 'VERIFIED_SHADOW',
    strategyVersion: position.strategyVersion || 'SHADOW_EXPLORATION_V1',
    symbol: position.symbol,
    category: dims.instrumentType === 'OPTION' ? 'STOCK_FNO' : 'EQUITY_INTRADAY',
    underlying: dims.underlying,
    instrumentType: dims.instrumentType,
    optionType: dims.optionType,
    positionSide: dims.positionSide,
    expiryClass: dims.expiryClass,
    marketRegime: normalizeRegime(position.entryTimeContext?.marketRegime),
    timeBucket: etTimeBucket(nowMs),
    entryPrice,
    exitPrice,
    quantity,
    grossPnlUSD: grossPnl,
    netPnlUSD: netPnl,
    rMultiple,
    costsUSD: costs,
    result,
    timestampMs: nowMs,
    origin: 'AUTO',
    signalId: position.signalId,
    decisionId: position.decisionId,
    executionStrategyTag: position.executionStrategyTag,
    legRoleTag: position.legRoleTag,
    comboGroupId: position.comboGroupId,
    entryOrderId: position.orderId,
    // Annotate a trigger whose executable fill contradicted it (target filled
    // below entry / fixed stop filled above entry) so the label stays honest.
    exitReason: reconcileExitReasonForFill(exitReason, netPnl),
    capitalProductivityMetrics,
    crossSectionalContext: position.entryTimeContext?.crossSectional,
    evidenceConfigVersion: EVIDENCE_CONFIG_FREEZE_VERSION,
    evidenceProof: {
      entryDepth: position.entryDepth,
      exitDepth: position.exitDepth,
      direction: position.direction,
      openedAtMs: Number(position.openedAtMs),
      instrumentToken: position.instrumentToken!,
      exitInstrumentToken: position.exitInstrumentToken!,
      lotSizeAtEntry: Number(position.lotSizeAtEntry),
      bidPriceAtEntry: Number(position.bidPriceAtEntry),
      askPriceAtEntry: Number(position.askPriceAtEntry),
      executableDepthAtEntry: Number(position.executableDepthAtEntry),
      bidPriceAtExit: Number(position.bidPriceAtExit),
      askPriceAtExit: Number(position.askPriceAtExit),
      executableDepthAtExit: Number(position.executableDepthAtExit),
      entryQuoteTimestampMs: Number(position.entryQuoteTimestampMs),
      exitQuoteTimestampMs: Number(position.exitQuoteTimestampMs),
      // MD-ALPHABETA-01: underlying reference prices for alpha/beta decomposition.
      underlyingSymbol: position.underlyingSymbol || position.symbol,
      underlyingEntryPrice: Number(position.underlyingEntryPrice) || 0,
      underlyingExitPrice: Number(position.underlyingExitPrice) || 0
    }
  };

  const recorded = recordOutcomeToDb(outcome, { silent: true });
  return recorded.success;
}

/**
 * Apply a verified shadow exit to a position and persist the outcome. Shared by
 * the normal exit cycle and the operator force-square-off. Returns false (and
 * leaves the position OPEN) when the outcome cannot be persisted, so no close is
 * ever silently dropped.
 */
function applyShadowExit(pos: ActivePosition, quote: any, prepExit: PreparedShadowExit, nowMs: number, quotes: Record<string, any>): boolean {
  pos.currentPrice = prepExit.executableExitPrice;
  pos.exitInstrumentToken = prepExit.exitInstrumentToken;
  pos.bidPriceAtExit = prepExit.bidPriceAtExit;
  pos.askPriceAtExit = prepExit.askPriceAtExit;
  pos.executableDepthAtExit = prepExit.executableDepthAtExit;
  pos.exitDepth = (pos.direction === 'BUY' ? quote?.depth?.buy : quote?.depth?.sell)?.slice(0, 5)
    .map((l: { price?: number; quantity?: number }) => ({ price: Number(l.price), quantity: Number(l.quantity) }));
  pos.exitQuoteTimestampMs = prepExit.exitQuoteTimestampMs;
  pos.status = 'CLOSED';
  pos.exitReason = prepExit.exitReason;
  // MD-ALPHABETA-01: capture the underlying spot at exit (observational).
  const underlyingSym = pos.underlyingSymbol || pos.symbol;
  pos.underlyingExitPrice = Number(lookupLiveQuote(underlyingSym, underlyingSym, quotes)?.lastPrice) || pos.underlyingExitPrice;
  // The exit quote may have been fetched a moment AFTER the cycle's `nowMs`
  // (fresh NBBO can be 1–3s newer), and the proof gate requires the exit quote
  // time to be <= the outcome time. Record at or after the exit-quote instant so
  // genuine fresh-quote exits are not rejected by that ordering check.
  const recordMs = Math.max(nowMs, Number(prepExit.exitQuoteTimestampMs) || 0);
  const recorded = recordClosedOutcome(pos, prepExit.executableExitPrice, prepExit.exitReason, recordMs);
  if (!recorded) {
    pos.status = 'OPEN';
    return false;
  }
  openPositions.delete(pos.id);
  recordRecentlyExited(pos.symbol, prepExit.executableExitPrice, prepExit.exitReason);
  notePositionClose(pos, prepExit.executableExitPrice, prepExit.exitReason, nowMs);
  persistExecutorState();
  return true;
}

function runServerExitCycle(quotes: Record<string, any>, nowMs: number): { exitsTriggered: number; errors: string[]; blocks: ExitBlock[] } {
  const errors: string[] = [];
  const blocks: ExitBlock[] = [];
  cleanExpiredExits();
  // MD-EXPIRE-REAP-01: drop option contracts that expired while the server kept
  // running, so they cannot block the exit cycle or leak capacity forever.
  reapExpiredOpenPositions(nowMs);

  const positions = openList();
  if (positions.length === 0) return { exitsTriggered: 0, errors: [], blocks: [] };

  // Accumulate lifecycle excursions (MFE/MAE) for every open server position from
  // the trusted quote, so a closed server SHADOW outcome carries the SAME
  // measurement a browser trade would. Measurement only — never changes exits.
  // MD-XSECT-EXIT-01: for an illiquid option with a fresh two-sided NBBO but a
  // stale last trade, the executable exit mark is the side the position must
  // cross (sell a long at the bid, buy back a short at the ask). This is genuine
  // fresh market data and is used for EXIT evaluation only.
  const nbboExitMark = (pos: ActivePosition, q: any): number => {
    const level = pos.direction === 'BUY' ? q?.depth?.buy?.[0] : q?.depth?.sell?.[0];
    return Number(level?.price) || 0;
  };

  // Exit-evaluation quote map: NBBO-only positions get a usable mark so the risk
  // guardian can trigger stop/target/time exits; entries are untouched (this map
  // is local to the exit cycle).
  const exitQuotes: Record<string, any> = { ...quotes };

  for (const pos of positions) {
    const q = lookupLiveQuote(pos.symbol, pos.tradingsymbol, quotes);
    const ltpUsable = !!q && typeof q.lastPrice === 'number' && q.lastPrice > 0 && q.isLtpAvailable !== false;
    const nbboUsable = !!q && q.nbboTrusted === true && nbboExitMark(pos, q) > 0;
    if (!ltpUsable && !nbboUsable) {
      // Fail-closed freeze is correct, but it must be visible: a position whose
      // quote is untrusted can never be evaluated for an exit this cycle.
      blocks.push({ symbol: pos.symbol, reason: 'QUOTE_UNAVAILABLE_OR_UNTRUSTED' });
      continue;
    }
    const markPrice = ltpUsable ? q.lastPrice : nbboExitMark(pos, q);
    const markTs = ltpUsable ? (Number(q.timestampMs) || Date.now()) : (Number(q.nbboTimestampMs) || Date.now());
    if (!ltpUsable && nbboUsable) {
      exitQuotes[pos.symbol] = { ...q, lastPrice: markPrice, isLtpAvailable: true };
      if (pos.tradingsymbol) exitQuotes[pos.tradingsymbol] = exitQuotes[pos.symbol];
    }
    const metrics = calculateDynamicShadowMetrics(
      {
        direction: pos.direction,
        entryPrice: pos.entryPrice,
        quantity: pos.quantity,
        stopLossPrice: pos.stopLossPrice,
        targetPrice: pos.targetPrice,
        highestPriceReached: pos.highestPriceReached,
        lowestPriceReached: pos.lowestPriceReached,
        openedAtMs: pos.openedAtMs
      },
      markPrice,
      markTs
    );
    pos.currentPrice = markPrice;
    pos.highestPriceReached = metrics.highestPriceReached;
    pos.lowestPriceReached = metrics.lowestPriceReached;
    pos.mfe = metrics.mfe;
    pos.mae = metrics.mae;
    pos.mfePct = metrics.mfePct;
    pos.maePct = metrics.maePct;
    pos.mfeR = metrics.mfeR;
    pos.maeR = metrics.maeR;
    // MD-EXITPATH-01: observational path capture (never affects exits).
    noteOpenTick(pos, markPrice, markTs, q);
  }

  const openIds = new Set(positions.map((p) => p.id));
  for (const [id] of exitsInFlight) if (!openIds.has(id)) exitsInFlight.delete(id);

  const { updatedPositions, triggeredExits } = evaluateAllOpenPositionsRisk(positions, exitQuotes);

  if (updatedPositions && updatedPositions.length > 0) {
    const updateMap = new Map(updatedPositions.map((u) => [u.id, u]));
    for (const [id, pos] of openPositions) {
      const update = updateMap.get(id);
      if (!update) continue;
      pos.trailingStopLossPrice = update.trailingStopLossPrice || pos.trailingStopLossPrice;
      pos.isBreakevenLocked = update.isBreakevenLocked ?? pos.isBreakevenLocked;
      pos.breakevenLockedPrice = update.breakevenLockedPrice;
      pos.holdingTimeMins = update.holdingTimeMins ?? pos.holdingTimeMins;
    }
  }

  let exitsTriggered = 0;
  for (const exit of triggeredExits) {
    const pos = openPositions.get(exit.position.id);
    if (!pos || pos.status !== 'OPEN') continue;
    if (isExitReserved(pos.id)) continue;

    const quote = lookupLiveQuote(pos.symbol, pos.tradingsymbol, quotes);
    // MD-XSECT-EXIT-01: allow a fresh two-sided OPRA NBBO as exit evidence when
    // the last trade is stale (illiquid options). Entry trust is unaffected.
    const prepExit = prepareShadowPositionExit(pos, quote, exit.exitReason, nowMs, { allowNbboExit: true });
    if (!prepExit.approved || !prepExit.hasVerifiedExitEvidence) {
      const blockReason = prepExit.blockReason || 'no verified executable exit quote';
      errors.push(`Exit deferred for ${pos.symbol}: ${blockReason}`);
      blocks.push({ symbol: pos.symbol, reason: `EXIT_DEFERRED: ${blockReason}` });
      continue;
    }

    reserveExit(pos.id);
    try {
      // B3-4: persist IMMEDIATELY on close. The end-of-cycle persist left a crash
      // window where a position deleted here could be rehydrated as OPEN on the
      // next boot (the prior persisted payload still listed it).
      if (!applyShadowExit(pos, quote, prepExit, nowMs, quotes)) {
        errors.push(`Outcome persistence failed for ${pos.symbol}; position kept OPEN for retry.`);
        continue;
      }
      exitsTriggered += 1;
    } catch (err: unknown) {
      errors.push(`Exit ${pos.symbol}: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      releaseExit(pos.id);
    }
  }

  return { exitsTriggered, errors, blocks };
}

/**
 * MD-XSECT-EXIT-01: operator-initiated force square-off of the FULL SHADOW book.
 * Closes every open SHADOW position that has a verified executable exit quote —
 * a fresh trusted trade, or (when the trade is stale) a fresh two-sided OPRA
 * NBBO. It never fabricates a price: a position with no genuine quote stays OPEN
 * and is reported in `blocked`. LIVE positions are never touched (SHADOW only).
 */
export async function forceSquareOffShadowBook(nowMs: number = Date.now()): Promise<{
  closed: number;
  blocked: Array<{ symbol: string; reason: string }>;
  errors: string[];
}> {
  const positions = openList().filter((p) => p.status === 'OPEN' && p.mode !== 'LIVE');
  if (positions.length === 0) return { closed: 0, blocked: [], errors: [] };
  const symbols = [...new Set(positions.map((p) => p.symbol))];
  const bundle = await serverQuoteFetcher(symbols);
  const quotes = bundle.quotes;
  const blocked: Array<{ symbol: string; reason: string }> = [];
  const errors: string[] = [...bundle.errors];
  let closed = 0;
  for (const pos of positions) {
    if (isExitReserved(pos.id)) { blocked.push({ symbol: pos.symbol, reason: 'EXIT_IN_FLIGHT' }); continue; }
    const quote = lookupLiveQuote(pos.symbol, pos.tradingsymbol, quotes);
    const prepExit = prepareShadowPositionExit(pos, quote, 'ADMIN_FORCE_SQUAREOFF', nowMs, { allowNbboExit: true });
    if (!prepExit.approved || !prepExit.hasVerifiedExitEvidence) {
      blocked.push({ symbol: pos.symbol, reason: prepExit.blockReason || 'no verified executable exit quote' });
      continue;
    }
    reserveExit(pos.id);
    try {
      if (applyShadowExit(pos, quote, prepExit, nowMs, quotes)) closed += 1;
      else errors.push(`Outcome persistence failed for ${pos.symbol}; position kept OPEN.`);
    } catch (err: unknown) {
      errors.push(`Force exit ${pos.symbol}: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      releaseExit(pos.id);
    }
  }
  return { closed, blocked, errors };
}

/**
 * Log the current set of exit blocks once per distinct set (deduped) so a
 * prolonged quote/depth freeze on an open position is visible in the runtime log
 * instead of being silently swallowed. Observability only.
 */
function logExitBlocks(blocks: ExitBlock[]): void {
  // Off-hours every position reports QUOTE_UNAVAILABLE and the count oscillates
  // between 1..N cycle to cycle, which reset a signature-based dedupe and flooded
  // the log. Use a pure TIME throttle: at most one line per interval, so a
  // prolonged quote freeze stays visible without spamming.
  if (blocks.length === 0) return;
  const now = Date.now();
  if (now - lastExitBlockLogAtMs < EXIT_BLOCK_LOG_INTERVAL_MS) return;
  lastExitBlockLogAtMs = now;
  const shown = blocks.slice(0, 8).map((b) => `${b.symbol}=${b.reason}`);
  console.warn(`[Server Executor] ${blocks.length} exit block(s): ${shown.join(', ')}${blocks.length > 8 ? ` …(+${blocks.length - 8})` : ''}`);
}

// ─── Cycle ───────────────────────────────────────────────────────────────────

function buildSummary(startedAtMs: number, fields: Omit<ServerCycleSummary, 'startedAtMs' | 'completedAtMs' | 'durationMs' | 'openPositionsAfter'>): ServerCycleSummary {
  const completedAtMs = Date.now();
  return {
    startedAtMs,
    completedAtMs,
    durationMs: completedAtMs - startedAtMs,
    openPositionsAfter: openList().length,
    ...fields
  };
}

/**
 * Run one full server-side execution cycle. Never throws. Only SHADOW executes
 * in this phase; LIVE is reported as unsupported rather than downgraded.
 *
 * Re-entry guarded: a second concurrent invocation (e.g. the 3s loop plus a
 * Cloud Scheduler/manual `POST /api/autotrader/cycle`) is skipped rather than
 * allowed to scan/enter against a half-updated book.
 */
export async function runServerExecutionCycle(): Promise<ServerCycleSummary> {
  if (executionCycleRunning) {
    return buildSummary(Date.now(), {
      quotesRequested: 0, quotesTrusted: 0, candidatesScanned: 0, candidatesEligible: 0,
      entriesExecuted: 0, exitsTriggered: 0,
      errors: ['Overlapping cycle invocation skipped (a cycle is already in progress).']
    });
  }
  executionCycleRunning = true;
  try {
    return await runServerExecutionCycleInner();
  } finally {
    executionCycleRunning = false;
  }
}

/**
 * Exit-only management pass used while the AutoTrader is STOPPED.
 *
 * The operator's STOP means "do not open NEW exposure", not "abandon existing
 * exposure". This path fetches quotes for held symbols only and runs the SAME
 * exit cycle (stop/target/time/trailing + expiry reap) plus an operator
 * force-square-off sentinel. It never scans, never admits entries, and never
 * publishes a server entry heartbeat.
 */
export async function runServerManagementCycle(nowMs: number = Date.now()): Promise<{
  exitsTriggered: number;
  errors: string[];
}> {
  const errors: string[] = [];
  const positions = openList().filter((p) => p.status === 'OPEN');
  if (positions.length === 0) return { exitsTriggered: 0, errors };
  const symbols = [...new Set(positions.map((p) => p.symbol).filter(Boolean))];
  let exitsTriggered = 0;
  try {
    const bundle = await serverQuoteFetcher(symbols);
    errors.push(...bundle.errors);
    const exitResult = runServerExitCycle(bundle.quotes, nowMs);
    exitsTriggered = exitResult.exitsTriggered;
    errors.push(...exitResult.errors);
    lastExitBlocks = exitResult.blocks;
    logExitBlocks(exitResult.blocks);
  } catch (err: unknown) {
    errors.push(`Management cycle failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  try {
    const forceRequestPath = path.join(DATA_DIR, 'flatten_shadow.request');
    if (fs.existsSync(forceRequestPath)) {
      fs.unlinkSync(forceRequestPath);
      const forced = await forceSquareOffShadowBook(nowMs);
      exitsTriggered += forced.closed;
      errors.push(...forced.errors);
    }
  } catch (forceErr: unknown) {
    errors.push(`Force square-off failed: ${forceErr instanceof Error ? forceErr.message : String(forceErr)}`);
  }
  return { exitsTriggered, errors };
}

async function runServerExecutionCycleInner(): Promise<ServerCycleSummary> {
  const startedAtMs = Date.now();
  const errors: string[] = [];
  // Bounded stage timings (local perf diagnostics); not part of any decision.
  const stage = { quotes: startedAtMs, scan: startedAtMs };
  let exitsMs = 0;

  // Sleep/blackout detection: a gap far above the 3s cadence means suspend/resume.
  if (isWakeBlackout(lastCycleAtMs, startedAtMs)) {
    const gapMs = startedAtMs - lastCycleAtMs;
    wakeBlackoutPending = true;
    wakeBlackout = { detectedAtMs: startedAtMs, gapMs };
    errors.push(`WAKE/BLACKOUT: ${Math.round(gapMs / 1000)}s since last cycle; new entries paused until market truth is re-established (exits/reconciliation continue).`);
    console.warn(`[Server Executor] Wake/blackout detected (${Math.round(gapMs / 1000)}s gap); pausing NEW entries until fresh quotes/reconciliation are re-established.`);
  }

  try {
    ensureSessionDate(startedAtMs);
    const status = getAutoTraderStatus();
    // S3: LIVE is now server-owned. The cycle runs in both modes; LIVE entry is
    // additionally gated (AUTO_LIVE admission + active arm + S1 ownership) inside
    // the entry block, and exits/reconciliation always run.

    // Session quota: block NEW entries ONLY. The cycle MUST still fetch quotes and
    // run exits/reconciliation — a halt must flatten, not freeze. Previously this
    // early-returned before the exit cycle, stranding open Shadow positions until
    // the next session (they could not hit stop/target/time exits while the quota
    // was reached). The normal end-of-cycle heartbeat still proves liveness.
    const quotaReached = sessionTradesCount >= effectiveSessionQuota();

    // Phase 1: core ETF spots so the dynamic ladder is built from real prices.
    const core = await serverQuoteFetcher(CORE_ETFS);
    const spotIndices = Object.keys(core.spotIndices).length > 0 ? core.spotIndices : extractSpotIndices(core.quotes);

    // Phase 2: universe + open-position symbols.
    const universe = getDynamicTradeableContractsMemo(spotIndices);
    const heldSymbols = new Set(openList().map((p) => p.symbol));
    // LITE-book positions are managed by the same exit cycle but live in their own
    // durable doc, so they are not in `openList()`. Without their symbols in the
    // quote request an older LITE contract can drop out of the dynamic universe and
    // then never receive an exit quote — it strands until expiry.
    if (isLiteBookEnabled()) {
      const liteDoc = getCachedLiteBook() ?? await loadLiteBook();
      for (const p of liteDoc?.state?.positions ?? []) {
        if (p.status === 'OPEN' && p.symbol) heldSymbols.add(p.symbol);
      }
    }
    const symbols = new Set<string>();
    for (const c of universe) symbols.add(c.symbol);
    for (const s of heldSymbols) symbols.add(s);

    // MD-ASSET-01: drop non-tradable names from the ENTRY universe so Shadow does
    // not keep scanning names that can never fill. Held-position symbols are NEVER
    // dropped: the exit path must always get a quote attempt for an open position.
    // Otherwise a symbol the broker briefly reports non-tradable (halt/delisting)
    // could never be evaluated for an exit and would strand capacity — a stall.
    // Fail-open: when the asset table is unavailable, the universe is unchanged.
    const rawSymbols = [...symbols];
    const tradable = await filterTradableEquities(rawSymbols, Date.now());
    const assetFiltered = rawSymbols.filter((s) => tradable.has(s) || heldSymbols.has(s));
    const dropped = rawSymbols.filter((s) => !tradable.has(s) && !heldSymbols.has(s));
    if (dropped.length > 0) {
      errors.push(`Asset filter dropped ${dropped.length} non-tradable symbol(s): ${dropped.slice(0, 5).join(', ')}${dropped.length > 5 ? '…' : ''}`);
    }

    const bundle: ServerQuoteBundle = await serverQuoteFetcher(assetFiltered);
    const quotes = bundle.quotes;
    stage.quotes = Date.now();
    errors.push(...bundle.errors);

    // Manage existing Shadow exposure before entry-only data/advisory work.
    // Exits remain independent of ownership, Brain, and reporting persistence.
    const exitT0 = Date.now();
    const exitResult = runServerExitCycle(quotes, exitT0);
    exitsMs = Date.now() - exitT0;
    errors.push(...exitResult.errors);
    lastExitBlocks = exitResult.blocks;
    logExitBlocks(exitResult.blocks);

    // LITE expired-contract maintenance must run even when FULL entry admission or
    // the session quota is blocking new entries; otherwise the isolated LITE book
    // accumulates dead contracts (no quote -> no exit) for the rest of the day.
    if (status.effectiveMode !== 'LIVE' && isLiteBookEnabled()) {
      try {
        const reaped = await reapExpiredLiteBookPositions(exitT0);
        if (reaped > 0) {
          console.log(`[LITE book] reaped ${reaped} expired contract(s) from the open book (no fabricated P&L)`);
        }
      } catch (liteReapErr: unknown) {
        errors.push(`LITE book reap: ${liteReapErr instanceof Error ? liteReapErr.message : String(liteReapErr)}`);
      }
    }

    // Option entitlement: without OPRA the option quotes stay INDICATIVE and can
    // never become ALPACA_LIVE, so surface it honestly instead of silently not
    // trading options.
    let optionEntitled: boolean | undefined;
    try {
      optionEntitled = (await getAlpacaServerAdapter().getEntitlements().catch(() => null))?.options === true;
    } catch {
      optionEntitled = undefined;
    }

    // Intraday candles for every underlying so the strategy registry can actually
    // qualify (>=25 genuine 5m bars). Fail-soft: no credentials/feed yields an
    // empty cache and strategies stay SHADOW_EXPLORATION_V1 (unchanged behavior).
    const underlyings = [...new Set(universe.map((c) => {
      const s = String(c.symbol || '');
      const occ = parseOCCSymbol(s);
      return occ.isValid ? occ.rootSymbol : s;
    }))].filter((s) => s && /^[A-Z0-9.\-]+$/.test(s) && s.length <= 16);

    const nowMs = Date.now();
    let candleCache: Record<string, CandleData[]> = {};
    try {
      candleCache = await serverCandleFetcher(underlyings);
    } catch {
      candleCache = {};
    }
    const coveragePreference = underQuotaStrategyVersions(getExecutedTodayByStrategy());
    let entriesExecuted = 0;

    // Honesty: a cycle with zero trusted quotes cannot evaluate entries or exits.
    // Surface it once (bounded/deduped) rather than silently reporting RUNNING.
    if (bundle.trusted === 0 && errors.length > 0) {
      notifyServerExecutorUnavailable(errors[0]);
    }

    // Entry scan. Gated by the ONE authoritative automatic-entry admission gate
    // so a kill latch / stopped AutoTrader / mode mismatch blocks NEW entries,
    // while exits and reconciliation below still run (a halt must flatten, not
    // freeze). This covers the direct `POST /api/autotrader/cycle` path too.
    let candidatesScanned = 0;
    let candidatesEligible = 0;
    let cycleDisposition: DispositionFunnel = emptyDispositionFunnel();
    // S1: distributed executor ownership. ONLY the leader may produce NEW entries.
    // A forced fresh read fences a stale previous leader; when the lease store is
    // unavailable this fails closed (EXECUTOR_OWNERSHIP_UNAVAILABLE). Exits and
    // reconciliation below always run, so existing exposure is never degraded.
    const ownership = await getExecutorLease().ensureLeadership(nowMs, { force: true });
    // S3: the server is the sole autonomous submitter. LIVE entry requires the
    // effective mode to be LIVE, the AUTO_LIVE admission gate, AND an active LIVE
    // arm (restart-disarmed). SHADOW is unchanged.
    const liveMode = status.effectiveMode === 'LIVE';
    const entryAdmission = evaluateAutomaticEntryAdmission({ scope: liveMode ? 'AUTO_LIVE' : 'AUTO_SHADOW' });
    // S1/distributed: the scan-level gate uses the SAME shared control record the
    // pre-submission gate uses, so a STOP or arm revocation mid-cycle is visible
    // here and again at the submission boundary.
    const cycleAuthority = await revalidateNewExposureAuthority(liveMode ? 'AUTO_LIVE' : 'AUTO_SHADOW');
    if (!ownership.leader) {
      errors.push(ownership.status.role === 'UNAVAILABLE'
        ? `EXECUTOR_OWNERSHIP_UNAVAILABLE: new entries skipped (${ownership.status.lastError || 'lease store unavailable'}). Exits/reconciliation continue.`
        : `Executor is follower (owner ${ownership.status.ownerIdAbbrev ?? 'unknown'}); new entries skipped. Exits/reconciliation continue.`);
    } else if (quotaReached) {
      // Quota blocks only NEW entries; exits/reconciliation below still run.
      errors.push(`Session quota reached: ${sessionTradesCount}/${effectiveSessionQuota()}. Exits/reconciliation continue.`);
    } else if (!entryAdmission.allowed) {
      errors.push(`Automatic entry blocked [${entryAdmission.code}]: ${entryAdmission.reason}`);
    } else if (!cycleAuthority.allowed) {
      errors.push(`New exposure blocked [${cycleAuthority.code}]: ${cycleAuthority.reason} Exits/reconciliation continue.`);
    } else if (wakeBlackoutPending) {
      // Post-sleep/blackout: do NOT open new exposure until a later cycle has
      // re-read fresh market truth. Exits/reconciliation still run below.
      errors.push('WAKE_RECOVERY: new entries paused (post-sleep); awaiting fresh market truth. Exits/reconciliation continue.');
    } else {
    try {
      const scan = scanGoldenFunnelUniverse(quotes, spotIndices, candleCache, coveragePreference);
      publishStrategyAttributionSummary(scan.strategyAttribution);
      // MD-ATTR-DIAG: surface DATA_GAP vs STRICT_RULES so the unstrategized share
      // is diagnosable from the runtime log (change-gated, bounded).
      {
        const a = scan.strategyAttribution;
        const gap = classifyAttributionGap(a);
        const sig = `${a.candidates}|${a.strategizedCandidates}|${a.unstrategizedCandidates}|${a.unstrategizedWithValidCandles}|${a.unstrategizedWithoutCandles}|${gap}`;
        if (sig !== lastAttributionLogSignature) {
          lastAttributionLogSignature = sig;
          console.log(`[Server Executor] strategy attribution: candidates=${a.candidates} strategized=${a.strategizedCandidates} unstrategized=${a.unstrategizedCandidates} (validCandles=${a.unstrategizedWithValidCandles}, noCandles=${a.unstrategizedWithoutCandles}) gap=${gap}`);
        }
      }
      const signals: LiveTradeSignal[] = Array.isArray(scan?.rankedSignals) ? scan.rankedSignals : [];
      if (!liveMode) {
        const cas = produceCasCandidates(signals, quotes, candleCache, nowMs);
        signals.push(...cas.signals);
        const blocked = cas.diagnostics.find((d) => d.stoppedReason);
        if (blocked) errors.push(blocked.rationale);
      }
      candidatesScanned = signals.length;
      const execMode: 'SHADOW' | 'LIVE' = liveMode ? 'LIVE' : 'SHADOW';
      const { eligible, rejections } = selectEligibleCandidates(signals, quotes, nowMs, execMode);
      candidatesEligible = eligible.length;
      // MD-XSECT-RESEARCH-01: freeze the point-in-time cross-sectional result for
      // THIS decision instant over the otherwise-eligible peers. Each opened
      // candidate persists its own frozen entry with its outcome (Gap 1), so a
      // historical rank can never be recomputed against later peers. Ranking
      // influence is OOS-gated (Gap 2) and SHADOW-only.
      const xsecContextBySymbol = new Map<string, CrossSectionalPersistedContext>();
      let xsecVerdict: CrossSectionalOosVerdict | undefined;
      let xsecPriority: Map<string, number> | undefined;
      try {
        const xsecSnapshot = buildCrossSectionalSnapshot(
          eligible.map((s) => signalToCrossSectionalObservation(s, nowMs)),
          { asOfMs: nowMs }
        );
        for (const entry of xsecSnapshot.entries) {
          if (!xsecContextBySymbol.has(entry.symbol)) {
            xsecContextBySymbol.set(entry.symbol, buildCrossSectionalPersistedContext(entry, xsecSnapshot));
          }
        }
        const xsecOos = getCachedCrossSectionalOos();
        xsecVerdict = xsecOos?.verdict;
        xsecPriority = xsecVerdict === 'SUPPORTED_OOS'
          ? buildCrossSectionalPriority(xsecSnapshot, 'SUPPORTED_OOS')
          : undefined;
      } catch (xsecErr: unknown) {
        // Advisory research only: a failure must never block entries.
        errors.push(`Cross-sectional research unavailable (entries unaffected): ${xsecErr instanceof Error ? xsecErr.message : String(xsecErr)}`);
      }
      const dispositions: DispositionEntry[] = [...rejections];
      let selectedCount = 0;
      let attemptedCount = 0;

      const fullOpenedTheses: string[] = [];
      const currentOpen = openList();
      const slots = availableAutoSlots(currentOpen, execMode, maxConcurrentPositions);
      if (slots > 0 && eligible.length > 0) {
        // Never overshoot the session quota: cap the batch by the remaining quota
        // when one is configured (the browser path already does this).
        const quotaRemaining = Math.max(0, effectiveSessionQuota() - sessionTradesCount);
        const batchLimit = Math.min(slots, eligible.length, MAX_BATCH_PER_CYCLE, quotaRemaining);
        // MD-BRAIN-01: bounded, SHADOW-only lifecycle nudge. Never blocks a
        // strategy (coverage ordering still dominates) and never affects LIVE.
        // Phase 6: advisory only — a Brain failure must never abort the entry scan.
        const brainStatuses = getCachedBrainStatuses();
        if (!liveMode) scheduleExecutorAdvisory('brain', () => ensureBrainEvaluated(Date.now()));
        const shadowProbeConfig = getShadowProbeConfig(nowMs);
        const shadowProbeActive = !liveMode && shadowProbeConfig.active;
        const batch = rankAutoTraderCandidates(eligible, execMode, batchLimit, liveMode ? undefined : {
          executedTodayByStrategy: getExecutedTodayByStrategy(),
          brainStatuses: new Map(Object.entries(brainStatuses)),
          brainCohortDeltas: new Map(Object.entries(getCachedBrainCohortDeltas())),
          brainFilterDamping: getCachedBrainFilterDamping(),
          cohortEdgeGates: new Map(Object.entries(getCachedCohortEdgeGates())),
          // Anti-concentration: penalize underlyings already heavily traded today
          // so entries spread instead of piling into SPY/QQQ/IWM.
          entriesTodayByUnderlying: sessionEntriesByUnderlying,
          // MD-XSECT-RESEARCH-01: OOS-qualified cross-sectional reordering of
          // already-eligible candidates only. `undefined` verdict ⇒ unchanged.
          crossSectionalVerdict: xsecVerdict,
          crossSectionalPriority: xsecPriority,
          // Pace: concentrate scarce thesis slots on historically-robust
          // strategies (bounded +2 GS, rank-only, SHADOW-only).
          focusStrategies: getFocusStrategies(nowMs),
          // Operator-directed, time-boxed SHADOW probe (bounded +8 GS, rank-only).
          probeBuckets: shadowProbeActive ? shadowProbeConfig.buckets : undefined
        });
        selectedCount = batch.length;
        const batchKeys = new Set(batch.map((s) => s.symbol.toUpperCase()));
        for (const sig of eligible) {
          if (!batchKeys.has(sig.symbol.toUpperCase())) {
            dispositions.push({ symbol: sig.symbol, disposition: 'NOT_SELECTED_RANKING', reason: 'Eligible but not selected by ranking this cycle.', stage: 'ranking', strategyVersion: sig.strategyVersion, direction: sig.direction });
          }
        }
        for (const signal of batch) {
          const key = signal.symbol.toUpperCase();
          const entry: DispositionEntry = { symbol: signal.symbol, disposition: 'REJECTED_EXECUTION', reason: 'Entry not attempted.', stage: 'execution', strategyVersion: signal.strategyVersion, direction: signal.direction };
          // S1 fence: re-validate ownership immediately before each entry so a
          // stale previous leader cannot open a position after takeover.
          const entryOwnership = await getExecutorLease().ensureLeadership(Date.now(), { force: true });
          if (!entryOwnership.leader) {
            entry.disposition = 'REJECTED_EXECUTION';
            entry.reason = 'Executor ownership lost before entry; position not opened.';
            dispositions.push(entry);
            break;
          }
          if (inFlightSymbols.has(key)) {
            entry.disposition = 'REJECTED_EXECUTION';
            entry.reason = 'Entry already in flight for this symbol.';
            dispositions.push(entry);
            continue;
          }
          inFlightSymbols.add(key);
          attemptedCount += 1;
          try {
            const result = liveMode
              ? await executeServerLiveEntry(signal, quotes, nowMs)
              : executeServerShadowEntry(signal, quotes, nowMs, xsecContextBySymbol.get(signal.symbol));
            if (result.position || result.disposition === 'OPENED') {
              entriesExecuted += 1;
              sessionTradesCount += 1;
              const uk = underlyingKey(signal.symbol, signal.underlyingSymbol);
              sessionEntriesByUnderlying.set(uk, (sessionEntriesByUnderlying.get(uk) || 0) + 1);
              recordStrategyExecution(signal.strategyVersion);
              if (!liveMode) fullOpenedTheses.push(candidateThesisKey(signal));
              entry.disposition = 'OPENED';
              entry.reason = result.reason;
            } else {
              entry.disposition = result.disposition;
              entry.reason = result.reason;
            }
            dispositions.push(entry);
          } catch (err: unknown) {
            const message = err instanceof Error ? err.message : String(err);
            errors.push(`Entry ${signal.symbol}: ${message}`);
            entry.disposition = 'REJECTED_EXECUTION';
            entry.reason = message;
            dispositions.push(entry);
          } finally {
            inFlightSymbols.delete(key);
          }
        }
      } else if (eligible.length > 0) {
        for (const sig of eligible) {
          dispositions.push({ symbol: sig.symbol, disposition: 'REJECTED_CAPACITY', reason: 'No automatic Shadow slot available this cycle.', stage: 'capacity', strategyVersion: sig.strategyVersion, direction: sig.direction });
        }
      }

      cycleDisposition = buildDispositionFunnel({
        scanned: candidatesScanned,
        eligible: candidatesEligible,
        selected: selectedCount,
        attempted: attemptedCount,
        entries: dispositions
      });
      lastDisposition = cycleDisposition;
      stage.scan = Date.now();
      // Shrink the crash window: persist as soon as entries exist instead of only
      // at cycle end, so a crash after an open cannot lose a server SHADOW position.
      if (entriesExecuted > 0) persistExecutorState();

      // MD-LITE-02: isolated LITE_V1 book runs ALONGSIDE FULL whenever SHADOW/Paper
      // evidence collection is running (this branch is reached only when automatic
      // SHADOW entry admission is allowed). Same market snapshot (signals+quotes),
      // same canonical gates, its own bounded state + durable evidence store. It
      // never touches FULL positions, LIVE, or the SQLite learning store, and it
      // never places LIVE orders. Operator opt-in: MARINEDRIVE_LITE_BOOK=1.
      if (!liveMode && isLiteBookEnabled()) {
        try {
          const lite = await runLiteBookCycle(signals, quotes, nowMs, fullOpenedTheses);
          if (lite.reapedExpired > 0) {
            console.log(`[LITE book] reaped ${lite.reapedExpired} expired contract(s) from the open book (no fabricated P&L)`);
          }
          if (lite.opened > 0 || lite.closed > 0) {
            console.log(`[LITE book] cycle ${cycleCount}: opened=${lite.opened} closed=${lite.closed} open=${lite.openCount} liteCandidates=${lite.liteCandidates}`);
          }
        } catch (liteErr: unknown) {
          errors.push(`LITE book: ${liteErr instanceof Error ? liteErr.message : String(liteErr)}`);
        }
      }

      // MD-BRAIN-Q4: record this cycle's selection decisions (ACCEPTED/REJECTED)
      // with bounded forward counterfactuals so the Brain can answer Q4 honestly.
      // Research only — observes execution, never changes it. SHADOW only.
      if (!liveMode) {
      try {
        const openedSet = new Set(fullOpenedTheses);
        const decisions = eligible.map((sig) => {
          const accepted = openedSet.has(candidateThesisKey(sig));
          return buildSelectionDecisionRecord({
            symbol: sig.symbol,
            strategyVersion: sig.strategyVersion || 'SHADOW_EXPLORATION_V1',
            direction: sig.direction,
            decidedAtMs: nowMs,
            outcome: accepted ? 'ACCEPTED' : 'REJECTED',
            reasonCode: accepted ? 'SELECTED' : 'NOT_SELECTED',
            entryRefPrice: sig.entryPrice,
            stopPrice: sig.stopLossPrice,
            targetPrice: sig.targetPrice,
            quantity: Number(sig.zerodhaPayload?.quantity) || 1,
            horizonMs: getStrategyMaxHoldingMins(sig.strategyVersion) * 60000
          });
        });
        if (!scheduleExecutorAdvisory('selection', () => recordSelectionCycle(decisions, quotes, nowMs))) {
          errors.push('Selection reporting capacity reached; this observation was not recorded. Execution continues.');
        }
      } catch (ledgerErr: unknown) {
        errors.push(`Selection ledger: ${ledgerErr instanceof Error ? ledgerErr.message : String(ledgerErr)}`);
      }
      }
    } catch (err: unknown) {
      errors.push(`Funnel scan failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    }

    // Exit monitoring for server-owned Shadow positions. Management/reduce-only
    // exits deliberately NEVER consult the ownership gate (documented invariant:
    // existing exposure is never stranded), so this runs on every instance.
    // MD-XSECT-EXIT-01: one-shot operator force square-off of the FULL SHADOW
    // book, triggered by a local sentinel file so a local operator can flatten
    // without a browser session. Consumed exactly once; SHADOW-only; never
    // fabricates a price (a position with no genuine quote stays OPEN).
    try {
      const forceRequestPath = path.join(DATA_DIR, 'flatten_shadow.request');
      if (fs.existsSync(forceRequestPath)) {
        fs.unlinkSync(forceRequestPath);
        const forced = await forceSquareOffShadowBook(nowMs);
        console.log(`[Server Executor] Operator force square-off: closed=${forced.closed} blocked=${forced.blocked.length}`);
        errors.push(...forced.errors);
        if (forced.blocked.length > 0) {
          lastExitBlocks = forced.blocked.map((b) => ({ symbol: b.symbol, reason: `FORCE_BLOCKED: ${b.reason}` }));
        }
      }
    } catch (forceErr: unknown) {
      errors.push(`Force square-off failed: ${forceErr instanceof Error ? forceErr.message : String(forceErr)}`);
    }

    // MD-XSECT-EXIT-01: one-shot maintenance — re-run the unchanged proof gate on
    // force-closed rows that failed only by the close-time/quote-time ordering bug.
    try {
      const revalidatePath = path.join(DATA_DIR, 'revalidate_force_closes.request');
      if (fs.existsSync(revalidatePath)) {
        fs.unlinkSync(revalidatePath);
        const r = revalidateForceCloseOutcomes();
        console.log(`[Server Executor] Revalidated force closes: considered=${r.considered} verifiedBefore=${r.verifiedBefore} verifiedAfter=${r.verifiedAfter}`);
      }
    } catch (revalErr: unknown) {
      errors.push(`Force-close revalidation failed: ${revalErr instanceof Error ? revalErr.message : String(revalErr)}`);
    }
    // MD-EXITPATH-01: continue sampling post-exit price paths (observational).
    observePostExit(quotes, nowMs);

    // Wake recovery: once a cycle has re-established fresh trusted quotes, clear
    // the pause so the NEXT cycle may open new exposure again.
    if (wakeBlackoutPending && bundle.trusted > 0) {
      wakeBlackoutPending = false;
      wakeBlackout = null;
      console.log('[Server Executor] Wake recovery: fresh market truth re-established; new entries resume next cycle.');
    }

    lastCycleAtMs = Date.now();
    cycleCount += 1;

    if (entriesExecuted > 0 || exitResult.exitsTriggered > 0) persistExecutorState();

    const newestTickMs = Object.values(quotes).reduce((max, q: any) => {
      if (q?.source !== 'ALPACA_LIVE' || !(Number(q?.lastPrice) > 0)) return max;
      return Math.max(max, Number(q?.timestampMs) || 0);
    }, 0);

    // Server heartbeat makes the watchdog reflect true liveness.
    recordHeartbeat({
      cycleAtMs: lastCycleAtMs,
      positions: openList().length,
      pendingOrders: 0,
      reconciliationClean: null,
      feedAgeMs: newestTickMs > 0 ? Date.now() - newestTickMs : null,
      note: `server-executor cycle ${cycleCount}`,
      executor: 'server'
    });

    recordCycleTiming({
      quotes: stage.quotes - startedAtMs,
      scan: stage.scan - stage.quotes,
      admissions: 0,
      exits: exitsMs,
      persistence: 0,
      total: Date.now() - startedAtMs
    });

    lastSummary = buildSummary(startedAtMs, {
      quotesRequested: bundle.requested,
      quotesTrusted: bundle.trusted,
      candidatesScanned,
      candidatesEligible,
      entriesExecuted,
      exitsTriggered: exitResult.exitsTriggered,
      optionEntitled,
      disposition: cycleDisposition,
      errors
    });
    return lastSummary;
  } catch (err: unknown) {
    errors.push(`Cycle error: ${err instanceof Error ? err.message : String(err)}`);
    lastCycleAtMs = Date.now();
    cycleCount += 1;
    const summary = buildSummary(startedAtMs, {
      quotesRequested: 0, quotesTrusted: 0, candidatesScanned: 0, candidatesEligible: 0,
      entriesExecuted: 0, exitsTriggered: 0, errors
    });
    lastSummary = summary;
    return summary;
  }
}

// ─── Loop ────────────────────────────────────────────────────────────────────

let isCycleRunning = false;

async function tick(): Promise<void> {
  if (isCycleRunning) return;
  isCycleRunning = true;
  try {
    const status = getAutoTraderStatus();
    if (!status.desiredRunning) {
      // The server no longer owns ENTRY execution: let the watchdog judge liveness
      // by the browser heartbeat instead of a stale server one.
      markServerExecutorInactive();
      // A halt must flatten, not freeze: STOP must never strand open exposure.
      // Run the exit-only management pass (never scans, never enters).
      await runServerManagementCycle();
      return;
    }
    // S3: the server owns autonomous SHADOW and LIVE entry; run the cycle in both
    // modes. LIVE entry inside the cycle is additionally gated by the AUTO_LIVE
    // admission, the active LIVE arm, and S1 ownership.
    if (hydrationRetryCount < MAX_HYDRATION_RETRIES && lastHydrationRecovery?.skipped === true && Date.now() - lastHydratedAtMs > HYDRATION_RETRY_INTERVAL_MS) {
      hydrationRetryCount += 1;
      void hydrateServerExecutorStateDurable().catch(() => {});
    }
    await runServerExecutionCycle();
  } catch {
    // A loop failure must never crash the server; the watchdog will surface a stall.
  } finally {
    isCycleRunning = false;
  }
}

/** Start the bounded server executor loop. Idempotent and unref'd. */
export function startServerExecutorLoop(intervalMs = 3000): void {
  if (loopHandle) return;
  // MD-EXITPATH-01: restore persisted exit-path records (observational).
  void loadExitPaths().catch(() => {});
  loopHandle = setInterval(() => { void tick(); }, intervalMs);
  if (typeof (loopHandle as { unref?: () => void }).unref === 'function') {
    (loopHandle as { unref: () => void }).unref();
  }
}

export function stopServerExecutorLoop(): void {
  if (loopHandle) {
    clearInterval(loopHandle);
    loopHandle = null;
  }
}

export function setServerExecutorConfig(config: { maxConcurrentTrades?: number; targetSessionTrades?: number | null; strategyFilter?: string }): void {
  if (Number.isFinite(config.maxConcurrentTrades as number)) {
    maxConcurrentPositions = Math.max(1, Math.min(MAX_OPEN_POSITIONS, Math.floor(config.maxConcurrentTrades as number)));
  }
  if (config.targetSessionTrades === null || Number.isFinite(config.targetSessionTrades as number)) {
    targetSessionTrades = config.targetSessionTrades === null ? null : Math.max(0, Math.floor(config.targetSessionTrades as number));
  }
  if (typeof config.strategyFilter === 'string' && config.strategyFilter.trim()) {
    strategyFilter = config.strategyFilter.trim().slice(0, 64);
  }
}

/** Test-only: clear all in-memory and persisted executor state. */
export function resetServerExecutorForTests(): void {
  stopServerExecutorLoop();
  shadowProbeCache = null;
  lastShadowProbeLogSignature = '';
  openPositions.clear();
  inFlightSymbols.clear();
  recentlyExitedSymbols.clear();
  exitsInFlight.clear();
  lastCycleAtMs = null;
  cycleCount = 0;
  sessionTradesCount = 0;
  sessionDateET = '';
  targetSessionTrades = null;
  maxConcurrentPositions = DEFAULT_MAX_CONCURRENT;
  lastSummary = null;
  lastExitBlocks = [];
  lastExitBlockLogAtMs = 0;
  lastExpiredReapLogAtMs = 0;
  lastAttributionLogSignature = '';
  focusStrategiesCache = null;
  wakeBlackoutPending = false;
  wakeBlackout = null;
  resetCycleTimingsForTests();
  lastDisposition = null;
  lastHydrationRecovery = null;
  hydrationRetryCount = 0;
  lastHydratedAtMs = 0;
  resetExecutorLeaseForTests();
  try {
    if (fs.existsSync(STATE_FILE)) fs.rmSync(STATE_FILE, { force: true });
  } catch {
    // ignore
  }
}

// ─── Safety alerts ───────────────────────────────────────────────────────────

let lastSafetyNotifyAtMs = 0;
/** Bounded, deduped operator alert when the server executor cannot run at all. */
export function notifyServerExecutorUnavailable(reason: string): void {
  const now = Date.now();
  if (now - lastSafetyNotifyAtMs < 15 * 60_000) return;
  lastSafetyNotifyAtMs = now;
  notify({
    severity: 'WARNING',
    component: 'AUTOTRADER',
    eventCode: 'AUTOTRADER_NO_DATA',
    title: 'Server AutoTrader executor unavailable',
    whatHappened: reason,
    impact: 'Server-side scanning/execution is not running.',
    automaticActionTaken: 'None.',
    humanActionRequired: 'Open the terminal or correct the configuration.',
    suggestedFix: 'Verify Alpaca credentials and server env; see docs/DEPLOYMENT_TODO.md.'
  });
}
