import { getEvidenceStorageCounts, getOutcomesFromDb, getLearningEvidenceWindow } from './tradeEvidenceStore.js';
import { isTrustedLearningOutcome } from '../src/utils/shadowEvidence.js';
import type { EmpiricalTradeOutcome } from '../src/utils/probabilityCalibrator.js';
import { etDateKey } from '../src/utils/etClock.js';

export function buildEvidenceWindowDiagnostics(
  rows: readonly EmpiricalTradeOutcome[], stored: { totalRows: number; executionVerifiedRows: number } | null
) {
  const scanned = rows.slice(0, 1000);
  const trusted = scanned.filter(isTrustedLearningOutcome);
  const verified = scanned.filter((o) => o.isExecutionVerified === true || o.isExecutionVerified === 1).length;
  const strategies = new Set(trusted.map((o) => o.strategyVersion));
  const sessions = new Set(trusted.map((o) => etDateKey(o.timestampMs)));
  return {
    available: stored !== null, windowLimit: 1000, scannedRows: scanned.length,
    storedRows: stored?.totalRows ?? null, storedExecutionVerifiedRows: stored?.executionVerifiedRows ?? null,
    scannedExecutionVerifiedRows: verified, canonicalTrustedInWindow: trusted.length,
    excludedInWindow: scanned.length - trusted.length,
    rowsOutsideWindow: stored ? Math.max(0, stored.totalRows - scanned.length) : null,
    executionVerifiedOutsideWindow: stored ? Math.max(0, stored.executionVerifiedRows - verified) : null,
    canonicalTrustOutsideWindow: 'NOT_SCANNED',
    trustedStrategyCount: strategies.size, trustedSessionCount: sessions.size,
    oldestTrustedTimestampMs: trusted.length ? Math.min(...trusted.map((o) => o.timestampMs)) : null,
    researchOnly: true, mayAlterTrading: false
  };
}

export function readEvidenceWindowDiagnostics() {
  const started = Date.now();
  const report = buildEvidenceWindowDiagnostics(getOutcomesFromDb({ limit: 1000 }) as EmpiricalTradeOutcome[], getEvidenceStorageCounts());
  return { ...report, measuredReadMs: Date.now() - started };
}

/**
 * W8 diagnostic: measures the bounded REPRESENTATIVE window actually used by the
 * research/reporting consumers (newest rows + older canonically-trusted rows), so
 * displacement of older trusted evidence is observable rather than assumed.
 */
export function readRepresentativeWindowDiagnostics() {
  const window = getLearningEvidenceWindow();
  const isTrusted = (o: unknown) => isTrustedLearningOutcome(o as Parameters<typeof isTrustedLearningOutcome>[0]);
  const trusted = window.rows.filter(isTrusted);
  // Displacement measure: the same canonical gate over the latest-1000 window the
  // representative window replaced. displacedTrustedRecovered > 0 proves older
  // trusted samples were being crowded out by the recent (unverified) tail.
  const latestTrusted = getOutcomesFromDb({ limit: 1000 }).filter(isTrusted).length;
  const stored = getEvidenceStorageCounts();
  // Verification-rate observability: an abnormally high/low share of records
  // marked execution-verified is a signal to inspect the gate (never a decision).
  const verified = window.rows.filter((o) => (o as { isExecutionVerified?: unknown }).isExecutionVerified === true || (o as { isExecutionVerified?: unknown }).isExecutionVerified === 1).length;
  return {
    windowStrategy: 'NEWEST_PLUS_OLDER_TRUSTED',
    newestRows: window.newestRows,
    olderTrustedRows: window.olderTrustedRows,
    pagesScanned: window.pagesScanned,
    scannedRows: window.scannedRows,
    capped: window.capped,
    measuredReadMs: window.measuredReadMs,
    canonicalTrustedInWindow: trusted.length,
    latestWindowTrusted: latestTrusted,
    displacedTrustedRecovered: Math.max(0, trusted.length - latestTrusted),
    executionVerifiedInWindow: verified,
    verificationRatePct: window.rows.length ? +(100 * verified / window.rows.length).toFixed(1) : 0,
    storedRows: stored?.totalRows ?? null,
    researchOnly: true,
    mayAlterTrading: false
  };
}
