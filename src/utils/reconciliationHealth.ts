import type { ReconciliationReport } from './brokerReconciliation.js';
export const RECONCILIATION_MAX_AGE_MS = 45_000;
export function reconciliationAllowsLive(report: ReconciliationReport | null, now = Date.now()) {
  return !!report && report.isReconciliationClean && report.tradingAllowed &&
    report.lastReconciledMs > 0 && report.lastReconciledMs <= now &&
    now - report.lastReconciledMs <= RECONCILIATION_MAX_AGE_MS;
}
export function failedReconciliation(): ReconciliationReport {
  return { lastReconciledMs: 0, isReconciliationClean: false, tradingAllowed: false,
    discrepancies: [], brokerPositionsCount: 0, localPositionsCount: 0, brokerOpenOrdersCount: 0,
    unconfirmedFillsCount: 0, brokerAvailableCashINR: 0, summary: 'UNKNOWN — broker reconciliation failed; Live entries paused.' };
}
export async function readReconciliationResponse(res: Response) {
  // Never include HTML/error bodies in logs: they can contain proxy/session information.
  if (!res.ok) throw new Error(`Reconciliation HTTP ${res.status}`);
  if (!res.headers.get('content-type')?.includes('application/json')) throw new Error('Reconciliation returned non-JSON; check deployed API routing');
  const data = await res.json();
  if (data.success !== true || !Array.isArray(data.positions) || !Array.isArray(data.orders)) {
    throw new Error('Reconciliation payload is incomplete');
  }
  return data;
}
