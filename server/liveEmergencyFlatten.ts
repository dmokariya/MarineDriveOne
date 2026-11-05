// server/liveEmergencyFlatten.ts
// S4: server-owned emergency flatten.
//
// Requirements this satisfies:
//   - reduce-only: every action is bounded by the broker's VERIFIED signed
//     position, so a flatten can reduce exposure but never create or reverse it.
//   - server-owned: it runs on the server, so it works with no browser open.
//   - independent of the entry arm: disarming/stopping LIVE entry must never
//     prevent existing exposure from being flattened.
//   - idempotent: a second flatten for an already-flat symbol submits nothing.
//   - reconciliation-backed: closure is settled by broker reconciliation, never
//     by "we submitted the order".
//   - restart-safe: it holds no in-memory authority; every cycle re-reads the
//     broker and re-evaluates.

import { getAlpacaServerAdapter } from './adapters/alpacaAdapter.js';
import { submitReduceOnlyExit, type LiveOrderAdapter } from './serverLiveExecution.js';
import { loadLivePositions, removeLivePositionMeta } from './livePositionStore.js';
import { notify } from './alertPipeline.js';
import { etDateKey } from '../src/utils/etClock.js';

export interface EmergencyFlattenSymbolResult {
  symbol: string;
  status: 'SUBMITTED' | 'ALREADY_FLAT' | 'SKIPPED_NO_CREDENTIALS' | 'SKIPPED_PAPER' | 'SKIPPED_EXTERNAL' | 'FAILED';
  brokerQuantity: number;
  submittedQuantity: number;
  clientOrderId?: string;
  reason?: string;
}

export interface EmergencyFlattenResult {
  requestedAtMs: number;
  /** Only real broker exposure is considered; symbols are optional filters. */
  symbols: string[];
  results: EmergencyFlattenSymbolResult[];
  submitted: number;
  alreadyFlat: number;
  failed: number;
}

let inFlight: Promise<EmergencyFlattenResult> | null = null;

/** Flatten every LIVE broker position (optionally filtered by symbol). */
export function runEmergencyFlatten(
  options: { symbols?: string[]; nowMs?: number; reason?: string; includeExternal?: boolean } = {}
): Promise<EmergencyFlattenResult> {
  // Concurrent emergency requests join the SAME run rather than submitting twice.
  if (inFlight) return inFlight;
  const run = flattenOnce(options).finally(() => {
    inFlight = null;
  });
  inFlight = run;
  return run;
}

async function flattenOnce(options: { symbols?: string[]; nowMs?: number; reason?: string; includeExternal?: boolean }): Promise<EmergencyFlattenResult> {
  const nowMs = options.nowMs ?? Date.now();
  const wanted = new Set((options.symbols || []).map((s) => String(s || '').toUpperCase()).filter(Boolean));
  const empty: EmergencyFlattenResult = { requestedAtMs: nowMs, symbols: [...wanted], results: [], submitted: 0, alreadyFlat: 0, failed: 0 };
  let ownedSymbols: Set<string>;
  try {
    ownedSymbols = new Set(
      (await loadLivePositions())
        .filter((p) => p.ownership === 'MD')
        .map((p) => p.symbol.toUpperCase())
    );
  } catch (err) {
    // Cannot prove ownership, so cannot safely distinguish our book from the
    // other app's on the shared account. Fail closed.
    return {
      ...empty,
      failed: 1,
      results: [{
        symbol: '*',
        status: 'FAILED',
        brokerQuantity: 0,
        submittedQuantity: 0,
        reason: `ownership metadata unavailable: ${err instanceof Error ? err.message : String(err)}`
      }]
    };
  }

  const adapter = getAlpacaServerAdapter();
  if (!adapter.hasCredentials()) {
    return { ...empty, results: [{ symbol: '*', status: 'SKIPPED_NO_CREDENTIALS', brokerQuantity: 0, submittedQuantity: 0, reason: 'No broker credentials.' }], failed: 0 };
  }
  if (adapter.isPaper) {
    return { ...empty, results: [{ symbol: '*', status: 'SKIPPED_PAPER', brokerQuantity: 0, submittedQuantity: 0, reason: 'PAPER account: no real capital to flatten.' }], failed: 0 };
  }

  let positions: any[] = [];
  try {
    positions = (await adapter.getPositions()) as any[];
  } catch (err) {
    // Fail closed and loud: we cannot prove what is held, so we cannot reduce it.
    const result: EmergencyFlattenResult = {
      ...empty,
      failed: 1,
      results: [{ symbol: '*', status: 'FAILED', brokerQuantity: 0, submittedQuantity: 0, reason: `Broker positions unavailable: ${err instanceof Error ? err.message : String(err)}` }]
    };
    notify({
      severity: 'CRITICAL',
      component: 'AUTOTRADER',
      eventCode: 'EMERGENCY_FLATTEN_FAILED',
      title: 'Emergency flatten could not read broker positions',
      whatHappened: 'The server could not read broker positions, so no reduce-only exit was submitted.',
      impact: 'Existing LIVE exposure is unchanged and still needs manual attention.',
      automaticActionTaken: 'None (fail closed).',
      humanActionRequired: 'Check the broker connection and flatten manually if needed.',
      suggestedFix: 'Restore the broker connection and re-run the emergency flatten.'
    });
    return result;
  }

  const results: EmergencyFlattenSymbolResult[] = [];
  let submitted = 0;
  let alreadyFlat = 0;
  let failed = 0;

  for (const position of positions) {
    const symbol = String(position?.symbol || '').toUpperCase();
    if (!symbol) continue;
    if (wanted.size > 0 && !wanted.has(symbol)) continue;
    // Shared-account guard: never flatten another app's book by default. An
    // operator can explicitly request includeExternal for a full-account
    // liquidation, but the normal "flatten and stop" path is owned-only.
    if (!options.includeExternal && !ownedSymbols.has(symbol)) {
      const signedQty = Number(position?.qty ?? 0);
      results.push({
        symbol,
        status: 'SKIPPED_EXTERNAL',
        brokerQuantity: Number.isFinite(signedQty) ? Math.abs(signedQty) : 0,
        submittedQuantity: 0,
        reason: 'not opened by MarineDrive; shared-account ownership guard'
      });
      continue;
    }
    const signedQty = Number(position?.qty ?? 0);
    if (!Number.isFinite(signedQty) || signedQty === 0) {
      results.push({ symbol, status: 'ALREADY_FLAT', brokerQuantity: 0, submittedQuantity: 0 });
      alreadyFlat += 1;
      continue;
    }
    const positionSide: 'BUY' | 'SELL' = signedQty > 0 ? 'BUY' : 'SELL';
    try {
      const submit = await submitReduceOnlyExit(adapter as unknown as LiveOrderAdapter, {
        symbol,
        positionSide,
        // Flatten means the FULL verified exposure, not a partial slice.
        desiredQuantity: Math.abs(signedQty),
        sessionKey: `flatten|${etDateKey(nowMs)}`,
        knownBrokerQuantity: Math.abs(signedQty)
      });
      if (submit.status === 'ACCEPTED' || submit.status === 'ALREADY_SUBMITTED') {
        results.push({
          symbol,
          status: 'SUBMITTED',
          brokerQuantity: submit.brokerQuantity,
          submittedQuantity: submit.submittedQuantity,
          clientOrderId: submit.clientOrderId,
          reason: submit.status === 'ALREADY_SUBMITTED' ? 'A flatten for this intent already exists at the broker.' : undefined
        });
        submitted += 1;
        // Acceptance is not closure. Preserve management through partial fills,
        // cancellation and unknown reads; only fresh broker flatness settles it.
        try {
          const remaining = await adapter.getPositions();
          if (Array.isArray(remaining) && !remaining.some((p: any) =>
            String(p?.symbol || '').toUpperCase() === symbol && Number(p?.qty) !== 0)) {
            await removeLivePositionMeta(symbol);
          }
        } catch { /* monitor retains responsibility until broker truth recovers */ }
      } else {
        results.push({ symbol, status: 'FAILED', brokerQuantity: submit.brokerQuantity, submittedQuantity: 0, reason: submit.reason || submit.status });
        failed += 1;
      }
    } catch (err) {
      results.push({ symbol, status: 'FAILED', brokerQuantity: Math.abs(signedQty), submittedQuantity: 0, reason: err instanceof Error ? err.message : String(err) });
      failed += 1;
    }
  }

  if (submitted > 0 || failed > 0) {
    notify({
      severity: failed > 0 ? 'CRITICAL' : 'WARNING',
      component: 'AUTOTRADER',
      eventCode: 'EMERGENCY_FLATTEN_EXECUTED',
      title: 'Emergency flatten executed by the server',
      whatHappened: `${submitted} reduce-only flatten order(s) submitted, ${alreadyFlat} symbol(s) already flat, ${failed} failed.`,
      impact: 'Real closing orders were submitted against live broker exposure.',
      automaticActionTaken: `${submitted} reduce-only exit(s) submitted.`,
      humanActionRequired: 'Verify the broker fills and that every position is flat.',
      suggestedFix: 'None'
    });
  }

  return { requestedAtMs: nowMs, symbols: [...wanted], results, submitted, alreadyFlat, failed };
}

export function isEmergencyFlattenInFlight(): boolean {
  return inFlight !== null;
}
