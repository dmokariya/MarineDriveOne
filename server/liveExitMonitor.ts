// server/liveExitMonitor.ts
// Server-side LIVE exit OBSERVABILITY (F-08 prerequisite + alerting).
//
// The browser owns LIVE exit dispatch today; when no browser is attached a LIVE
// position can go unmonitored. This bounded cycle gives the SERVER awareness of
// LIVE positions (from the durable metadata pushed by the browser) and raises an
// alert when a stop/target level is breached, even with no browser open.
//
// It does NOT place orders. Automatic server-side reduce-only placement is a
// deliberately separate, tested phase (real-money surface) and is reported as
// not implemented so the UI/status never over-claims protection.

import { getAlpacaServerAdapter } from './adapters/alpacaAdapter.js';
import { fetchServerQuotes } from './serverQuoteProvider.js';
import { loadLivePositions } from './livePositionStore.js';
import { isLiveArmed } from './liveArmStore.js';
import { notify } from './alertPipeline.js';

export interface LiveExitMonitorResult {
  evaluated: number;
  breaches: number;
  alerted: boolean;
  /** Explicit: the server does not yet place LIVE exits itself. */
  placementImplemented: false;
}

let inFlight = false;
let lastAlertKey = '';
let lastAlertAtMs = 0;
const ALERT_DEDUPE_MS = 5 * 60_000;

export async function runLiveExitMonitorCycle(nowMs: number = Date.now()): Promise<LiveExitMonitorResult> {
  const idle: LiveExitMonitorResult = { evaluated: 0, breaches: 0, alerted: false, placementImplemented: false };
  if (inFlight) return idle;
  inFlight = true;
  try {
    const adapter = getAlpacaServerAdapter();
    // Live only: paper is not real capital and SHADOW has no broker position.
    if (!adapter.hasCredentials() || adapter.isPaper) return idle;
    if (!isLiveArmed(nowMs)) return idle;

    const positions = await loadLivePositions();
    if (positions.length === 0) return idle;

    const bundle = await fetchServerQuotes(positions.map((p) => p.symbol));
    let breaches = 0;
    const hit: string[] = [];
    for (const p of positions) {
      const q = bundle.quotes[p.symbol] ?? bundle.quotes[p.symbol.toUpperCase()];
      const price = Number(q?.lastPrice);
      if (!Number.isFinite(price) || price <= 0 || q?.source !== 'ALPACA_LIVE') continue;
      const hitStop = p.stopLossPrice !== null && (p.direction === 'BUY' ? price <= p.stopLossPrice : price >= p.stopLossPrice);
      const hitTarget = p.targetPrice !== null && (p.direction === 'BUY' ? price >= p.targetPrice : price <= p.targetPrice);
      if (hitStop || hitTarget) {
        breaches += 1;
        hit.push(`${p.symbol}(${hitStop ? 'STOP' : 'TARGET'})`);
      }
    }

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
          impact: 'Server-side LIVE auto-exit is NOT enabled; the position may be unprotected while no browser is managing it.',
          automaticActionTaken: 'Alert raised (observability only).',
          humanActionRequired: 'Exit the position manually, or keep a browser tab open.',
          suggestedFix: 'Enable the dedicated, tested server-side LIVE exit monitor.'
        });
      }
    }
    return { evaluated: positions.length, breaches, alerted: breaches > 0, placementImplemented: false };
  } catch {
    return idle;
  } finally {
    inFlight = false;
  }
}

/** Whether automatic server-side LIVE exit placement exists yet. */
export function isServerLiveExitPlacementImplemented(): boolean {
  return false;
}
