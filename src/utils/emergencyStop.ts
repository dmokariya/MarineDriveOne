// src/utils/emergencyStop.ts
// The SINGLE operator-facing EMERGENCY STOP contract. Both desktop and mobile
// call this so behavior is identical everywhere. It does exactly two things:
//   1. STOP TRADING  — engage the server kill switch (blocks new exposure),
//      disarm LIVE, stop the AutoTrader desired state, and cancel open broker
//      orders so nothing new can fill.
//   2. DISCONNECT BROKER — unhook the broker API connection.
// Nothing more: it NEVER squares off / liquidates open positions. Open positions
// are left untouched at the broker for the operator to manage manually.
//
// Closing exposure is a SEPARATE, explicit operator choice exposed as
// `runEmergencyFlattenFlow` (used by the "Leave Safe → Flatten, then stop"
// preset). `runEmergencyStopFlow` never calls it, so an emergency stop can still
// never misfire a liquidation.

import { getTerminalAuthHeaders, getOperatorAuthHeaders } from './authSession';

export interface EmergencyStopResult {
  killSwitch: boolean;
  liveDisarmed: boolean;
  autoTraderStopped: boolean;
  ordersCancelled: number;
  apiUnhooked: boolean;
  errors: string[];
}

const jsonHeaders = (extra: Record<string, string>) => ({ 'Content-Type': 'application/json', ...extra });

export async function runEmergencyStopFlow(reason: string = 'Operator emergency stop'): Promise<EmergencyStopResult> {
  const errors: string[] = [];
  const terminalHeaders = jsonHeaders(getTerminalAuthHeaders());
  let operatorHeaders = terminalHeaders;
  try {
    operatorHeaders = jsonHeaders(await getOperatorAuthHeaders());
  } catch {
    /* fall through: the server will reject with a clear reason if operator auth is required */
  }

  // 1. Server-authoritative halt FIRST (stops all new exposure).
  let killSwitch = false;
  try {
    const r = await fetch('/api/server/kill-switch', {
      method: 'POST',
      headers: operatorHeaders,
      body: JSON.stringify({ active: true, reason, isGlobalMaster: true })
    });
    const d = await r.json().catch(() => null);
    killSwitch = r.ok && (d?.success === undefined ? true : d?.success === true);
    if (!killSwitch) errors.push(`kill-switch failed (HTTP ${r.status})`);
  } catch (e: any) {
    errors.push(`kill-switch error: ${e?.message || e}`);
  }

  // 2. Disarm the expiring LIVE arm so it cannot survive the halt.
  let liveDisarmed = false;
  try {
    const r = await fetch('/api/alpaca/live-arm', { method: 'DELETE', headers: operatorHeaders });
    liveDisarmed = r.ok;
    if (!liveDisarmed) errors.push(`live-arm disarm failed (HTTP ${r.status})`);
  } catch (e: any) {
    errors.push(`live-arm error: ${e?.message || e}`);
  }

  // 3. Stop the desired AutoTrader state (server + local).
  let autoTraderStopped = false;
  try {
    const r = await fetch('/api/autotrader/state', {
      method: 'POST',
      headers: operatorHeaders,
      body: JSON.stringify({ running: false })
    });
    autoTraderStopped = r.ok;
    if (!autoTraderStopped) errors.push(`AutoTrader stop failed (HTTP ${r.status})`);
  } catch (e: any) {
    errors.push(`AutoTrader stop error: ${e?.message || e}`);
  }

  // 4. Cancel open broker orders (stops unintended delayed fills). Risk-reducing
  //    and permitted while disarmed.
  let ordersCancelled = 0;
  try {
    const listRes = await fetch('/api/alpaca/orders?status=open&limit=500', { headers: terminalHeaders });
    const list = await listRes.json().catch(() => null);
    const openOrders: Array<{ id?: unknown }> = Array.isArray(list?.orders) ? list.orders : [];
    for (const o of openOrders) {
      const orderId = String(o?.id ?? '');
      if (!orderId) continue;
      try {
        const c = await fetch('/api/alpaca/cancel', {
          method: 'POST',
          headers: operatorHeaders,
          body: JSON.stringify({ orderId })
        });
        if (c.ok) ordersCancelled++;
      } catch {
        /* continue cancelling the rest */
      }
    }
  } catch {
    /* non-fatal: order cancellation is best-effort */
  }

  // 5. Unhook from broker API connection (disconnects stream and disarms live).
  let apiUnhooked = false;
  try {
    const unhookRes = await fetch('/api/alpaca/unhook', {
      method: 'POST',
      headers: operatorHeaders
    });
    apiUnhooked = unhookRes.ok;
    if (!apiUnhooked) errors.push(`API unhook failed (HTTP ${unhookRes.status})`);
  } catch (e: any) {
    errors.push(`API unhook error: ${e?.message || e}`);
  }

  return { killSwitch, liveDisarmed, autoTraderStopped, ordersCancelled, apiUnhooked, errors };
}

export interface EmergencyFlattenFlowResult {
  ok: boolean;
  submitted: number;
  alreadyFlat: number;
  failed: number;
  results: Array<{ symbol: string; status: string; submittedQuantity: number; reason?: string }>;
  errors: string[];
}

/**
 * Explicit operator choice to CLOSE the LIVE book. Server-owned, reduce-only,
 * broker-bounded and idempotent, so it works with no browser open and can only
 * reduce exposure. This is deliberately NOT part of `runEmergencyStopFlow`:
 * stopping blocks new exposure; flattening closes existing exposure. The caller
 * (the "Leave Safe" preset) decides whether to flatten before stopping.
 */
export async function runEmergencyFlattenFlow(
  reason: string = 'Operator leave-safe flatten'
): Promise<EmergencyFlattenFlowResult> {
  const errors: string[] = [];
  let headers = jsonHeaders(getTerminalAuthHeaders());
  try {
    headers = jsonHeaders(await getOperatorAuthHeaders());
  } catch {
    /* fall through: the server will reject with a clear reason if operator auth is required */
  }

  try {
    const r = await fetch('/api/server/emergency-flatten', {
      method: 'POST',
      headers,
      body: JSON.stringify({ reason })
    });
    const d = await r.json().catch(() => null);
    const results = Array.isArray(d?.results) ? d.results : [];
    const submitted = Number(d?.submitted ?? 0) || 0;
    const alreadyFlat = Number(d?.alreadyFlat ?? 0) || 0;
    const failed = Number(d?.failed ?? 0) || 0;

    if (!r.ok || d?.success === false) {
      errors.push(`flatten failed (HTTP ${r.status})${d?.error ? `: ${d.error}` : ''}`);
    }
    for (const item of results) {
      if (errors.length >= 10) break;
      if (item?.status === 'FAILED') {
        errors.push(`${String(item?.symbol || '?')}: ${String(item?.reason || 'flatten failed')}`);
      }
    }

    return { ok: errors.length === 0 && failed === 0, submitted, alreadyFlat, failed, results, errors };
  } catch (e: any) {
    errors.push(`flatten error: ${e?.message || e}`);
    return { ok: false, submitted: 0, alreadyFlat: 0, failed: 0, results: [], errors };
  }
}
