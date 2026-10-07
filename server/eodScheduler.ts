// server/eodScheduler.ts
// MD-EOD-SCHED-01: server-side end-of-day recording so the daily archive,
// learning digest and consolidated evidence report are produced WITHOUT a
// browser tab open. Mirrors exactly what POST /api/trade-evidence/eod-snapshot
// does, once per US trading day at ~16:05 ET. Idempotent per ET session
// (persisted marker), unref'd timer, no trading/risk impact.

import { generateEodArchiveSnapshot, SERVER_OWNED_USER_ID } from './tradeEvidenceStore.js';
import { saveEodLearningDigest } from './eodLearningDigest.js';
import { saveEodEvidenceReport, buildEodEvidenceInput } from './eodEvidenceReport.js';
import { getMarineDriveDataDir } from './dataDir.js';
import { readFileJson, writeFileJson } from './durableServerState.js';
import { etDateKey, etMinutesOfDay } from '../src/utils/etClock.js';
import { isUsTradingDay } from '../src/utils/usTradingCalendar.js';

/** Trigger after the 16:00 ET regular-session close. */
export const EOD_TRIGGER_ET_MINUTES = 16 * 60 + 5;
const CHECK_INTERVAL_MS = 5 * 60_000;
const BOOT_DELAY_MS = 60_000;
const MARKER_FILE = 'eod_scheduler_marker.json';

export type EodDueReason = 'DUE' | 'NOT_TRADING_DAY' | 'BEFORE_CLOSE' | 'ALREADY_RECORDED';

/** Pure due-check (no I/O) so the trigger rule is unit-testable. */
export function eodDue(opts: {
  isTradingDay: boolean;
  etMinutes: number;
  alreadyRecorded: boolean;
  triggerEtMinutes?: number;
}): EodDueReason {
  if (!opts.isTradingDay) return 'NOT_TRADING_DAY';
  if (opts.etMinutes < (opts.triggerEtMinutes ?? EOD_TRIGGER_ET_MINUTES)) return 'BEFORE_CLOSE';
  if (opts.alreadyRecorded) return 'ALREADY_RECORDED';
  return 'DUE';
}

let timer: ReturnType<typeof setInterval> | null = null;
let lastResult: {
  sessionDate: string;
  atMs: number;
  trades: number | null;
  netPnlUSD: number | null;
  evidenceStatus: string | null;
} | null = null;

function recordedSession(): string | null {
  const marker = readFileJson<{ lastSessionDate?: string }>(MARKER_FILE);
  return typeof marker?.lastSessionDate === 'string' ? marker.lastSessionDate : null;
}

function markRecorded(sessionDate: string): void {
  writeFileJson(MARKER_FILE, { lastSessionDate: sessionDate, atMs: Date.now() });
}

/**
 * Run the EOD rollup once if it is due for the current ET session. Returns the
 * reason when it does not run. Never throws into the caller/timer.
 */
export async function runEodOnceIfDue(nowMs: number = Date.now()): Promise<{ ran: boolean; sessionDate?: string; reason?: EodDueReason | 'ERROR' }> {
  const sessionDate = etDateKey(nowMs);
  const reason = eodDue({
    isTradingDay: isUsTradingDay(sessionDate),
    etMinutes: etMinutesOfDay(nowMs),
    alreadyRecorded: recordedSession() === sessionDate
  });
  if (reason !== 'DUE') return { ran: false, reason };
  try {
    const archive = generateEodArchiveSnapshot(sessionDate);
    const digest = saveEodLearningDigest(sessionDate);
    const evidence = await saveEodEvidenceReport(
      buildEodEvidenceInput({ sessionDate, userId: SERVER_OWNED_USER_ID }),
      getMarineDriveDataDir()
    );
    markRecorded(sessionDate);
    lastResult = {
      sessionDate,
      atMs: Date.now(),
      trades: typeof archive.totalTrades === 'number' ? archive.totalTrades : null,
      netPnlUSD: typeof archive.netPnlUSD === 'number' ? archive.netPnlUSD : null,
      evidenceStatus: evidence.status ?? null
    };
    console.log(`[EodScheduler] EOD recorded for ${sessionDate}: trades=${lastResult.trades ?? 'n/a'} net=${lastResult.netPnlUSD ?? 'n/a'} digest=${digest.report ? 'ok' : 'n/a'} evidence=${lastResult.evidenceStatus ?? 'n/a'}`);
    return { ran: true, sessionDate };
  } catch (err: unknown) {
    // Do NOT mark recorded — retry on the next tick.
    console.error('[EodScheduler] EOD recording failed:', err instanceof Error ? err.message : String(err));
    return { ran: false, reason: 'ERROR' };
  }
}

export function startEodScheduler(): void {
  if (timer) return;
  timer = setInterval(() => { void runEodOnceIfDue().catch(() => undefined); }, CHECK_INTERVAL_MS);
  if (typeof (timer as { unref?: () => void }).unref === 'function') (timer as { unref: () => void }).unref();
  const boot = setTimeout(() => { void runEodOnceIfDue().catch(() => undefined); }, BOOT_DELAY_MS);
  if (typeof boot.unref === 'function') boot.unref();
  console.log('[EodScheduler] Started (16:05 ET check, 5-min cadence, US trading days only).');
}

export function stopEodScheduler(): void {
  if (timer) { clearInterval(timer); timer = null; }
}

export function getEodSchedulerStatus(): { running: boolean; lastResult: typeof lastResult } {
  return { running: timer !== null, lastResult };
}

export function resetEodSchedulerMarkerForTests(): void {
  writeFileJson(MARKER_FILE, { lastSessionDate: null, atMs: 0 });
}
