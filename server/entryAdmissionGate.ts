// server/entryAdmissionGate.ts
// ONE authoritative admission gate for every AUTOMATIC entry arm (server SHADOW
// executor, direct /api/autotrader/cycle, and the browser AUTO loop via its
// server-side kill latch). It composes the existing server risk admission
// (kill switch / daily loss / consecutive loss) with the server-authoritative
// AutoTrader desired state — it does NOT re-implement those checks.
//
// It NEVER blocks exits, reconciliation, cancellation, or risk-reducing orders:
// a halt must always be able to flatten exposure. Only NEW automatic entries are
// gated. Manual orders keep their own (existing) order-route admission.

import { evaluateServerRiskAdmission } from './riskEnforcement.js';
import { getAutoTraderStatus } from './autoTraderState.js';

export type AutomaticEntryScope = 'AUTO_SHADOW' | 'AUTO_LIVE';

export type AutomaticEntryAdmissionCode =
  | 'ADMITTED'
  | 'KILL_SWITCH_ACTIVE'
  | 'DAILY_LOSS_LIMIT'
  | 'CONSECUTIVE_LOSS_LIMIT'
  | 'AUTOTRADER_STOPPED'
  | 'MODE_MISMATCH';

export interface AutomaticEntryAdmission {
  allowed: boolean;
  code: AutomaticEntryAdmissionCode;
  reason: string;
}

const SCOPE_MODE: Record<AutomaticEntryScope, 'SHADOW' | 'LIVE'> = {
  AUTO_SHADOW: 'SHADOW',
  AUTO_LIVE: 'LIVE'
};

/**
 * Kill-latch probe usable by routes/UI. Latched means new exposure is blocked
 * until an explicit authorized reset; it does not mean exits are blocked.
 */
export function getKillLatchState(userId?: string): { latched: boolean; reason: string } {
  const risk = evaluateServerRiskAdmission({ userId: userId || 'default_user', isRiskReducing: false });
  return { latched: risk.code === 'KILL_SWITCH', reason: risk.reason };
}

/**
 * The single automatic-entry admission decision. Every AUTO entry arm must call
 * this before creating an order/SHADOW position. Returns a labelled block reason
 * so diagnostics can show exactly which gate fired.
 */
export function evaluateAutomaticEntryAdmission(input: {
  scope: AutomaticEntryScope;
  userId?: string;
  nowMs?: number;
}): AutomaticEntryAdmission {
  const risk = evaluateServerRiskAdmission({
    userId: input.userId || 'default_user',
    isRiskReducing: false,
    mode: SCOPE_MODE[input.scope]
  });
  if (!risk.allowed) {
    const code: AutomaticEntryAdmissionCode =
      risk.code === 'KILL_SWITCH' ? 'KILL_SWITCH_ACTIVE'
        : risk.code === 'DAILY_LOSS' ? 'DAILY_LOSS_LIMIT'
          : 'CONSECUTIVE_LOSS_LIMIT';
    return { allowed: false, code, reason: risk.reason };
  }

  const status = getAutoTraderStatus(input.nowMs);
  if (!status.desiredRunning) {
    return {
      allowed: false,
      code: 'AUTOTRADER_STOPPED',
      reason: 'AutoTrader desired state is STOPPED; automatic entries are blocked (exits/reconciliation continue).'
    };
  }

  const required = SCOPE_MODE[input.scope];
  if (status.effectiveMode !== required) {
    return {
      allowed: false,
      code: 'MODE_MISMATCH',
      reason: `Automatic ${required} entry blocked: effective mode is ${status.effectiveMode}.`
    };
  }

  return { allowed: true, code: 'ADMITTED', reason: 'Automatic entry admission passed.' };
}
