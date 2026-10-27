// server/eodEvidenceReport.ts
// Canonical End-of-Day (EOD) Evidence Report Builder (US/Alpaca-adapted).
//
// Purpose: consolidate every learning/evidence signal the operator otherwise has
// to inspect across multiple panels into ONE replace-on-date JSON + Markdown
// artifact, plus a compact SAVED / PARTIAL / FAILED status.
//
// Invariants (ENGINEERING.md):
//  - REPORTING ONLY. Never imported by trading, exits, risk, kill-switch,
//    reconciliation, or broker-session code. It consumes already-recorded
//    evidence and never mutates trading/learning state.
//  - Honest counts: trusted-AUTO and per-reason exclusions reuse the canonical
//    `computeShadowSampleProgress` / `buildExclusionBreakdown`.
//  - Never throws into the caller: failures are caught and surfaced as a
//    `failures[]` entry (Firestore/reporting failure degrades to PARTIAL).
//  - Idempotent per ongoing ET date: filename keyed by (sessionDate, userId), each
//    run REPLACES the same file — rerunning the same date never duplicates.
//  - Free-tier: one write per snapshot; no per-tick Firestore.

import fs from 'node:fs';
import path from 'node:path';
import { computeShadowSampleProgress, buildExclusionBreakdown } from '../src/utils/shadowSampleProgress.js';
import type { EmpiricalTradeOutcome } from '../src/utils/probabilityCalibrator.js';
import { etDateKey, etMinutesOfDay } from '../src/utils/etClock.js';
import { getOutcomesFromDb, SERVER_OWNED_USER_ID, type DbEmpiricalOutcome } from './tradeEvidenceStore.js';
import { getRegressionErrors, type RegressionErrorRecord } from './regressionErrorStore.js';

export type EodEvidenceStatus = 'SAVED' | 'PARTIAL' | 'FAILED';

/** Truthful status for a session before 16:00 ET (nominal market close). */
export type EodDutyStatus = EodEvidenceStatus | 'NOT_DUE_YET';

export interface EodClientState {
  /** Browser-scoped funnel/counts gathered at close that live only client-side. */
  learningHealthFunnel?: {
    stageIds: string[];
    totals: number[];
  } | null;
  dataFilesLogbookSummary?: string | null;
  firestoreDurability?: string | null;
  firestoreContinuity?: string | null;
  alpacaConnection?: {
    connected: boolean;
    quoteHealthy: boolean;
  } | null;
}

export interface EodEvidenceReportInput {
  sessionDate: string;
  userId: string;
  /** SESSION-scoped outcomes (already filtered to `sessionDate` by the builder). */
  outcomes: readonly EmpiricalTradeOutcome[];
  /** Lifetime/cumulative outcomes (used for sample maturity, never as session metrics). */
  cumulativeOutcomes?: readonly EmpiricalTradeOutcome[];
  regressionErrors?: RegressionErrorRecord[];
  clientState?: EodClientState | null;
}

/** Filter outcomes to one ET trading session. Absolute timestamps stay epoch/UTC. */
export function filterOutcomesBySessionDateET(
  outcomes: readonly EmpiricalTradeOutcome[],
  sessionDate: string
): EmpiricalTradeOutcome[] {
  return outcomes.filter((o) => {
    const ts = Number(o.timestampMs);
    return Number.isFinite(ts) && ts > 0 && etDateKey(ts) === sessionDate;
  });
}

/** Filter regression errors to one ET trading session. Invalid timestamps fail closed. */
export function filterRegressionErrorsBySessionDateET(
  errors: readonly RegressionErrorRecord[],
  sessionDate: string
): RegressionErrorRecord[] {
  return errors.filter((e) => {
    const ms = Date.parse(String(e.occurredAt));
    return Number.isFinite(ms) && etDateKey(ms) === sessionDate;
  });
}

export interface EodEvidenceReport {
  status: EodEvidenceStatus;
  reason?: string;
  sessionDate: string;
  generatedAt: string;
  userId: string;
  revision?: number;
  dashboard: {
    shadowSampleProgress: ReturnType<typeof computeShadowSampleProgress>;
    exclusionBreakdown: ReturnType<typeof buildExclusionBreakdown>;
    exclusionReasons: Record<string, number>;
    trustedAutoCount: number;
    observedCount: number;
    verifiedCount: number;
    excludedCount: number;
    scope: 'SESSION';
    cumulative: {
      recorded: number;
      trustedAutoCount: number;
      excludedCount: number;
    };
    regressionErrors: {
      count: number;
      samples: Pick<RegressionErrorRecord, 'source' | 'severity' | 'message'>[];
    };
  };
  clientState?: EodClientState | null;
  markdown: string;
}

export function buildEodEvidenceMarkdown(report: Omit<EodEvidenceReport, 'markdown'>): string {
  const d = report.dashboard;
  const ex = d.exclusionBreakdown;
  return `# MarineDrive End-of-Day Evidence Report

> **Duty status:** \`${report.status}\`${report.reason ? ` — ${report.reason}` : ''}
> **Session date (ET):** \`${report.sessionDate}\` | **User scope:** \`${report.userId}\`
> **Revision:** \`${report.revision ?? 1}\` | **Generated:** \`${report.generatedAt}\`

---

## 1. Learning Health & Shadow Sample Progress — CUMULATIVE (lifetime)

- **Cumulative trusted AUTO outcomes:** ${d.shadowSampleProgress.trustedAutoCount}
- **This session (${report.sessionDate}):** ${d.observedCount} recorded · ${d.trustedAutoCount} trusted · ${d.excludedCount} excluded
- **Cumulative recorded:** ${d.cumulative.recorded} · **cumulative trusted:** ${d.cumulative.trustedAutoCount} · **cumulative excluded:** ${d.cumulative.excludedCount}
- **Unique trading days:** ${d.shadowSampleProgress.uniqueTradingDays}
- **GG-005 target (30/100):** ${d.shadowSampleProgress.prelimTargetMet ? 'PRELIM met' : `PRELIM shortfall ${d.shadowSampleProgress.shortfallPreliminary}`} / ${d.shadowSampleProgress.maturityTargetMet ? 'MATURITY met' : `MATURITY shortfall ${d.shadowSampleProgress.shortfallMaturity}`}
- **Regime distribution:** ${Object.entries(d.shadowSampleProgress.regimeDistribution).map(([k, v]) => `${k}:${v}`).join(', ') || 'none'}

## 2. Observed / Verified / Excluded — THIS SESSION (${report.sessionDate}, ET)

| Metric | Count |
| :--- | :---: |
| Total recorded (this session) | ${d.observedCount} |
| Verified (trusted, this session) | ${d.verifiedCount} |
| Excluded (this session) | ${d.excludedCount} |

### Per-reason exclusions

${Object.keys(ex).filter(k => typeof ex[k as keyof typeof ex] === 'number' && numberReasonKeys.includes(k as any)).map(key => `- **${key}:** ${ex[key as keyof typeof ex]}`).join('\n')}

## 3. Regression Errors (this session, tail)

- **Count:** ${d.regressionErrors.count}
${d.regressionErrors.samples.map(s => `- [${s.source}/${s.severity}] ${s.message}`).join('\n') || '- None'}

## 4. Firestore & Broker Session Health (browser, at close)

${report.clientState
  ? `- **Firestore durability:** ${report.clientState.firestoreDurability ?? 'n/a'}\n- **Firestore continuity:** ${report.clientState.firestoreContinuity ?? 'n/a'}\n- **Alpaca connected:** ${report.clientState.alpacaConnection?.connected ? 'yes' : 'no'} | **quote healthy:** ${report.clientState.alpacaConnection?.quoteHealthy ? 'yes' : 'no'}`
  : '- No browser client-state captured (server-only snapshot)'}

---
*Auto-generated by MarineDrive canonical EOD evidence reporting. Reporting-only; never alters trading/learning/risk.*
`;
}

const numberReasonKeys = [
  'trusted', 'preEpoch', 'offHours', 'unknownRegime', 'manualOrigin',
  'unverifiedQuoteSource', 'incompleteEvidenceProof', 'unverifiedExecutionQuality', 'unknown'
];

/** Build the canonical EOD evidence report from already-recorded inputs. Never throws. */
export function buildEodEvidenceReport(input: EodEvidenceReportInput): EodEvidenceReport {
  const {
    sessionDate, userId, outcomes, cumulativeOutcomes, regressionErrors = [], clientState = null
  } = input;
  const cumulative = cumulativeOutcomes ?? outcomes;

  const shadowSampleProgress = computeShadowSampleProgress(cumulative);
  const sessionProgress = computeShadowSampleProgress(outcomes);
  const exclusionBreakdown = buildExclusionBreakdown(outcomes);

  const excludedBuckets = [
    exclusionBreakdown.preEpoch,
    exclusionBreakdown.offHours,
    exclusionBreakdown.unknownRegime,
    exclusionBreakdown.manualOrigin,
    exclusionBreakdown.unverifiedQuoteSource,
    exclusionBreakdown.incompleteEvidenceProof,
    exclusionBreakdown.unverifiedExecutionQuality,
    exclusionBreakdown.unknown
  ];

  const cumulativeExclusion = buildExclusionBreakdown(cumulative);
  const cumulativeExcludedCount = [
    cumulativeExclusion.preEpoch,
    cumulativeExclusion.offHours,
    cumulativeExclusion.unknownRegime,
    cumulativeExclusion.manualOrigin,
    cumulativeExclusion.unverifiedQuoteSource,
    cumulativeExclusion.incompleteEvidenceProof,
    cumulativeExclusion.unverifiedExecutionQuality,
    cumulativeExclusion.unknown
  ].reduce((a, b) => a + b, 0);

  const exclusionReasons: Record<string, number> = {
    PRE_EPOCH: exclusionBreakdown.preEpoch,
    OFF_HOURS: exclusionBreakdown.offHours,
    UNKNOWN_REGIME: exclusionBreakdown.unknownRegime,
    MANUAL_ORIGIN: exclusionBreakdown.manualOrigin,
    UNVERIFIED_QUOTE_SOURCE: exclusionBreakdown.unverifiedQuoteSource,
    INCOMPLETE_EVIDENCE_PROOF: exclusionBreakdown.incompleteEvidenceProof,
    UNVERIFIED_EXECUTION_QUALITY: exclusionBreakdown.unverifiedExecutionQuality,
    UNKNOWN: exclusionBreakdown.unknown
  };

  const reportShape: Omit<EodEvidenceReport, 'markdown'> = {
    status: 'SAVED',
    sessionDate,
    generatedAt: new Date().toISOString(),
    userId,
    dashboard: {
      shadowSampleProgress,
      exclusionBreakdown,
      exclusionReasons,
      trustedAutoCount: sessionProgress.trustedAutoCount,
      observedCount: exclusionBreakdown.totalRecorded,
      verifiedCount: sessionProgress.trustedAutoCount,
      excludedCount: excludedBuckets.reduce((a, b) => a + b, 0),
      scope: 'SESSION',
      cumulative: {
        recorded: cumulative.length,
        trustedAutoCount: shadowSampleProgress.trustedAutoCount,
        excludedCount: cumulativeExcludedCount
      },
      regressionErrors: {
        count: regressionErrors.length,
        samples: regressionErrors.slice(0, 20).map((e) => ({
          source: e.source,
          severity: e.severity,
          message: e.message
        }))
      }
    },
    clientState
  };

  return {
    ...reportShape,
    status: 'SAVED',
    markdown: buildEodEvidenceMarkdown(reportShape)
  };
}

export interface EodEvidencePersistence {
  writeJson(pathToWrite: string, content: string): void;
  writeFile(baseDir: string, relPath: string, content: string): string;
}

export const nodeEodPersistence: EodEvidencePersistence = {
  writeJson(_path, content) {
    fs.mkdirSync(path.dirname(_path), { recursive: true });
    fs.writeFileSync(_path, content, 'utf-8');
  },
  writeFile(baseDir, relPath, content) {
    const full = path.join(baseDir, relPath);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf-8');
    return full;
  }
};

export interface FirestoreEodPersister {
  (report: Pick<EodEvidenceReport, 'sessionDate' | 'userId' | 'dashboard' | 'clientState'>): Promise<boolean>;
}

/** Persist a canonical EOD report to local data dir (replace-on-date) and, when a
 *  Firestore callback is provided, copy to user-scoped Firestore. Failures are
 *  recorded, never thrown; a lost Firestore write degrades to PARTIAL, a full local
 *  write failure degrades to FAILED. Same-day regeneration archives the prior version
 *  to baseDir/revisions/ (never destroys the previous revision). */
export async function saveEodEvidenceReport(
  input: EodEvidenceReportInput,
  baseDir: string,
  opts: { persistToFirestore?: FirestoreEodPersister | null } = {}
): Promise<{ status: EodEvidenceStatus; report: EodEvidenceReport; filePath?: string; failures: string[] }> {
  const failures: string[] = [];
  const baseReport = buildEodEvidenceReport(input);

  const safeUser = (input.userId || 'default').replace(/[^a-zA-Z0-9._@-]/g, '_');
  const relJson = `eod_evidence_report_${input.sessionDate}_${safeUser}.json`;
  const relMd = `eod_evidence_report_${input.sessionDate}_${safeUser}.md`;

  let revision = 1;
  const existingJsonPath = path.join(baseDir, relJson);
  if (fs.existsSync(existingJsonPath)) {
    try {
      const prior = JSON.parse(fs.readFileSync(existingJsonPath, 'utf8'));
      revision = (typeof prior.revision === 'number' ? prior.revision : 0) + 1;
      const priorContent = fs.readFileSync(existingJsonPath, 'utf8');
      const revRel = `revisions/${relJson.replace('.json', `_rev_${revision - 1}.json`)}`;
      nodeEodPersistence.writeFile(baseDir, revRel, priorContent);
    } catch (revErr: any) {
      failures.push(`REVISION_ARCHIVE_FAILED:${revErr?.message || 'unknown'}`);
    }
  }

  if (opts.persistToFirestore) {
    try {
      const ok = await opts.persistToFirestore(baseReport);
      if (!ok) failures.push('FIRESTORE_COPY_REJECTED');
    } catch (err: any) {
      failures.push(`FIRESTORE_COPY_FAILED:${err?.message || 'unknown'}`);
    }
  }

  let status: EodEvidenceStatus = failures.length > 0 ? 'PARTIAL' : 'SAVED';

  try {
    const finalReport: EodEvidenceReport = {
      ...baseReport,
      status,
      revision,
      markdown: buildEodEvidenceMarkdown({ ...baseReport, status, revision })
    };
    const jsonPath = nodeEodPersistence.writeFile(baseDir, relJson, JSON.stringify(finalReport, null, 2));
    const mdPath = nodeEodPersistence.writeFile(baseDir, relMd, finalReport.markdown);
    const filePath = `${jsonPath} <> ${mdPath}`;
    return { status, report: finalReport, filePath, failures };
  } catch (err: any) {
    failures.push(`LOCAL_WRITE_FAILED:${err?.message || 'unknown'}`);
    if (failures.length > 0 && status === 'SAVED') status = 'FAILED';
    return { status: 'FAILED', report: { ...baseReport, status: 'FAILED' }, failures };
  }
}

/** ET minutes after close (16:00 ET) beyond which the EOD duty is due. */
export const EOD_DUE_MINUTES = 16 * 60;

/** Decide whether the EOD evidence duty is due for a given ET date. Before 16:00 ET
 *  (or on weekends) the duty is NOT_DUE_YET. Pure and read-only. */
export function getEodDutyStatus(dateMs = Date.now()): EodDutyStatus {
  const minutes = etMinutesOfDay(dateMs);
  const dayOfWeek = new Date(dateMs).getUTCDay();
  const isWeekend = dayOfWeek === 6 || dayOfWeek === 0;
  if (isWeekend || minutes < EOD_DUE_MINUTES) return 'NOT_DUE_YET';
  return 'SAVED';
}

/**
 * Collect the outcomes that belong in an operator's EOD report. The server-owned
 * executor records under SERVER_OWNED_USER_ID (it has no operator context), so an
 * operator-scoped report must union its own rows with the server-owned rows —
 * otherwise server SHADOW evidence is invisible and the trusted counter reads 0.
 * Deduped by outcome id; a matching operator scope is returned as-is.
 */
function collectOutcomesForReport(userId: string): DbEmpiricalOutcome[] {
  const userScoped = getOutcomesFromDb({ userId });
  if (userId === SERVER_OWNED_USER_ID) return userScoped;
  const byId = new Map<string, DbEmpiricalOutcome>();
  for (const o of userScoped) if (o?.id) byId.set(o.id, o);
  for (const o of getOutcomesFromDb({ userId: SERVER_OWNED_USER_ID })) {
    if (o?.id && !byId.has(o.id)) byId.set(o.id, o);
  }
  return [...byId.values()];
}

/** Assemble the canonical report INPUT from server-side authoritative sources. */
export function buildEodEvidenceInput(
  opts: {
    sessionDate: string;
    userId: string;
    clientState?: EodClientState | null;
    outcomesOverride?: readonly (DbEmpiricalOutcome)[];
    regressionErrorsOverride?: RegressionErrorRecord[];
  }
): EodEvidenceReportInput {
  const allOutcomes = (opts.outcomesOverride ?? collectOutcomesForReport(opts.userId)) as unknown as EmpiricalTradeOutcome[];
  const sessionOutcomes = filterOutcomesBySessionDateET(allOutcomes, opts.sessionDate);
  const regressionErrors = opts.regressionErrorsOverride
    ?? filterRegressionErrorsBySessionDateET(getRegressionErrors(500), opts.sessionDate);
  return {
    sessionDate: opts.sessionDate,
    userId: opts.userId,
    outcomes: sessionOutcomes,
    cumulativeOutcomes: allOutcomes,
    regressionErrors,
    clientState: opts.clientState ?? null
  };
}
