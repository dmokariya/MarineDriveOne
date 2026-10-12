// server/auditLog.ts
// Fire-and-forget operator/security audit trail. Writes to the bounded
// data/system_audit_logs.json (via dataFileLogger). It must NEVER throw into or
// delay the caller (execution independence): all failures are swallowed.

import { recordAuditLogToFile } from './dataFileLogger.js';

export function auditEvent(
  type: string,
  message: string,
  opts?: { symbol?: string; tradingMode?: 'SHADOW' | 'LIVE' }
): void {
  try {
    recordAuditLogToFile({
      timestamp: new Date().toISOString(),
      type,
      message,
      symbol: opts?.symbol,
      tradingMode: opts?.tradingMode
    });
  } catch {
    /* audit is observability only; never affects trading/execution */
  }
}
