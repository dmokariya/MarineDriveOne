// src/utils/alpacaExitExecution.ts
// Live Alpaca square-off for a single position. Fails closed: the closing order
// is placed and confirmed via polling before the position is removed and the
// journal is written. Linked-combo recursion is delegated back to the hook.

import type { Dispatch, SetStateAction } from 'react';
import type { ActivePosition, TradeOrder, LogType } from '../types';
import { placeAlpacaOrder, listAlpacaOrders, normalizeAlpacaOrderStatus, toAlpacaSide } from './alpacaOrderApi';
import { isOptionSymbol } from './occOptionParser';
import { emitEvidenceSafely } from './executionBoundary';
import { recordClosedTradeToJournal, getQuantTradeJournal } from './quantMemory';
import { findExistingClosureRecord } from './closureLifecycle';
import { resolveLiveExitOutcome } from './liveExitResolution';
import { getTerminalAuthHeaders } from './authSession';

export interface AlpacaExitExecutionContext {
  setPositions: Dispatch<SetStateAction<ActivePosition[]>>;
  setOrderHistory: Dispatch<SetStateAction<TradeOrder[]>>;
  setRecentlyExitedSymbols: Dispatch<SetStateAction<Record<string, { exitPrice: number; reason: string; exitedAt: string; exitedAtMs?: number }>>>;
  addLog: (type: LogType, message: string, symbol?: string) => void;
  addToast: (type: 'SUCCESS' | 'ERROR' | 'INFO' | 'WARNING', title: string, message: string) => void;
  triggerUserFeedback: (msg: string, isError?: boolean) => void;
  triggerLinkedExits: (pos: ActivePosition, exitReason: string) => void;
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
    const placed = await placeAlpacaOrder({
      symbol: orderSymbol,
      qty: pos.quantity,
      side: exitSide as 'buy' | 'sell',
      type: isOption ? 'limit' : 'market',
      time_in_force: 'day',
      ...(isOption ? { limit_price: pos.currentPrice } : {}),
    });

    if (!placed.ok || !placed.orderId) {
      ctx.triggerUserFeedback(`Exit Order Failed: ${placed.error || 'Alpaca rejection'}`, true);
      ctx.addToast('ERROR', 'Square-Off Rejection', placed.error || 'Alpaca rejected exit order.');
      return;
    }

    const exitOrderId = placed.orderId;
    let exitPollCount = 0;
    const maxExitPolls = 8;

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
        const outcome = resolveLiveExitOutcome({ broker, requestedQuantity: pos.quantity, pollCount: exitPollCount, maxPolls: maxExitPolls });

        if (outcome.action === 'CLOSE') {
          const exitAvgPrice = outcome.averagePrice;
          const exitFilledQty = outcome.filledQuantity;
          const exitReason = customReasonText || 'MANUAL_SQUAREOFF';
          const posToRecord: ActivePosition = { ...pos, quantity: exitFilledQty, currentPrice: exitAvgPrice };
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
            ctx.setPositions((prev) => prev.map((p) => (p.id === pos.id ? { ...p, quantity: p.quantity - exitFilledQty } : p)));
          }

          ctx.addLog('API_ACK', `POSITION EXITED ON ALPACA! ${pos.symbol} (${exitFilledQty} Qty @ $${exitAvgPrice}). Net Realized P&L: $${closedRecord.realizedPnL.toFixed(2)}`, pos.symbol);
          ctx.triggerUserFeedback(`✓ Position Exited: ${pos.symbol} confirmed filled on Alpaca @ $${exitAvgPrice}. Net Realized P&L: $${closedRecord.realizedPnL.toFixed(2)}`);
          ctx.addToast(
            closedRecord.realizedPnL >= 0 ? 'SUCCESS' : 'WARNING',
            'Position Squared Off Confirmed',
            `Exited ${pos.symbol} (${exitFilledQty} Qty @ $${exitAvgPrice}). Net P&L: $${closedRecord.realizedPnL.toFixed(2)} (${exitReason}).`
          );
        } else if (outcome.action === 'RELEASE_RETRY') {
          ctx.triggerUserFeedback(`Exit order ${found.status || 'not filled'}: released reservation for retry.`, true);
          ctx.addToast('ERROR', 'Exit Not Filled', `Alpaca exit order ${exitOrderId} ${found.status || 'terminal'} — no fill booked.`);
        } else if (outcome.action === 'AWAIT_RECONCILIATION') {
          ctx.addLog('SYSTEM', `[LIVE EXIT] ${pos.symbol}: broker reported COMPLETE without verified fill details — awaiting reconciliation (never book an unverified fill).`, pos.symbol);
          ctx.addToast('WARNING', 'Exit Awaiting Reconciliation', `${pos.symbol}: broker COMPLETE but fill not verified.`);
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
    ctx.triggerUserFeedback(`Exit Order Error: ${err.message}`, true);
    ctx.addToast('ERROR', 'Exit Order Network Error', err.message);
  }
}
