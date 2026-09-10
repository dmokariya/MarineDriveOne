// server/verification/types.ts
// Typed verification framework (GG-VERIFY). A recipe declares WHAT must be
// proven and HOW to prove it automatically. A check either proves itself
// (PASS), disproves (FAIL), is blocked on a runtime prerequisite (WAITING), or
// could not be evaluated (UNAVAILABLE). Manual sign-off is reserved for proof
// that no automatic check can produce.

import type { AlpacaServerAdapter } from '../adapters/alpacaAdapter.js';

export type CheckStatus = 'PASS' | 'FAIL' | 'WAITING' | 'UNAVAILABLE';
export type RecipeStatus = 'VERIFIED' | 'FIXED_UNVERIFIED' | 'WAITING' | 'UNAVAILABLE' | 'FAIL';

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
