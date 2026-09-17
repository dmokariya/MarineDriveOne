// server/verification/types.ts
// Typed verification framework (GG-VERIFY). A recipe declares WHAT must be
// proven and HOW to prove it automatically. A check either proves itself
// (PASS), disproves (FAIL), is blocked on a runtime prerequisite (WAITING), or
// could not be evaluated (UNAVAILABLE). Manual sign-off is reserved for proof
// that no automatic check can produce.

import type { AlpacaServerAdapter } from '../adapters/alpacaAdapter.js';

export type CheckStatus = 'PASS' | 'FAIL' | 'WAITING' | 'UNAVAILABLE';
export type RecipeStatus = 'VERIFIED' | 'FIXED_UNVERIFIED' | 'VERIFIED_DEGRADED' | 'WAITING' | 'UNAVAILABLE' | 'FAIL';

/**
 * Separately tracked maturity levels. CODE_VERIFIED = static/unit checks pass;
 * RUNTIME_VERIFIED = ≥1 genuine fresh runtime pass observed; OPERATIONALLY_VERIFIED
 * = the item reached FIXED_VERIFIED (full fresh-session pass requirement met).
 */
export type VerificationLevel = 'CODE_VERIFIED' | 'RUNTIME_VERIFIED' | 'OPERATIONALLY_VERIFIED';

export interface EvidenceItem {
  key: string;
  value: unknown;
  kind: 'observed' | 'computed' | 'config';
}

export interface CheckResult {
  status: CheckStatus;
  summary: string;
  evidence: EvidenceItem[];
}

/** Real dependencies only — never mocked broker/data results. */
export interface VerifyContext {
  adapter: AlpacaServerAdapter;
  now: () => Date;
  env: NodeJS.ProcessEnv;
  dataDir: string;
}

export interface VerifyCheck {
  id: string;
  description: string;
  prereq?: (ctx: VerifyContext) => { met: boolean; reason: string };
  run: (ctx: VerifyContext) => Promise<CheckResult> | CheckResult;
}

export interface VerificationRecipe {
  id: string;
  title: string;
  whatMustBeProven: string;
  /** True when acceptance requires evidence only a human can produce. */
  requiresManualProof: boolean;
  manualProofReason?: string;
  checks: VerifyCheck[];
  /**
   * Number of distinct ET trading-day sessions with a genuine PASS required
   * before this recipe can reach VERIFIED. Default 1 (backward compatible).
   */
  passesRequired?: number;
  /**
   * Genuine passes older than this stop counting toward promotion (staleness
   * policy). Default 30 days. A persisted VERIFIED that no longer holds enough
   * fresh passes is demoted to FIXED_UNVERIFIED on load.
   */
  maxPassAgeMs?: number;
  /**
   * When true (default), a later genuine FAIL degrades a VERIFIED item to
   * VERIFIED_DEGRADED instead of silently retaining a stale VERIFIED label.
   */
  allowDegradation?: boolean;
}

export interface CheckEvaluation {
  checkId: string;
  description: string;
  status: CheckStatus;
  summary: string;
  evidence: EvidenceItem[];
  ranAt: string;
}

export interface RecipeEvaluation {
  recipeId: string;
  title: string;
  status: RecipeStatus;
  checks: CheckEvaluation[];
  manualProofRequired: boolean;
  operatorSignedOff: boolean;
  signedOffBy?: string;
  signedOffAt?: string;
  signOffNote?: string;
  evaluatedAt: string;
}

/** Outcome of one verification run, distilled to a machine-readable class. */
export type AttemptOutcome = 'PASS' | 'FAIL' | 'WAITING' | 'UNAVAILABLE';

/**
 * Immutable proof of one verification attempt. Frozen on record; append-only in
 * the store. A session is one ET trading day (`sessionId` = etDateKey).
 */
export interface VerificationAttempt {
  recipeId: string;
  sessionId: string;
  timestampMs: number;
  outcome: AttemptOutcome;
  /** Synthetic/mock runs NEVER count as passes and NEVER degrade a verified item. */
  isMock: boolean;
  appVersion: string;
  commitSHA: string;
  environment: string;
  latencyMs: number;
  evidenceRef: string;
  failureReason: string;
}

/** Compact read model for the Runtime Verification UI. */
export interface RequirementSummary {
  recipeId: string;
  title: string;
  status: RecipeStatus;
  passesRequired: number;
  passesCompleted: number;
  lastAttemptMs: number | null;
  lastOutcome: AttemptOutcome | null;
  evidenceRef: string;
  failureReason: string;
  levels: VerificationLevel[];
  requiresManualProof: boolean;
  operatorSignedOff: boolean;
}
