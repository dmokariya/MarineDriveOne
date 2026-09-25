// src/utils/emergencyStop.ts
// The SINGLE operator-facing EMERGENCY STOP contract. Both desktop and mobile
// call this so behavior is identical everywhere. It does exactly two things:
//   1. STOP TRADING  — engage the server kill switch (blocks new exposure),
//      disarm LIVE, stop the AutoTrader desired state, and cancel open broker
//      orders so nothing new can fill.
//   2. DISCONNECT BROKER — unhook the broker API connection.
// Nothing more: it NEVER squares off / liquidates open positions. Open positions
// are left untouched at the broker for the operator to manage manually.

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
      headers: terminalHeaders,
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
          headers: terminalHeaders,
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
      headers: terminalHeaders
    });
    apiUnhooked = unhookRes.ok;
    if (!apiUnhooked) errors.push(`API unhook failed (HTTP ${unhookRes.status})`);
  } catch (e: any) {
    errors.push(`API unhook error: ${e?.message || e}`);
  }

  return { killSwitch, liveDisarmed, autoTraderStopped, ordersCancelled, apiUnhooked, errors };
}
