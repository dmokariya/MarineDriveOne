// server/liveExitMonitor.ts
// Server-owned LIVE protection/exit management, independent of browser and entry
// arming. Metadata survives accepted and partial exits until broker-confirmed flat.

import { getAlpacaServerAdapter } from './adapters/alpacaAdapter.js';
import { fetchServerQuotes } from './serverQuoteProvider.js';
import { loadLivePositions, removeLivePositionMeta } from './livePositionStore.js';
import { notify } from './alertPipeline.js';
import { reconcileAlpacaProviderProtection } from './alpacaProviderProtection.js';
import { submitReduceOnlyExit, type LiveOrderAdapter } from './serverLiveExecution.js';

export interface LiveExitMonitorResult {
  evaluated: number;
  breaches: number;
  alerted: boolean;
  placed: number;
  /** True only when automatic server-side placement is enabled by env. */
  placementImplemented: boolean;
  errors?: string[];
}

let inFlight = false;
let lastAlertKey = '';
let lastAlertAtMs = 0;
const ALERT_DEDUPE_MS = 5 * 60_000;
const PER_SYMBOL_EXIT_COOLDOWN_MS = 60_000;
const lastExitAtMs = new Map<string, number>();

// Read-only observability of the server-side LIVE exit monitor itself (surfaced
// by /api/operations/runtime). Never affects the monitor's behavior.
let lastCycleAtMs: number | null = null;
let lastCycleResult: LiveExitMonitorResult | null = null;

/** Truthful server-side LIVE exit monitor status (read-only). */
export function getLiveExitMonitorStatus(): {
  placementEnabled: boolean;
  placementImplemented: boolean;
  lastCycleAtMs: number | null;
  lastResult: LiveExitMonitorResult | null;
} {
  return {
    placementEnabled: isServerLiveExitPlacementEnabled(),
    placementImplemented: isServerLiveExitPlacementImplemented(),
    lastCycleAtMs,
    lastResult: lastCycleResult
  };
}

/**
 * Automatic server-side LIVE MANAGEMENT is ON by default.
 *
 * The end state is server-owned management: existing exposure stays protected and
 * exitable with no browser attached, and management authority is INDEPENDENT of
 * the LIVE entry arm. Set `ALPACA_SERVER_LIVE_EXITS=false` to fall back to
 * observability-only (the legacy env name is kept so existing deployments and
 * docs keep working; only the default is inverted).
 */
export function isServerLiveExitPlacementEnabled(): boolean {
  return String(process.env.ALPACA_SERVER_LIVE_EXITS ?? 'true').toLowerCase() !== 'false';
}

export async function runLiveExitMonitorCycle(nowMs: number = Date.now()): Promise<LiveExitMonitorResult> {
  const placementEnabled = isServerLiveExitPlacementEnabled();
  const idle: LiveExitMonitorResult = { evaluated: 0, breaches: 0, alerted: false, placed: 0, placementImplemented: placementEnabled };
  if (inFlight) return idle;
  inFlight = true;
  try {
    // S4: MANAGEMENT (protection/reduce-only exit) authority is INDEPENDENT of the
    // ENTRY arm. An expired/never-armed/stopped LIVE arm controls NEW exposure
    // only and must never strand existing exposure, so this path runs whenever the
    // server has real broker credentials — it is not gated on arm, AutoTrader
    // running state, browser presence, or the Brain.
    const adapter = getAlpacaServerAdapter();
    // Live only: paper is not real capital and SHADOW has no broker position.
    if (!adapter.hasCredentials() || adapter.isPaper) return idle;

    // Shared-account guard: only metadata this app provably opened may be
    // managed. EXTERNAL rows are broker truth for display, never our book.
    const positions = (await loadLivePositions()).filter((p) => p.ownership === 'MD');
    if (positions.length === 0) return idle;
    // Ensure broker-held protection exists before relying on the server monitor.
    // Equity OCO protection is provider-native; options remain server-managed because Alpaca does not support OCO/bracket for options.
    const protection = await reconcileAlpacaProviderProtection(nowMs).catch(() => []);
    const protectionBySymbol = new Map<string, Awaited<ReturnType<typeof reconcileAlpacaProviderProtection>>[number]>();
    for (const item of protection) protectionBySymbol.set(item.symbol, item);

    const bundle = await fetchServerQuotes(positions.map((p) => p.symbol));
    let breaches = 0;
    let placed = 0;
    const errors: string[] = [];
    const hit: string[] = [];
    // Cache broker truth once per cycle (dedupe + flat checks). The SIGNED broker
    // quantity determines the exit side and bound — metadata direction is only a
    // hint, so a stale browser/server row can never turn an exit into new exposure.
    let brokerQtyBySymbol: Map<string, number> | null = null;
    let brokerReadFailed = false;
    let openOrderSymbols: Set<string> | null = null;

    for (const p of positions) {
      // Only a successful broker snapshot can settle closure. Order acceptance,
      // partial fills and failed reads must retain management metadata.
      try {
        if (brokerReadFailed) throw new Error('Broker position snapshot unavailable');
        if (brokerQtyBySymbol === null) {
          const bp = await adapter.getPositions();
          if (!Array.isArray(bp)) throw new Error('Invalid broker positions response');
          const observed = new Map<string, number>();
          for (const x of bp) {
            const qty = Number(x?.qty);
            if (!Number.isFinite(qty)) throw new Error('Invalid broker position quantity');
            if (qty !== 0) observed.set(String(x.symbol || '').toUpperCase(), qty);
          }
          brokerQtyBySymbol = observed;
        }
        if (!brokerQtyBySymbol.has(p.symbol.toUpperCase())) {
          await removeLivePositionMeta(p.symbol);
          continue;
        }
      } catch (error) {
        brokerReadFailed = true;
        if (errors.length < 20) errors.push(`${p.symbol}: broker closure unknown: ${String(error)}`);
        continue;
      }
      const q = bundle.quotes[p.symbol] ?? bundle.quotes[p.symbol.toUpperCase()];
      const price = Number(q?.lastPrice);
      if (!Number.isFinite(price) || price <= 0 || q?.source !== 'ALPACA_LIVE') continue;
      const hitStop = p.stopLossPrice !== null && (p.direction === 'BUY' ? price <= p.stopLossPrice : price >= p.stopLossPrice);
      const hitTarget = p.targetPrice !== null && (p.direction === 'BUY' ? price >= p.targetPrice : price <= p.targetPrice);
      if (!hitStop && !hitTarget) continue;

      breaches += 1;
      hit.push(`${p.symbol}(${hitStop ? 'STOP' : 'TARGET'})`);

      const providerProtection = protectionBySymbol.get(p.symbol.toUpperCase());
      // A confirmed Alpaca OCO already owns this exact stop/target breach. Do not race it with a second market exit.
      if (providerProtection?.state === 'PROTECTED') continue;
      if (!placementEnabled) continue;

      // Automatic placement guards: cooldown, no working order, position held.
      const last = lastExitAtMs.get(p.symbol) ?? 0;
      if (nowMs - last < PER_SYMBOL_EXIT_COOLDOWN_MS) continue;
      try {
        if (openOrderSymbols === null) {
          const openOrders = await adapter.getOrders('open', 100);
          if (!Array.isArray(openOrders)) throw new Error('Invalid broker orders response');
          openOrderSymbols = new Set((openOrders as any[]).map((o) => String(o.symbol || '').toUpperCase()));
        }
        if (openOrderSymbols.has(p.symbol.toUpperCase())) continue;
        const brokerQty = brokerQtyBySymbol.get(p.symbol.toUpperCase());
        if (brokerQty === undefined || brokerQty === 0) { continue; } // already flat

        // Dedicated server-owned reduce-only exit with deterministic economic
        // identity (idempotent across retries/two instances/stale owners).
        // Side comes from the SIGNED broker position, never from stored metadata.
        const submit = await submitReduceOnlyExit(adapter as unknown as LiveOrderAdapter, {
          symbol: p.symbol,
          positionSide: brokerQty > 0 ? 'BUY' : 'SELL',
          desiredQuantity: Number(p.quantity) || 0,
          sessionKey: `${p.symbol}|${p.direction}|${p.openedAtMs}`,
          knownBrokerQuantity: Math.abs(brokerQty)
        });
        if (submit.status === 'ACCEPTED' || submit.status === 'ALREADY_SUBMITTED') {
          lastExitAtMs.set(p.symbol, nowMs);
          if (submit.status === 'ACCEPTED') {
            placed += 1;
            notify({
              severity: 'WARNING',
              component: 'AUTOTRADER',
              eventCode: 'SERVER_LIVE_EXIT_PLACED',
              title: 'Server placed a LIVE exit',
              whatHappened: `Server placed a reduce-only market ${submit.submittedQuantity} for ${p.symbol} after a ${hitStop ? 'STOP' : 'TARGET'} breach.`,
              impact: 'A real closing order was submitted on the live account.',
              automaticActionTaken: 'Reduce-only market exit submitted.',
              humanActionRequired: 'Verify the fill and the resulting flat position.',
              suggestedFix: 'None'
            });
          }
        } else {
          // SUBMISSION_UNCERTAIN / REJECTED: keep monitoring, do not blind-retry.
          if (errors.length < 20) errors.push(`${p.symbol}: ${submit.status}: ${submit.reason || 'exit pending'}`);
        }
      } catch (error) {
        if (errors.length < 20) errors.push(`${p.symbol}: exit not settled: ${String(error)}`);
      }
    }

    // Never replace the management set with submitted orders removed. Each row
    // is removed above only after broker-confirmed flatness, including SERVER rows.

    if (breaches > 0) {
      const key = hit.join(',');
      if (key !== lastAlertKey || nowMs - lastAlertAtMs > ALERT_DEDUPE_MS) {
        lastAlertKey = key;
        lastAlertAtMs = nowMs;
        notify({
          severity: 'WARNING',
          component: 'AUTOTRADER',
          eventCode: 'SERVER_LIVE_EXIT_BREACH',
          title: 'LIVE exit level breached (no browser)',
          whatHappened: `Server observed ${breaches} LIVE position(s) past stop/target: ${hit.join(', ')}.`,
          impact: placementEnabled
            ? `Server auto-exit is ENABLED; ${placed} order(s) placed this cycle.`
            : 'Server-side LIVE auto-exit is DISABLED; the position may be unprotected while no browser is managing it.',
          automaticActionTaken: placementEnabled ? `${placed} reduce-only exit(s) submitted.` : 'Alert raised (observability only).',
          humanActionRequired: placementEnabled ? 'Verify fills.' : 'Exit the position manually, or keep a browser tab open.',
          suggestedFix: placementEnabled ? 'None' : 'Enable ALPACA_SERVER_LIVE_EXITS=true after a dedicated test.'
        });
      }
    }
    const result: LiveExitMonitorResult = { evaluated: positions.length, breaches, alerted: breaches > 0, placed, placementImplemented: placementEnabled, errors };
    lastCycleAtMs = nowMs;
    lastCycleResult = result;
    return result;
  } catch {
    lastCycleAtMs = nowMs;
    lastCycleResult = idle;
    return idle;
  } finally {
    inFlight = false;
  }
}

/** Whether automatic server-side LIVE exit placement is enabled. */
export function isServerLiveExitPlacementImplemented(): boolean {
  return isServerLiveExitPlacementEnabled();
}
