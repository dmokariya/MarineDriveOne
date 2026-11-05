// server/alpacaProviderProtection.ts
// Alpaca-native equity protection (S4). The AutoTrader is the primary exit
// decision-maker; this provider OCO is the broker-held failover floor that keeps
// working when no browser, no server cycle and no brain is available.
//
// Alpaca advanced OCO/bracket order classes are not supported for options, so OCC
// options are explicitly SERVER_MANAGED (server/liveExitMonitor.ts).
//
// INVARIANTS
//   1. At most ONE live protection order per symbol. Any superseded, stray or
//      recorded protection order is cancelled BEFORE a replacement is created.
//   2. A terminal provider order (canceled/expired/rejected/filled) is never
//      treated as protection, and never suppresses a replacement.
//   3. Protection quantity is bounded by the broker's VERIFIED remaining
//      exposure — it can never over-protect or reverse a position.
//   4. An ambiguous placement stays UNKNOWN and is resolved by read-back, never
//      by a blind second submit.

import crypto from 'node:crypto';
import { getAlpacaServerAdapter } from './adapters/alpacaAdapter.js';
import { loadLivePositions } from './livePositionStore.js';
import { loadDurableJson, saveDurableJson, type DurableDocRef } from './durableServerState.js';
import { parseOCCSymbol } from '../src/utils/occOptionParser.js';

export type ProtectionState = 'PROTECTED' | 'UNPROTECTED' | 'UNKNOWN' | 'SERVER_MANAGED_OPTION' | 'FLAT';

export interface ProtectionRecord {
  symbol: string;
  state: ProtectionState;
  clientOrderId: string | null;
  providerOrderId: string | null;
  qty: number;
  stop: number | null;
  target: number | null;
  updatedAtMs: number;
  /**
   * Re-placement counter for the same (symbol, qty, stop, target) shape. A
   * canceled/expired provider order cannot be reused, so a replacement must
   * carry a NEW deterministic id. Keeping the counter in the record preserves
   * determinism: the same shape + attempt always produces the same id, so a
   * duplicate delivery still collapses onto one order.
   */
  attempt: number;
  detail?: string;
}

const REF: DurableDocRef = {
  collection: 'marinedrive_server_state',
  docId: 'alpaca_provider_protection',
  fileName: 'alpaca_provider_protection.json'
};

/** Every MarineDrive protection order carries this prefix in its client_order_id. */
const PROTECTION_ID_PREFIX = 'md-oco-';
/** Provider statuses that mean "this order is no longer working protection". */
const TERMINAL_STATUSES = new Set(['canceled', 'cancelled', 'expired', 'rejected', 'filled', 'replaced', 'pending_cancel']);

const MAX_RECORDS = 200;
/** Bounded working-order scan; protection must never scan an unbounded order book. */
const MAX_OPEN_ORDERS_SCANNED = 500;

function protectionClientOrderId(symbol: string, qty: number, stop: number, target: number, attempt: number): string {
  return (
    PROTECTION_ID_PREFIX +
    crypto.createHash('sha256').update([symbol, qty, stop, target, attempt].join('|')).digest('hex').slice(0, 24)
  );
}

async function read(): Promise<ProtectionRecord[]> {
  const parsed = await loadDurableJson<{ records?: ProtectionRecord[] }>(REF);
  if (!Array.isArray(parsed?.records)) return [];
  return parsed.records.slice(0, MAX_RECORDS).map((r) => ({ ...r, attempt: Number.isFinite(Number(r.attempt)) ? Number(r.attempt) : 0 }));
}

async function write(records: ProtectionRecord[]): Promise<void> {
  await saveDurableJson(REF, { records: records.slice(0, MAX_RECORDS), updatedAtMs: Date.now() });
}

export async function getProtectionRecords(): Promise<ProtectionRecord[]> {
  return read();
}

function isLiveProtectionOrder(order: any): boolean {
  return String(order?.client_order_id || '').startsWith(PROTECTION_ID_PREFIX);
}

function isWorking(order: any): boolean {
  return !!order && !TERMINAL_STATUSES.has(String(order?.status || '').toLowerCase());
}

/**
 * Cancel every MarineDrive protection order for a symbol except `keepOrderId`.
 * This is what makes simultaneous / repeated / two-instance protection converge
 * to exactly one working order instead of stacking conflicting ones.
 */
async function cancelSupersededProtection(
  adapter: ReturnType<typeof getAlpacaServerAdapter>,
  symbol: string,
  keepOrderId: string | null,
  alsoCancel: { providerOrderId: string | null; clientOrderId: string | null }
): Promise<string[]> {
  const cancelled: string[] = [];
  const seen = new Set<string>();

  // (a) The order this server recorded previously, if it is not the keeper.
  const recordedId = alsoCancel.providerOrderId;
  if (recordedId && recordedId !== keepOrderId && !seen.has(recordedId)) {
    seen.add(recordedId);
    try {
      await adapter.cancelOrder(recordedId);
      cancelled.push(recordedId);
    } catch {
      // Already terminal at the broker (canceled/expired/filled) — nothing to do.
    }
  }

  // (b) Any other working MarineDrive protection order the broker still holds.
  //     Repeated cancel is safe and idempotent; a lost response is settled here.
  let openOrders: any[] = [];
  try {
    openOrders = (await adapter.getOrders('open', MAX_OPEN_ORDERS_SCANNED)) as any[];
  } catch {
    return cancelled;
  }
  for (const order of openOrders) {
    if (String(order?.symbol || '').toUpperCase() !== symbol) continue;
    if (!isLiveProtectionOrder(order)) continue;
    const id = String(order?.id ?? '');
    if (!id || id === keepOrderId || seen.has(id)) continue;
    seen.add(id);
    try {
      await adapter.cancelOrder(id);
      cancelled.push(id);
    } catch {
      // Terminal already; converge on the read-back below.
    }
  }
  return cancelled;
}

export async function reconcileAlpacaProviderProtection(nowMs = Date.now()): Promise<ProtectionRecord[]> {
  const adapter = getAlpacaServerAdapter();
  if (!adapter.hasCredentials()) return read();

  // Shared-account guard: provider protection may only be placed on positions
  // this app provably opened. EXTERNAL rows are display-only.
  const metas = (await loadLivePositions()).filter((p) => p.ownership === 'MD');

  // Broker is truth for both exposure size and DIRECTION. Metadata direction is
  // only a hint: protection/exit side must match the signed broker position or
  // an exit could become new exposure.
  let broker: any[] = [];
  try {
    broker = (await adapter.getPositions()) as any[];
  } catch {
    // Broker truth unavailable: preserve the prior protection record rather than
    // cancelling working protection on a transient read failure.
    return read();
  }
  const held = new Map<string, { qty: number; side: 'BUY' | 'SELL' }>();
  for (const p of broker) {
    const qty = Number(p?.qty ?? 0);
    if (Number.isFinite(qty) && qty !== 0) {
      held.set(String(p.symbol || '').toUpperCase(), { qty: Math.abs(qty), side: qty > 0 ? 'BUY' : 'SELL' });
    }
  }

  const previous = new Map((await read()).map((r) => [r.symbol, r]));
  const managedSymbols = new Set(metas.map((p) => p.symbol.toUpperCase()));
  // Cancel protection that belongs to a position no longer provably ours. This
  // is the upgrade/ownership-loss path: an external position must not retain a
  // MarineDrive OCO or server exit level.
  for (const [symbol, old] of previous) {
    if (managedSymbols.has(symbol)) continue;
    if (!old.providerOrderId && !old.clientOrderId) continue;
    await cancelSupersededProtection(adapter, symbol, null, {
      providerOrderId: old.providerOrderId,
      clientOrderId: old.clientOrderId
    });
  }
  const next: ProtectionRecord[] = [];

  for (const p of metas) {
    const symbol = p.symbol.toUpperCase();
    const brokerHeld = held.get(symbol);
    // Never protect more than the broker has actually verified as held.
    const qty = Math.min(p.quantity, brokerHeld?.qty ?? 0);

    if (qty <= 0) {
      // Broker is flat for this symbol: leave no protection behind.
      if (p.symbol) {
        await cancelSupersededProtection(adapter, symbol, null, {
          providerOrderId: previous.get(symbol)?.providerOrderId ?? null,
          clientOrderId: previous.get(symbol)?.clientOrderId ?? null
        });
      }
      next.push({ symbol, state: 'FLAT', clientOrderId: null, providerOrderId: null, qty: 0, stop: p.stopLossPrice, target: p.targetPrice, updatedAtMs: nowMs, attempt: previous.get(symbol)?.attempt ?? 0 });
      continue;
    }

    if (parseOCCSymbol(symbol).isValid) {
      next.push({
        symbol,
        state: 'SERVER_MANAGED_OPTION',
        clientOrderId: null,
        providerOrderId: null,
        qty,
        stop: p.stopLossPrice,
        target: p.targetPrice,
        updatedAtMs: nowMs,
        attempt: previous.get(symbol)?.attempt ?? 0,
        detail: 'Alpaca options do not support OCO/bracket order_class; the server exit monitor manages these.'
      });
      continue;
    }

    if (!(Number(p.stopLossPrice) > 0) || !(Number(p.targetPrice) > 0)) {
      next.push({ symbol, state: 'UNPROTECTED', clientOrderId: null, providerOrderId: null, qty, stop: p.stopLossPrice, target: p.targetPrice, updatedAtMs: nowMs, attempt: previous.get(symbol)?.attempt ?? 0, detail: 'Stop/target unavailable.' });
      continue;
    }

    const stop = Number(p.stopLossPrice);
    const target = Number(p.targetPrice);
    const side = (brokerHeld?.side ?? p.direction) === 'BUY' ? 'sell' : 'buy';
    const old = previous.get(symbol);

    // 1. Is our own deterministic protection already live for this exact shape?
    //    Try the recorded attempt first, then the next one: a canceled/expired
    //    order cannot be reused, so a terminal predecessor forces a new attempt
    //    number rather than a broker duplicate-id rejection.
    let clientOrderId = '';
    let existing: any = null;
    const candidates = [old?.attempt ?? 0, (old?.attempt ?? 0) + 1];
    for (const attempt of candidates) {
      const candidateId = protectionClientOrderId(symbol, qty, stop, target, attempt);
      let found: any = null;
      try {
        found = await adapter.getOrderByClientOrderId(candidateId);
      } catch {
        found = null;
      }
      if (isWorking(found) && found?.id) {
        clientOrderId = candidateId;
        existing = found;
        break;
      }
    }
    const attempt = clientOrderId === '' ? (old?.attempt ?? 0) + 1 : (old?.attempt ?? 0);
    if (clientOrderId === '') clientOrderId = protectionClientOrderId(symbol, qty, stop, target, attempt);
    const protectedRecord = (state: ProtectionState, providerOrderId: string | null, detail?: string): ProtectionRecord => ({
      symbol,
      state,
      clientOrderId,
      providerOrderId,
      qty,
      stop,
      target,
      updatedAtMs: nowMs,
      attempt,
      detail
    });
    if (isWorking(existing) && existing?.id) {
      // Remove any OTHER working protection for this symbol (quantity
      // transition, stop/target change, or a previous instance's stray order).
      await cancelSupersededProtection(adapter, symbol, String(existing.id), {
        providerOrderId: old?.providerOrderId ?? null,
        clientOrderId: old?.clientOrderId ?? null
      });
      next.push({ symbol, state: 'PROTECTED', clientOrderId, providerOrderId: String(existing.id), qty, stop, target, updatedAtMs: nowMs, attempt });
      continue;
    }

    // 2. An unresolved ambiguous placement for the SAME shape: never blind-retry.
    //    The attempt counter is NOT bumped here — a second submit for an order the
    //    provider may already hold is exactly the duplication we must avoid. The
    //    next cycle resolves it by read-back only.
    if (old?.state === 'UNKNOWN' && old.qty === qty && old.stop === stop && old.target === target) {
      let recovered: any = null;
      try {
        recovered = await adapter.getOrderByClientOrderId(clientOrderId);
      } catch {
        recovered = null;
      }
      if (isWorking(recovered) && recovered?.id) {
        next.push({ symbol, state: 'PROTECTED', clientOrderId, providerOrderId: String(recovered.id), qty, stop, target, updatedAtMs: nowMs, attempt, detail: 'Recovered after an ambiguous placement.' });
      } else {
        next.push({ ...old, qty, stop, target, updatedAtMs: nowMs, detail: 'Ambiguous placement remains unresolved; no blind retry.' });
      }
      continue;
    }

    // 3. Replace: cancel the superseded/stray protection BEFORE creating the new
    //    one, so a quantity or level transition can never leave two conflicting
    //    working orders.
    const superseded = await cancelSupersededProtection(adapter, symbol, null, {
      providerOrderId: old?.providerOrderId ?? null,
      clientOrderId: old?.clientOrderId ?? null
    });

    try {
      const order = await adapter.placeOrder({
        symbol,
        qty,
        side,
        type: 'limit',
        time_in_force: 'gtc',
        limit_price: target,
        order_class: 'oco',
        take_profit: { limit_price: target },
        stop_loss: { stop_price: stop },
        client_order_id: clientOrderId
      });
      const readback = await adapter.getOrderByClientOrderId(clientOrderId).catch(() => null);
      if (isWorking(readback) && readback?.id) {
        next.push({ symbol, state: 'PROTECTED', clientOrderId, providerOrderId: String(readback.id), qty, stop, target, updatedAtMs: nowMs, attempt });
      } else {
        // The provider acknowledged but the read-back is not (yet) working. Record
        // UNKNOWN with the provider id so the next cycle resolves it by read-back
        // instead of stacking a second order.
        next.push({
          symbol,
          state: 'UNKNOWN',
          clientOrderId,
          providerOrderId: String(order?.id || '') || null,
          qty,
          stop,
          target,
          updatedAtMs: nowMs,
          attempt,
          detail: `Placement acknowledged but read-back not confirmed${superseded.length ? ` (replaced ${superseded.join(',')})` : ''}.`
        });
      }
    } catch (e) {
      const recovered = await adapter.getOrderByClientOrderId(clientOrderId).catch(() => null);
      if (isWorking(recovered) && recovered?.id) {
        next.push({ symbol, state: 'PROTECTED', clientOrderId, providerOrderId: String(recovered.id), qty, stop, target, updatedAtMs: nowMs, attempt, detail: 'Recovered after an ambiguous placement.' });
      } else {
        next.push({
          symbol,
          state: 'UNKNOWN',
          clientOrderId,
          providerOrderId: null,
          qty,
          stop,
          target,
          updatedAtMs: nowMs,
          attempt,
          detail: `Placement outcome ambiguous; no blind retry. ${e instanceof Error ? e.message : String(e)}`
        });
      }
    }
  }

  await write(next);
  return next;
}
