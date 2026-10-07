/**
 * src/utils/shadowLifecycleTracker.ts
 * 
 * Single source of truth for Shadow position lifecycle tracking and accounting.
 * 
 * Traceable lifecycle stages:
 * EXECUTED -> MONITORED -> CLOSED -> EXIT EVIDENCE STORED -> VERIFIED/UNVERIFIED CLASSIFICATION -> LEARNING INTAKE
 * 
 * Invariants:
 * 1. Idempotency: One opened position must produce at most one final empirical outcome. Duplicate closures are ignored.
 * 2. Non-interference: Open positions are not force-closed or marked failed simply because their exit condition has not occurred yet.
 * 3. Honest evidence: Stale/orphan positions are detected via explicit session/calendar rules.
 * 4. Bounded collections: In-memory/localStorage buffers are capped to prevent quota/memory leaks.
 */

import type { ActivePosition } from '../types';
import type { EmpiricalTradeOutcome } from './probabilityCalibrator';
import { isTrustedLearningOutcome, hasCompleteShadowEvidenceProof } from './shadowEvidence';
import { isAfterLearningEpoch } from './learningEpoch';
import { getISTDateStr } from './quantMemory';

export type ExclusionReason =
  | 'PRE_EPOCH'
  | 'MANUAL_ORIGIN'
  | 'OFF_HOURS'
  | 'UNKNOWN_REGIME'
  | 'UNVERIFIED_QUOTE_SOURCE'
  | 'INCOMPLETE_EVIDENCE_PROOF'
  | 'UNVERIFIED_EXECUTION_QUALITY';

export type OpenLifecycleClassification =
  | 'ACTIVE'
  | 'STALE_QUOTE'
  | 'EXPIRED_CONTRACT'
  | 'PREVIOUS_SESSION'
  | 'END_OF_SESSION';

export type LifecycleResolutionKind = 'PROCESSED' | 'UNVERIFIED_CLOSED' | 'NEEDS_REVIEW';

/**
 * Context for classifying an open Shadow position WITHOUT coupling this tracker to
 * the quote/expiry engines. Each input is optional; absent inputs are treated as
 * "unknown" and never invent an exit price or manufacturing a classification.
 */
export interface LifecycleEvalContext {
  nowMs: number;
  /** Last time a genuine fresh quote was observed for this position; undefined = never observed. */
  quoteLastSeenMs?: number;
  /** Instrument expiry timestamp; undefined = not an option / unknown. */
  expiryMs?: number;
  /** Session/end-of-day cutoff. Positions still open after this are classified END_OF_SESSION. */
  sessionCutoffMs?: number;
  /** Max safe holding duration (ms). Positions older than this are STALE_QUOTE when no fresh quote. */
  maxHoldingMs?: number;
}

export interface ShadowLifecycleRecord {
  positionId: string;
  orderId?: string;
  symbol: string;
  direction: 'BUY' | 'SELL';
  openedAtMs: number;
  openedDateStr: string;
  entryPrice: number;
  quantity: number;
  origin: 'AUTO' | 'MANUAL';
  status: 'OPEN' | 'CLOSED' | 'ORPHAN' | 'UNVERIFIED_CLOSED' | 'NEEDS_REVIEW';
  closedAtMs?: number;
  exitPrice?: number;
  outcomeId?: string;
  isVerified?: boolean;
  isCalibrationEligible?: boolean;
  exclusionReason?: ExclusionReason;
  resolutionKind?: LifecycleResolutionKind;
  resolutionReason?: string;
  needsReview?: boolean;
  marketLevels?: {
    status: 'VERIFIED' | 'UNVERIFIED';
    reason: string;
    orb15mHigh: number;
    orb15mLow: number;
    pdh: number;
    pdl: number;
    pdc: number;
    pivotPoint: number;
    cprTop: number;
    cprBottom: number;
  };
}

export interface LearningHealthFunnel {
  observed: number;
  executed: number;
  open: number;
  closed: number;
  verified: number;
  calibrationEligible: number;
  excluded: number;
  exclusionBreakdown: Record<ExclusionReason, number>;
  staleOpen: number;
  expiredOpen: number;
  needsReviewOpen: number;
  closedToday: number;
  verifiedClosedToday: number;
  excludedClosedToday: number;
}

export interface ShadowLifecycleSummary {
  totalExecutions: number;
  openPositionsCount: number;
  closedPositionsCount: number;
  verifiedClosedCount: number;
  calibrationEligibleAutoCount: number;
  calibrationEligibleManualCount: number;
  excludedOutcomesByReason: Record<ExclusionReason, number>;
  orphanPositionsCount: number;
  orphanPositionIds: string[];
  staleOpenCount: number;
  expiredOpenCount: number;
  needsReviewOpenCount: number;
  unverifiedClosedCount: number;
  closedTodayCount: number;
  verifiedClosedTodayCount: number;
  excludedClosedTodayCount: number;
  funnel: LearningHealthFunnel;
}

const LIFECYCLE_STORAGE_KEY = 'marinedrive_shadow_lifecycle_v1';
const PROCESSED_OUTCOMES_KEY = 'marinedrive_shadow_processed_outcomes_v1';
const MAX_STORED_RECORDS = 500;

class ShadowLifecycleTracker {
  private records: Map<string, ShadowLifecycleRecord> = new Map();
  private processedOutcomeIds: Set<string> = new Set();
  private processedPositionIds: Set<string> = new Set();

  constructor() {
    this.hydrateFromStorage();
  }

  private hydrateFromStorage(): void {
    if (typeof localStorage === 'undefined') return;
    try {
      const stored = localStorage.getItem(LIFECYCLE_STORAGE_KEY);
      if (stored) {
        const parsed: ShadowLifecycleRecord[] = JSON.parse(stored);
        if (Array.isArray(parsed)) {
          for (const item of parsed.slice(-MAX_STORED_RECORDS)) {
            if (item && item.positionId) {
              this.records.set(item.positionId, item);
            }
          }
        }
      }
      const storedOutcomes = localStorage.getItem(PROCESSED_OUTCOMES_KEY);
      if (storedOutcomes) {
        const parsedOutcomes: string[] = JSON.parse(storedOutcomes);
        if (Array.isArray(parsedOutcomes)) {
          for (const id of parsedOutcomes) {
            this.processedOutcomeIds.add(id);
          }
        }
      }
    } catch {
      // Fallback cleanly on JSON error
    }
  }

  public persistToStorage(): void {
    if (typeof localStorage === 'undefined') return;
    try {
      const array = Array.from(this.records.values()).slice(-MAX_STORED_RECORDS);
      localStorage.setItem(LIFECYCLE_STORAGE_KEY, JSON.stringify(array));
      const outcomeArray = Array.from(this.processedOutcomeIds).slice(-MAX_STORED_RECORDS);
      localStorage.setItem(PROCESSED_OUTCOMES_KEY, JSON.stringify(outcomeArray));
    } catch {
      // Ignore storage errors
    }
  }

  /**
   * Register execution of a Shadow position. Idempotent on positionId.
   */
  public registerShadowExecution(pos: ActivePosition): ShadowLifecycleRecord {
    const positionId = String(pos.id || pos.orderId || `${pos.symbol}_${pos.openedAtMs || Date.now()}`);
    const existing = this.records.get(positionId);
    if (existing) {
      return existing;
    }

    const openedAtMs = Number(pos.openedAtMs) || Date.now();
    const record: ShadowLifecycleRecord = {
      positionId,
      orderId: pos.orderId,
      symbol: pos.symbol,
      direction: pos.direction,
      openedAtMs,
      openedDateStr: getISTDateStr(openedAtMs),
      entryPrice: pos.entryPrice,
      quantity: pos.quantity,
      origin: pos.origin || 'MANUAL',
      status: 'OPEN',
      marketLevels: pos.entryTimeContext?.keyMarketLevels
    };

    this.records.set(positionId, record);
    // Keep in-memory records bounded
    if (this.records.size > MAX_STORED_RECORDS * 1.2) {
      const excess = this.records.size - MAX_STORED_RECORDS;
      const keys = Array.from(this.records.keys()).slice(0, excess);
      for (const k of keys) this.records.delete(k);
    }
    this.persistToStorage();
    return record;
  }

  /**
   * Determine exclusion reason for empirical outcomes that are not eligible for autonomous learning.
   */
  public classifyExclusionReason(outcome: EmpiricalTradeOutcome): ExclusionReason | null {
    // Mirror the canonical gate: pre-epoch (legacy/audit) outcomes are rejected
    // first, so the lifecycle breakdown can never disagree with the learning gate.
    if (!isAfterLearningEpoch(outcome.timestampMs)) return 'PRE_EPOCH';
    if (outcome.origin === 'MANUAL' && outcome.tradingMode !== 'SHADOW') return 'MANUAL_ORIGIN';
    if (outcome.executionQuality?.includes('OFF_HOURS')) return 'OFF_HOURS';
    if (outcome.marketRegime === 'UNKNOWN') return 'UNKNOWN_REGIME';
    if (outcome.quoteSource !== 'ALPACA_LIVE') return 'UNVERIFIED_QUOTE_SOURCE';
    if (outcome.tradingMode === 'SHADOW') {
      if (outcome.executionQuality !== 'VERIFIED_SHADOW') return 'UNVERIFIED_EXECUTION_QUALITY';
      if (!hasCompleteShadowEvidenceProof(outcome)) return 'INCOMPLETE_EVIDENCE_PROOF';
    }
    return null;
  }

  /**
   * Register position closure with empirical outcome.
   * Returns true if newly processed, false if duplicate/already processed (idempotency guarantee).
   */
  public registerShadowClosure(pos: ActivePosition, outcome: EmpiricalTradeOutcome): { newlyProcessed: boolean; record: ShadowLifecycleRecord } {
    const positionId = String(pos.id || pos.orderId || outcome.id || `${pos.symbol}_${pos.openedAtMs || Date.now()}`);
    const outcomeId = String(outcome.id || positionId);

    // Idempotency check: if outcome has already been processed for this position, do not duplicate
    if (this.processedOutcomeIds.has(outcomeId) || this.processedPositionIds.has(positionId)) {
      const existing = this.records.get(positionId) || this.registerShadowExecution(pos);
      return { newlyProcessed: false, record: existing };
    }

    let record = this.records.get(positionId);
    if (!record) {
      record = this.registerShadowExecution(pos);
    }

    const isEligible = isTrustedLearningOutcome(outcome);
    const exclusionReason = isEligible ? undefined : (this.classifyExclusionReason(outcome) || 'INCOMPLETE_EVIDENCE_PROOF');

    record.status = 'CLOSED';
    record.closedAtMs = Number(outcome.timestampMs) || Date.now();
    record.exitPrice = outcome.exitPrice;
    record.outcomeId = outcomeId;
    record.isVerified = outcome.executionQuality === 'VERIFIED_SHADOW' && Boolean(outcome.isExecutionVerified);
    record.isCalibrationEligible = isEligible;
    record.exclusionReason = exclusionReason;
    if (pos.entryTimeContext?.keyMarketLevels || outcome.keyMarketLevels) {
      record.marketLevels = pos.entryTimeContext?.keyMarketLevels || outcome.keyMarketLevels;
    }

    this.processedOutcomeIds.add(outcomeId);
    this.processedPositionIds.add(positionId);
    this.records.set(positionId, record);
    // Keep in-memory records and sets bounded
    if (this.records.size > MAX_STORED_RECORDS * 1.2) {
      const excess = this.records.size - MAX_STORED_RECORDS;
      const keys = Array.from(this.records.keys()).slice(0, excess);
      for (const k of keys) this.records.delete(k);
    }
    if (this.processedOutcomeIds.size > MAX_STORED_RECORDS * 1.2) {
      const excess = this.processedOutcomeIds.size - MAX_STORED_RECORDS;
      const keys = Array.from(this.processedOutcomeIds.keys()).slice(0, excess);
      for (const k of keys) this.processedOutcomeIds.delete(k);
    }
    this.persistToStorage();

    return { newlyProcessed: true, record };
  }

  /**
   * Detect genuinely stale / orphan Shadow positions.
   * A position is an orphan IF:
   * 1. It was opened on a previous trading day (dateStr !== todayIST) and has remained unclosed, OR
   * 2. It is older than 24h (1440 mins) holding duration, OR
   * 3. Has invalid/corrupted lot, quantity, or entry price (<= 0).
   * 
   * A position is NOT an orphan simply because it is currently OPEN and its stop loss/target has not triggered yet today.
   */
  public isOrphanShadowPosition(pos: ActivePosition, nowMs = Date.now(), todayIST = getISTDateStr(nowMs)): boolean {
    if (!pos || pos.quantity <= 0 || pos.entryPrice <= 0) return true;
    
    const openedMs = Number(pos.openedAtMs) || 0;
    if (openedMs <= 0) return true;

    // Check if open position belongs to a previous date
    const openedDate = getISTDateStr(openedMs);
    if (openedDate !== 'UNKNOWN_DATE' && openedDate !== todayIST) {
      return true;
    }

    // Check if open position has been held longer than max intraday lifespan (24h)
    const ageMs = nowMs - openedMs;
    if (ageMs > 24 * 60 * 60 * 1000) {
      return true;
    }

    return false;
  }

  /**
   * Pure, deterministic classification of an open Shadow position's lifecycle state.
   * This is DIAGNOSTIC ONLY: it never invents an exit price, never closes a position,
   * and never changes learning eligibility. Absent inputs degrade to 'ACTIVE' so we
   * never fabricate a resolution from missing evidence.
   *
   * Priority: PREVIOUS_SESSION > END_OF_SESSION > EXPIRED_CONTRACT > STALE_QUOTE > ACTIVE.
   */
  public classifyOpenLifecycle(pos: ActivePosition, ctx: LifecycleEvalContext): OpenLifecycleClassification {
    if (!pos) return 'ACTIVE';
    const nowMs = ctx.nowMs;
    const openedAtMs = Number(pos.openedAtMs) || 0;

    // A position still open from a previous calendar session is the strongest signal.
    const todayIST = getISTDateStr(nowMs);
    const openedDate = openedAtMs > 0 ? getISTDateStr(openedAtMs) : 'UNKNOWN_DATE';
    if (openedDate !== 'UNKNOWN_DATE' && openedDate !== todayIST) {
      return 'PREVIOUS_SESSION';
    }

    // Position open beyond the session/end-of-day cutoff.
    if (typeof ctx.sessionCutoffMs === 'number' && openedAtMs > 0 && nowMs >= ctx.sessionCutoffMs) {
      return 'END_OF_SESSION';
    }

    // Instrument contract expired while still open.
    if (typeof ctx.expiryMs === 'number' && nowMs >= ctx.expiryMs) {
      return 'EXPIRED_CONTRACT';
    }

    // Stale quote: no fresh quote seen within the safe holding window, or the position
    // is explicitly marked stale by the quote engine.
    let stale = false;
    if (pos.isStale === true) {
      stale = true;
    } else if (typeof ctx.quoteLastSeenMs === 'number' && openedAtMs > 0) {
      const quoteAge = nowMs - ctx.quoteLastSeenMs;
      const holdingAge = nowMs - openedAtMs;
      const maxSafe = typeof ctx.maxHoldingMs === 'number' && ctx.maxHoldingMs > 0
        ? ctx.maxHoldingMs
        : 24 * 60 * 60 * 1000;
      stale = quoteAge > 60 * 1000 && holdingAge > maxSafe;
    }
    if (stale) return 'STALE_QUOTE';

    return 'ACTIVE';
  }

  /**
   * Record that an open position did not close with verified exit evidence and must be
   * resolved as UNVERIFIED (so it never becomes trusted learning). We deliberately do
   * NOT set an exit price: no genuine exit quote/depth was observed, so fabricating one
   * would pollute learning. The record stores an explicit reason instead.
   */
  public markPositionUnverifiedClosed(pos: ActivePosition, reason: string): { newlyProcessed: boolean; record: ShadowLifecycleRecord } {
    const positionId = String(pos.id || pos.orderId || `${pos.symbol}_${pos.openedAtMs || Date.now()}`);
    if (this.processedPositionIds.has(positionId)) {
      const existing = this.records.get(positionId);
      if (existing) return { newlyProcessed: false, record: existing };
    }
    let record = this.records.get(positionId);
    if (!record) {
      record = this.registerShadowExecution(pos);
    }
    // Never overwrite a genuinely verified closure with an unverified label.
    if (record.status === 'CLOSED' && record.isCalibrationEligible === true) {
      return { newlyProcessed: false, record };
    }
    record.status = 'UNVERIFIED_CLOSED';
    record.closedAtMs = Date.now();
    record.outcomeId = undefined;
    record.isVerified = false;
    record.isCalibrationEligible = false;
    record.exclusionReason = 'INCOMPLETE_EVIDENCE_PROOF';
    record.needsReview = true;
    record.resolutionKind = 'UNVERIFIED_CLOSED';
    record.resolutionReason = reason;
    this.processedPositionIds.add(positionId);
    this.records.set(positionId, record);
    this.persistToStorage();
    return { newlyProcessed: true, record };
  }

  /**
   * Evaluate full summary across live open positions, historical quant journal records, and empirical outcomes.
   */
  public evaluateSummary(
    openPositions: ActivePosition[] = [],
    empiricalOutcomes: EmpiricalTradeOutcome[] = [],
    rejectedCount = 0,
    observedCount = 0,
    nowMs = Date.now()
  ): ShadowLifecycleSummary {
    const todayIST = getISTDateStr(nowMs);
    const shadowOpen = openPositions.filter((p) => p.mode === 'SHADOW' || (p.orderId && p.orderId.startsWith('SHD_')) || (p.orderId && p.orderId.startsWith('SHADOW-')));
    
    // Register all current active positions in tracker
    for (const p of shadowOpen) {
      this.registerShadowExecution(p);
    }

    const orphanPositionIds: string[] = [];
    let validOpenCount = 0;
    let staleOpenCount = 0;
    let expiredOpenCount = 0;
    let needsReviewOpenCount = 0;
    let unverifiedClosedCount = 0;

    // Derive the eval context; when callers do not supply one we still use position-derived
    // signals (isStale / previous-session) so open positions are never silently left in limbo.
    const evalCtx: LifecycleEvalContext = {
      nowMs,
      quoteLastSeenMs: undefined,
      maxHoldingMs: undefined
    };

    for (const pos of shadowOpen) {
      if (this.isOrphanShadowPosition(pos, nowMs, todayIST)) {
        orphanPositionIds.push(String(pos.id || pos.symbol));
      } else {
        validOpenCount++;
      }
      const cls = this.classifyOpenLifecycle(pos, evalCtx);
      if (cls === 'STALE_QUOTE') staleOpenCount++;
      if (cls === 'EXPIRED_CONTRACT') expiredOpenCount++;
      const record = this.records.get(String(pos.id || pos.orderId || `${pos.symbol}_${pos.openedAtMs || Date.now()}`));
      if (record && (record.needsReview === true || record.status === 'NEEDS_REVIEW' || record.status === 'UNVERIFIED_CLOSED')) {
        needsReviewOpenCount++;
      }
    }

    // Resolved-but-unverified lifecycle records (from markPositionUnverifiedClosed) that are
    // not represented in the empirical outcomes list.
    for (const record of this.records.values()) {
      if (record.status === 'UNVERIFIED_CLOSED') unverifiedClosedCount++;
    }

    const shadowOutcomes = empiricalOutcomes.filter((o) => o.tradingMode === 'SHADOW');
    let verifiedClosedCount = 0;
    let calibrationEligibleAutoCount = 0;
    let calibrationEligibleManualCount = 0;
    let closedTodayCount = 0;
    let verifiedClosedTodayCount = 0;
    let excludedClosedTodayCount = 0;
    const excludedReasons: Record<ExclusionReason, number> = {
      PRE_EPOCH: 0,
      MANUAL_ORIGIN: 0,
      OFF_HOURS: 0,
      UNKNOWN_REGIME: 0,
      UNVERIFIED_QUOTE_SOURCE: 0,
      INCOMPLETE_EVIDENCE_PROOF: 0,
      UNVERIFIED_EXECUTION_QUALITY: 0
    };

    for (const outcome of shadowOutcomes) {
      const closedToday = outcome.timestampMs > 0 && getISTDateStr(outcome.timestampMs) === todayIST;
      if (closedToday) closedTodayCount++;

      if (outcome.executionQuality === 'VERIFIED_SHADOW' && (outcome.isExecutionVerified === 1 || outcome.isExecutionVerified === true)) {
        verifiedClosedCount++;
        if (closedToday) verifiedClosedTodayCount++;
      }

      if (isTrustedLearningOutcome(outcome)) {
        if (outcome.origin === 'AUTO') calibrationEligibleAutoCount++;
        else calibrationEligibleManualCount++;
      } else {
        const reason = this.classifyExclusionReason(outcome);
        if (reason) {
          excludedReasons[reason] = (excludedReasons[reason] || 0) + 1;
        } else {
          excludedReasons.INCOMPLETE_EVIDENCE_PROOF++;
        }
        if (closedToday) excludedClosedTodayCount++;
      }
    }

    const totalExecutions = Math.max(
      this.records.size,
      shadowOpen.length + shadowOutcomes.length
    );

    const totalExcluded = Math.max(
      0,
      shadowOutcomes.length - calibrationEligibleAutoCount - calibrationEligibleManualCount
    );

    const calculatedObserved = Math.max(
      observedCount,
      totalExecutions + rejectedCount
    );

    const funnel: LearningHealthFunnel = {
      observed: calculatedObserved,
      executed: totalExecutions,
      open: validOpenCount,
      closed: shadowOutcomes.length,
      verified: verifiedClosedCount,
      calibrationEligible: calibrationEligibleAutoCount + calibrationEligibleManualCount,
      excluded: totalExcluded,
      exclusionBreakdown: excludedReasons,
      staleOpen: staleOpenCount,
      expiredOpen: expiredOpenCount,
      needsReviewOpen: needsReviewOpenCount,
      closedToday: closedTodayCount,
      verifiedClosedToday: verifiedClosedTodayCount,
      excludedClosedToday: excludedClosedTodayCount
    };

    return {
      totalExecutions,
      openPositionsCount: validOpenCount,
      closedPositionsCount: shadowOutcomes.length,
      verifiedClosedCount,
      calibrationEligibleAutoCount,
      calibrationEligibleManualCount,
      excludedOutcomesByReason: excludedReasons,
      orphanPositionsCount: orphanPositionIds.length,
      orphanPositionIds,
      staleOpenCount,
      expiredOpenCount,
      needsReviewOpenCount,
      unverifiedClosedCount,
      closedTodayCount,
      verifiedClosedTodayCount,
      excludedClosedTodayCount,
      funnel
    };
  }

  public getRecord(positionId: string): ShadowLifecycleRecord | undefined {
    return this.records.get(positionId);
  }

  public clearForTesting(): void {
    this.records.clear();
    this.processedOutcomeIds.clear();
    this.processedPositionIds.clear();
  }
}

export const shadowLifecycleTracker = new ShadowLifecycleTracker();
