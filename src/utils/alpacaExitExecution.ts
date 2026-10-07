// src/utils/alpacaExitExecution.ts
// Live Alpaca square-off for a single position. Fails closed: the closing order
// is placed and confirmed via polling before the position is removed and the
// journal is written. Linked-combo recursion is delegated back to the hook.

import type { Dispatch, SetStateAction } from 'react';
import type { ActivePosition, TradeOrder, LogType } from '../types';
import { placeAlpacaOrder, listAlpacaOrders, normalizeAlpacaOrderStatus, toAlpacaSide, cancelAlpacaOrder } from './alpacaOrderApi';
import { isOptionSymbol } from './occOptionParser';
import { emitEvidenceSafely } from './executionBoundary';
import { recordClosedTradeToJournal, getQuantTradeJournal } from './quantMemory';
import { findExistingClosureRecord } from './closureLifecycle';
import { resolveLiveExitOutcome } from './liveExitResolution';
import { getTerminalAuthHeaders } from './authSession';

/**
 * The executable-side limit price for a LIVE exit: a long is sold at the BID, a
 * short is bought back at the ASK. Pricing an option exit at the last trade can
 * leave it unfilled. Pure; returns undefined when no fresh two-sided depth exists.
 */
export function executableExitLimitPrice(
  positionDirection: 'BUY' | 'SELL',
  depth: { buy?: Array<{ price?: number }>; sell?: Array<{ price?: number }> } | undefined
): number | undefined {
  const levels = positionDirection === 'BUY' ? depth?.buy : depth?.sell;
  const price = Number(levels?.[0]?.price);
  return Number.isFinite(price) && price > 0 ? price : undefined;
}

export interface AlpacaExitExecutionContext {
  setPositions: Dispatch<SetStateAction<ActivePosition[]>>;
  setOrderHistory: Dispatch<SetStateAction<TradeOrder[]>>;
  setRecentlyExitedSymbols: Dispatch<SetStateAction<Record<string, { exitPrice: number; reason: string; exitedAt: string; exitedAtMs?: number }>>>;
  addLog: (type: LogType, message: string, symbol?: string) => void;
  addToast: (type: 'SUCCESS' | 'ERROR' | 'INFO' | 'WARNING', title: string, message: string) => void;
  triggerUserFeedback: (msg: string, isError?: boolean) => void;
  triggerLinkedExits: (pos: ActivePosition, exitReason: string) => void;
  /** Release the per-position exit reservation so the guardian can retry. */
  releaseExitReservation?: (positionId: string) => void;
  /**
   * Fresh executable-side limit price for the closing order (bid for a long exit,
   * ask for a short). Falls back to the last mark when absent.
   */
  getExecutableExitLimitPrice?: (pos: ActivePosition) => number | undefined;
}

export async function executeAlpacaLiveExit(
  pos: ActivePosition,
  customReasonText: string | undefined,
  ctx: AlpacaExitExecutionContext
): Promise<void> {
  const isOption = isOptionSymbol(pos.tradingsymbol || pos.symbol);
  const exitSide = pos.direction === 'BUY' ? 'sell' : 'buy';
  const orderSymbol = (pos.tradingsymbol && pos.tradingsymbol !== pos.symbol ? pos.tradingsymbol : pos.symbol).toUpperCase();

  ctx.addLog('FILL_SELL', `Sending Alpaca square-off for ${orderSymbol} (${pos.quantity} ${isOption ? 'contracts' : 'shares'})...`, pos.symbol);
  ctx.addToast('INFO', 'Square-Off Order Sent', `Closing position ${pos.symbol} (${pos.quantity} Qty @ $${pos.currentPrice})...`);

  try {
    // M1: a unique per-exit nonce so distinct exits of the same symbol/qty never
    // collide on a deterministic client_order_id (which Alpaca would silently
    // reject and leave the position open).
    const exitAttemptKey = (globalThis.crypto as { randomUUID?: () => string } | undefined)?.randomUUID?.()
      || `exit-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    // Price the option exit at the executable side (bid to sell a long, ask to buy
    // back a short) rather than the last trade, which can sit unfilled.
    const executableLimit = ctx.getExecutableExitLimitPrice?.(pos);
    const limitPrice = typeof executableLimit === 'number' && Number.isFinite(executableLimit) && executableLimit > 0
      ? executableLimit
      : pos.currentPrice;
    const placed = await placeAlpacaOrder({
      symbol: orderSymbol,
      // Canonical internal quantity is shares; Alpaca order qty for options is
      // contracts (100 shares), so convert back at the order boundary.
      qty: isOption ? Math.max(1, Math.round(pos.quantity / 100)) : pos.quantity,
      side: exitSide as 'buy' | 'sell',
      type: isOption ? 'limit' : 'market',
      time_in_force: 'day',
      attemptKey: exitAttemptKey,
      ...(isOption ? { limit_price: limitPrice } : {}),
    });

    if (!placed.ok || !placed.orderId) {
      ctx.triggerUserFeedback(`Exit Order Failed: ${placed.error || 'Alpaca rejection'}`, true);
      ctx.addToast('ERROR', 'Square-Off Rejection', placed.error || 'Alpaca rejected exit order.');
      return;
    }

    const exitOrderId = placed.orderId;
    let exitPollCount = 0;
    let holdRetries = 0;
    let cancelFinalized = false;
    const maxExitPolls = 8;
    const MAX_HOLD_RETRIES = 2;

    const verifyExitFill = async () => {
      exitPollCount++;
      try {
        const orders = await listAlpacaOrders('all', 50);
        const found = orders.find((o) => String(o.id) === exitOrderId);
        if (!found) {
          if (exitPollCount < maxExitPolls) setTimeout(verifyExitFill, 800);
          return;
        }
        const broker = normalizeAlpacaOrderStatus(found, pos.quantity, pos.currentPrice, 'OPEN');
        // Broker fill quantity is in contracts for options; convert the requested
        // quantity to the same unit so the partial-fill comparison is correct.
        const requestedContracts = isOption ? Math.max(1, Math.round(pos.quantity / 100)) : pos.quantity;
        const outcome = resolveLiveExitOutcome({ broker, requestedQuantity: requestedContracts, pollCount: exitPollCount, maxPolls: maxExitPolls });

        if (outcome.action === 'CLOSE') {
          const exitAvgPrice = outcome.averagePrice;
          // Broker fill quantity is contracts; normalize back to shares for the book.
          const exitFilledQty = isOption ? outcome.filledQuantity * 100 : outcome.filledQuantity;
          const exitReason = customReasonText || 'MANUAL_SQUAREOFF';
          const posToRecord: ActivePosition = { ...pos, quantity: exitFilledQty, currentPrice: exitAvgPrice, brokerExitId: exitOrderId };
          const existingClosure = findExistingClosureRecord(getQuantTradeJournal(), posToRecord, { fullQuantity: pos.quantity });
          let closedRecord: { realizedPnL: number; realizedPnLPct: number };
          if (existingClosure) {
            closedRecord = existingClosure;
            ctx.addLog('SYSTEM', `↩️ LIVE ${pos.symbol}: closure ${existingClosure.id} already committed; reusing it (no duplicate evidence).`, pos.symbol);
          } else {
            const journalEvidence = emitEvidenceSafely('JOURNAL', () => recordClosedTradeToJournal(posToRecord, exitReason));
            if (!journalEvidence.ok || !journalEvidence.value) {
              ctx.addLog('SYSTEM', `[LIVE EXIT] Closed-trade journal not persisted for ${pos.symbol}. Broker fill is authoritative; reconcile on next sync.`, pos.symbol);
              console.warn(`[AlpacaExit] Journal persistence failed for ${pos.symbol}.`);
            }
            closedRecord = journalEvidence.value ?? { realizedPnL: 0, realizedPnLPct: 0 };
          }

          ctx.setOrderHistory((prev) =>
            prev.map((o) => {
              if (o.id === pos.orderId || (o.symbol === pos.symbol && o.status === 'FILLED')) {
                return {
                  ...o,
                  status: 'EXITED' as const,
                  exitPrice: exitAvgPrice,
                  realizedPnL: closedRecord.realizedPnL,
                  realizedPnLPct: closedRecord.realizedPnLPct,
                  closedAtMs: Date.now(),
                  exitReason
                };
              }
              return o;
            })
          );

          fetch('/api/data-files/update-order-status', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...getTerminalAuthHeaders() },
            body: JSON.stringify({
              orderId: pos.orderId,
              symbol: pos.symbol,
              tradingMode: 'LIVE',
              status: 'EXITED',
              exitPrice: exitAvgPrice,
              realizedPnL: closedRecord.realizedPnL,
              realizedPnLPct: closedRecord.realizedPnLPct,
              exitReason,
              closedAtMs: Date.now()
            })
          }).catch((err: any) => {
            console.warn('[PositionManager] log-order write (alpaca exit) failed:', err?.message || err);
          });

          ctx.setRecentlyExitedSymbols((prev) => ({
            ...prev,
            [pos.symbol]: { exitPrice: exitAvgPrice, reason: exitReason, exitedAt: new Date().toLocaleTimeString(), exitedAtMs: Date.now() }
          }));

          if (exitFilledQty >= pos.quantity) {
            ctx.setPositions((prev) => prev.filter((p) => p.id !== pos.id));
            ctx.triggerLinkedExits(pos, exitReason);
          } else {
            // Partial close: the broker order is COMPLETE for what filled, so the
            // remaining quantity is genuinely still held. Release the reservation
            // or the remainder would be stranded and unexitable for the tab's life.
            ctx.setPositions((prev) => prev.map((p) => (p.id === pos.id ? { ...p, quantity: p.quantity - exitFilledQty } : p)));
            ctx.releaseExitReservation?.(pos.id);
          }

          ctx.addLog('API_ACK', `POSITION EXITED ON ALPACA! ${pos.symbol} (${exitFilledQty} Qty @ $${exitAvgPrice}). Net Realized P&L: $${closedRecord.realizedPnL.toFixed(2)}`, pos.symbol);
          ctx.triggerUserFeedback(`✓ Position Exited: ${pos.symbol} confirmed filled on Alpaca @ $${exitAvgPrice}. Net Realized P&L: $${closedRecord.realizedPnL.toFixed(2)}`);
          ctx.addToast(
            closedRecord.realizedPnL >= 0 ? 'SUCCESS' : 'WARNING',
            'Position Squared Off Confirmed',
            `Exited ${pos.symbol} (${exitFilledQty} Qty @ $${exitAvgPrice}). Net P&L: $${closedRecord.realizedPnL.toFixed(2)} (${exitReason}).`
          );
        } else if (outcome.action === 'RELEASE_RETRY') {
          // Terminal non-fill: release the reservation so the guardian retries
          // (previously it was held forever, permanently disabling auto-exit).
          ctx.releaseExitReservation?.(pos.id);
          ctx.triggerUserFeedback(`Exit order ${found.status || 'not filled'}: released reservation for retry.`, true);
          ctx.addToast('ERROR', 'Exit Not Filled', `Alpaca exit order ${exitOrderId} ${found.status || 'terminal'} — no fill booked.`);
        } else if (outcome.action === 'AWAIT_RECONCILIATION') {
          // Hold the reservation: an unverified broker COMPLETE must not be re-submitted.
          ctx.addLog('SYSTEM', `[LIVE EXIT] ${pos.symbol}: broker reported COMPLETE without verified fill details — awaiting reconciliation (never book an unverified fill).`, pos.symbol);
          ctx.addToast('WARNING', 'Exit Awaiting Reconciliation', `${pos.symbol}: broker COMPLETE but fill not verified.`);
        } else if (outcome.action === 'HOLD') {
          // Polling exhausted while the order may still be working. Re-verify the
          // broker order before releasing — releasing a still-working exit risks a
          // second closing order (over-exit). Only after bounded re-checks do we
          // release for a retry, and never while the order is still working.
          if (holdRetries < MAX_HOLD_RETRIES) {
            holdRetries++;
            ctx.addLog('SYSTEM', `[LIVE EXIT] ${pos.symbol}: exit order ${exitOrderId} still working after ${exitPollCount} polls — re-verifying (${holdRetries}/${MAX_HOLD_RETRIES}) before any retry.`, pos.symbol);
            setTimeout(() => { void verifyExitFill(); }, 15_000);
          } else if (!cancelFinalized) {
            // The order may still be working. CANCEL it (so a later retry cannot
            // submit a SECOND closing order = over-exit), then take ONE final poll
            // so a cancellation that finalized a partial fill is booked rather than
            // dropped. A no-fill cancellation releases for retry.
            cancelFinalized = true;
            const cancelled = await cancelAlpacaOrder(exitOrderId).catch(() => false);
            ctx.addLog('SYSTEM', `[LIVE EXIT] ${pos.symbol}: exit order ${exitOrderId} still working after bounded re-checks — ${cancelled ? 'cancel sent; finalizing any partial fill' : 'cancel unconfirmed'}; one final broker check before release.`, pos.symbol);
            setTimeout(() => { void verifyExitFill(); }, 1_500);
          } else {
            ctx.addLog('SYSTEM', `[LIVE EXIT] ${pos.symbol}: exit order ${exitOrderId} still working/unresolved after cancellation — releasing reservation for reconciliation-driven retry.`, pos.symbol);
            ctx.addToast('WARNING', 'Exit Still Working', `${pos.symbol}: square-off not confirmed; released for retry after reconciliation.`);
            ctx.releaseExitReservation?.(pos.id);
          }
        } else if (outcome.action === 'POLL') {
          setTimeout(verifyExitFill, 600);
        }
      } catch {
        if (exitPollCount < maxExitPolls) setTimeout(verifyExitFill, 800);
      }
    };

    setTimeout(verifyExitFill, 500);
  } catch (err: any) {
    ctx.addLog('SYSTEM', `Exit Order Error: ${err.message}`, pos.symbol);
    // Unknown result: reconcile with the broker BEFORE releasing for retry, so a
    // transport error cannot cause a duplicate square-off.
    let brokerOrderMayExist = false;
    try {
      const recent = await listAlpacaOrders('all', 20);
      brokerOrderMayExist = recent.some((o: any) => String(o.symbol).toUpperCase() === pos.symbol.toUpperCase());
    } catch {
      /* treat as not found */
    }
    if (brokerOrderMayExist) {
      ctx.triggerUserFeedback(`Exit result uncertain for ${pos.symbol}; reconcile before retry.`, true);
      ctx.addToast('WARNING', 'Exit Order Uncertain', `${pos.symbol}: a broker order may exist after an error — reconcile before retrying.`);
    } else {
      ctx.releaseExitReservation?.(pos.id);
      ctx.triggerUserFeedback(`Exit Order Error: ${err.message}`, true);
      ctx.addToast('ERROR', 'Exit Order Network Error', err.message);
    }
  }
}
