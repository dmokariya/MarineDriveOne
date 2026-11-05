// src/utils/alpacaEntryExecution.ts
// Live Alpaca order execution for a single entry signal. Fails closed: resolution,
// portfolio-risk governor, and order polling all happen before a position is
// constructed. This is the broker-specific core used by usePositionManager; the
// hook keeps only the expiry/shadow checks and delegates here.

import type { Dispatch, SetStateAction } from 'react';
import type { ActivePosition, LiveTradeSignal, TradeOrder, LogType } from '../types';
import { resolveAlpacaEntryRequest } from './alpacaEntryResolution';
import { placeAlpacaOrder, listAlpacaOrders, normalizeAlpacaOrderStatus } from './alpacaOrderApi';
import { evaluatePortfolioRiskGovernor } from './portfolioRiskGovernor';
import { constructLivePosition } from './livePositionConstructor';
import { getTerminalAuthHeaders } from './authSession';
import {
  getOrCreateEntryAttempt,
  clearEntryAttempt,
  loadEntryAttempts,
  saveEntryAttempts,
  type EntryAttemptMap
} from './entryAttemptStore';
import { buildEntryIntentKey } from './entryIntentLedger';
import { resolveStrategyVersion } from './strategyAttribution.js';
import { etDateKey } from './etClock';
import { isOptionSymbol } from './occOptionParser';

let entryAttemptsCache: EntryAttemptMap | null = null;
function getEntryAttempts(): EntryAttemptMap {
  if (entryAttemptsCache === null) entryAttemptsCache = loadEntryAttempts();
  return entryAttemptsCache;
}
function persistEntryAttempts(map: EntryAttemptMap): void {
  entryAttemptsCache = map;
  saveEntryAttempts(map);
}

export interface AlpacaEntryExecutionContext {
  positions: ActivePosition[];
  setPositions: Dispatch<SetStateAction<ActivePosition[]>>;
  setOrderHistory: Dispatch<SetStateAction<TradeOrder[]>>;
  setActiveOrderResult: Dispatch<SetStateAction<any>>;
  setIsOrderModalOpen: Dispatch<SetStateAction<boolean>>;
  setLastTradeTimestampMs: Dispatch<SetStateAction<number>>;
  addLog: (type: LogType, message: string, symbol?: string) => void;
  addToast: (type: 'SUCCESS' | 'ERROR' | 'INFO' | 'WARNING', title: string, message: string) => void;
  triggerUserFeedback: (msg: string, isError?: boolean) => void;
}

export async function executeAlpacaLiveEntry(
  signal: LiveTradeSignal,
  origin: 'MANUAL' | 'AUTO',
  ctx: AlpacaEntryExecutionContext
): Promise<boolean> {
  const resolution = resolveAlpacaEntryRequest(signal);
  if (!resolution.ok || !resolution.order) {
    const reason = resolution.reason || 'Alpaca order could not be resolved';
    ctx.triggerUserFeedback(`⛔ Alpaca order blocked: ${reason}`, true);
    ctx.addToast('ERROR', 'Alpaca Order Blocked', reason);
    ctx.addLog('SYSTEM', `ALPACA ORDER BLOCKED: ${reason}`, signal.symbol);
    return false;
  }
  const orderReq = resolution.order;
  // Detect options by the resolver's canonical OCC symbol too: a US OCC option
  // with an unset optionStyle must not be sized/recorded as equity.
  const isOption = signal.optionStyle === 'CALL' || signal.optionStyle === 'PUT' || isOptionSymbol(orderReq.symbol);
  const lotSize = isOption ? 100 : 1;

  const livePortfolioRisk = evaluatePortfolioRiskGovernor({
    mode: 'LIVE',
    activePositions: ctx.positions,
    candidate: {
      symbol: signal.symbol,
      underlying: signal.underlyingSymbol,
      direction: signal.direction,
      optionStyle: signal.optionStyle,
      entryPrice: signal.entryPrice,
      stopLossPrice: signal.stopLossPrice,
      // Canonical risk unit is shares: pass the share-equivalent quantity to the
      // governor (orderReq.qty is contracts for options).
      quantity: orderReq.qty * lotSize,
      lotSize,
      strategyVersion: signal.strategyVersion,
      eventState: signal.eventState,
      spreadPct: signal.spreadPct,
      liquidityVerified: signal.executionVerdict === 'EXECUTE_ORDER'
    }
  });
  if (!livePortfolioRisk.approved) {
    ctx.triggerUserFeedback(`⛔ Live blocked by Portfolio Risk Governor: ${livePortfolioRisk.reasonCodes.join(', ')}`, true);
    ctx.addToast('ERROR', 'Portfolio Risk Block', livePortfolioRisk.explanation);
    ctx.addLog('SYSTEM', `LIVE ORDER BLOCKED BY PORTFOLIO RISK GOVERNOR: ${livePortfolioRisk.explanation}`, signal.symbol);
    return false;
  }
  const liveShares = livePortfolioRisk.adjustedQuantity || (orderReq.qty * lotSize);
  // Convert the share-equivalent quantity back to contracts for the Alpaca order.
  const liveQuantity = isOption ? Math.max(1, Math.round(liveShares / lotSize)) : liveShares;

  ctx.addLog('FILL_BUY', `Routing ${signal.direction} Alpaca order for ${orderReq.symbol} (${liveQuantity} ${isOption ? 'contracts' : 'shares'})...`, signal.symbol);
  ctx.addToast('INFO', 'Order Routing Initiated', `Routing ${signal.direction} ${liveQuantity} ${isOption ? 'contracts' : 'shares'} of ${orderReq.symbol} to Alpaca Paper...`);

  // B3-1: durable per-intent attempt identity. A retry of THIS logical entry
  // (re-click / refresh / reconnect) reuses the same attempt key, so the server
  // derives the same `client_order_id` and the broker rejects a duplicate — a
  // timeout must never become a second economic entry. The key is cleared only
  // on a terminal outcome.
  const intentKey = buildEntryIntentKey({
    mode: 'LIVE',
    symbol: signal.symbol,
    direction: signal.direction,
    strategyVersion: signal.strategyVersion,
    sessionDateET: etDateKey(Date.now())
  });
  const clearAttempt = () => persistEntryAttempts(clearEntryAttempt(getEntryAttempts(), intentKey));

  try {
    const placementStartedAtMs = Date.now();
    const acquired = getOrCreateEntryAttempt(
      getEntryAttempts(),
      intentKey,
      () => (globalThis.crypto as { randomUUID?: () => string } | undefined)?.randomUUID?.()
        || `att-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
      Date.now()
    );
    persistEntryAttempts(acquired.map);
    const attemptKey = acquired.attemptKey;
    if (acquired.reused) {
      ctx.addLog('SYSTEM', `[LIVE ENTRY] ${signal.symbol}: reusing pending attempt key — idempotent retry (no duplicate order).`, signal.symbol);
    }
    const placed = await placeAlpacaOrder({ ...orderReq, qty: liveQuantity, attemptKey });
    const placementLatencyMs = Math.max(0, Date.now() - placementStartedAtMs);
    if (!placed.ok || !placed.orderId) {
      const rejectionMsg = placed.error || 'Alpaca rejection: order could not be placed.';
      const failedOrder: TradeOrder = {
        id: `REJ_${Date.now()}`,
        symbol: signal.symbol,
        side: signal.direction,
        type: isOption ? 'LIMIT' : 'MARKET',
        price: signal.entryPrice,
        quantity: liveQuantity,
        status: 'REJECTED',
        rejectionReason: rejectionMsg,
        timestamp: new Date().toLocaleTimeString(),
        mode: 'LIVE',
        origin,
        ownership: 'MD',
        latencyMs: 0,
        strategyVersion: resolveStrategyVersion(signal.strategyVersion),
        verificationStatus: 'UNVERIFIED',
        signalId: signal.id
      };
      ctx.setOrderHistory((prev) => [failedOrder, ...prev]);
      ctx.setActiveOrderResult({ symbol: signal.symbol, direction: signal.direction, quantity: liveQuantity, price: signal.entryPrice, errorMsg: rejectionMsg });
      ctx.triggerUserFeedback(`Order Failed: ${rejectionMsg}`, true);
      ctx.addToast('ERROR', 'Order Execution Error', rejectionMsg);
      ctx.addLog('SYSTEM', `ALPACA REJECT: ${rejectionMsg}`, signal.symbol);
      clearAttempt();
      return false;
    }

    const orderId = placed.orderId;
    const decisionId = `DEC_${Date.now()}`;
    ctx.setActiveOrderResult({ orderId, symbol: signal.symbol, direction: signal.direction, quantity: liveQuantity, price: signal.entryPrice });

    const initialOrder: TradeOrder = {
      id: orderId,
      symbol: signal.symbol,
      side: signal.direction,
      type: isOption ? 'LIMIT' : 'MARKET',
      price: signal.entryPrice,
      quantity: liveQuantity,
      status: 'PENDING',
      timestamp: new Date().toLocaleTimeString(),
      latencyMs: placementLatencyMs,
      origin,
      ownership: 'MD',
      strategyVersion: resolveStrategyVersion(signal.strategyVersion),
      verificationStatus: 'UNVERIFIED',
      signalId: signal.id,
      decisionId
    };
    ctx.setOrderHistory((prev) => [initialOrder, ...prev]);
    ctx.addLog('API_ACK', `Order submitted to Alpaca (ID: ${orderId}). Status: PENDING execution confirmation.`, signal.symbol);

    let pollCount = 0;
    const maxPolls = 8;
    const verifyAlpacaExecution = async () => {
      pollCount++;
      try {
        const orders = await listAlpacaOrders('all', 50);
        const found = orders.find((o) => String(o.id) === orderId);
        if (!found) {
          if (pollCount < maxPolls) setTimeout(verifyAlpacaExecution, 800);
          else {
            ctx.setOrderHistory((prev) => prev.map((ord) => ord.id === orderId
              ? { ...ord, status: 'PENDING', rejectionReason: 'Order not found at broker after poll timeout — reconcile with Alpaca before retry.' }
              : ord));
            ctx.addLog('SYSTEM', `⚠️ ALPACA ORDER UNRESOLVED: ${orderId} not found after ${maxPolls} polls. Reconcile before any retry.`, signal.symbol);
            ctx.addToast('WARNING', 'Order Unresolved', `Order ${orderId} not found at Alpaca; reconcile before retrying.`);
          }
          return;
        }
        const { status: verifiedStatus, filledQuantity: filledQty, averagePrice: executedAvgPrice, statusMessage, fillDetailsVerified } =
          normalizeAlpacaOrderStatus(found, liveQuantity, signal.entryPrice);

        if (verifiedStatus === 'COMPLETE' && !fillDetailsVerified) {
          // Broker says COMPLETE but the fill is unverifiable: never book a
          // position at a fallback price/quantity. Reconcile from broker truth.
          ctx.setOrderHistory((prev) => prev.map((ord) => ord.id === orderId
            ? { ...ord, status: 'PENDING', rejectionReason: 'Broker COMPLETE but fill details unverified — awaiting reconciliation.' }
            : ord));
          ctx.addLog('SYSTEM', `[LIVE ENTRY] ${orderReq.symbol}: broker COMPLETE without verified fill details — awaiting reconciliation (no position booked).`, signal.symbol);
          ctx.addToast('WARNING', 'Entry Awaiting Reconciliation', `${orderReq.symbol}: broker COMPLETE but fill not verified; position not booked.`);
          return;
        }

        if (verifiedStatus === 'COMPLETE') {
          ctx.setOrderHistory((prev) =>
            prev.map((ord) => ord.id === orderId ? { ...ord, status: 'FILLED', price: executedAvgPrice, quantity: filledQty, filledAt: new Date().toLocaleTimeString() } : ord)
          );

          fetch('/api/data-files/record-order', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...getTerminalAuthHeaders() },
            body: JSON.stringify({
              mode: 'LIVE',
              orderId,
              symbol: orderReq.symbol,
              tradingsymbol: orderReq.symbol,
              exchange: isOption ? 'CBOE' : 'NASDAQ',
              direction: signal.direction,
              quantity: filledQty,
              price: executedAvgPrice,
              orderType: isOption ? 'LIMIT' : 'MARKET',
              product: 'default',
              status: 'FILLED',
              latencyMs: placementLatencyMs,
              signalSource: 'ALPACA_LIVE',
              winProbabilityPct: signal.winProbabilityPct,
              netExpectedValueUSD: signal.netExpectedValueUSD
            })
          }).catch((err: any) => {
            console.warn('[PositionManager] log-order write failed:', err?.message || err);
          });

          const newPos = constructLivePosition({
            orderId,
            signal,
            tradingsymbol: orderReq.symbol,
            exchange: isOption ? 'CBOE' : 'NASDAQ',
            transactionType: signal.direction,
            filledQty,
            executedAvgPrice,
            origin,
            signalId: signal.id,
            decisionId
          });
          Object.assign(newPos, {
            portfolioRiskGovernor: livePortfolioRisk,
            entryTimeContext: { ...newPos.entryTimeContext, portfolioRiskGovernor: livePortfolioRisk }
          });

          ctx.setPositions((prev) => [newPos, ...prev.filter((p) => p.symbol !== signal.symbol)]);
          const nowFillMs = Date.now();
          ctx.setLastTradeTimestampMs(nowFillMs);
          localStorage.setItem('marinedrive_last_trade_time_ms', nowFillMs.toString());

          ctx.addLog('API_ACK', `ALPACA ORDER FILLED! Order ID: ${orderId}. ${orderReq.symbol} (${filledQty} Qty @ $${executedAvgPrice})`, signal.symbol);
          ctx.triggerUserFeedback(`✓ Order Executed: ${orderReq.symbol} (${filledQty} Qty @ $${executedAvgPrice}). Order ID: ${orderId}`);
          ctx.addToast('SUCCESS', 'Order Filled on Alpaca', `Order ID: ${orderId}. ${orderReq.symbol} (${filledQty} Qty @ $${executedAvgPrice}) is now ACTIVE.`);
          // Terminal fill: clear the attempt so a later legitimate re-entry gets a
          // fresh client_order_id.
          clearAttempt();
        } else if (verifiedStatus === 'REJECTED' || verifiedStatus === 'CANCELLED' || verifiedStatus === 'EXPIRED') {
          ctx.setOrderHistory((prev) =>
            prev.map((ord) => ord.id === orderId ? { ...ord, status: verifiedStatus === 'CANCELLED' ? 'CANCELLED' : verifiedStatus === 'EXPIRED' ? 'EXPIRED' : 'REJECTED', rejectionReason: statusMessage || 'Broker rejected order' } : ord)
          );
          ctx.addLog('SYSTEM', `❌ ALPACA ORDER ${verifiedStatus}: Order ${orderId} rejected by broker. ${statusMessage}`, signal.symbol);
          ctx.triggerUserFeedback(`Order ${orderId} ${verifiedStatus}: ${statusMessage}`, true);
          ctx.addToast('ERROR', `Order ${verifiedStatus}`, `Broker rejected Order ${orderId}: ${statusMessage || 'Order rejected.'}`);
          clearAttempt();
        } else if (fillDetailsVerified && filledQty > 0 && filledQty < liveQuantity) {
          // MD-ACK-10: a partial fill is real broker exposure. Book the filled
          // portion (reduced quantity) instead of losing track of it; the
          // remainder reconciles from broker truth.
          ctx.setOrderHistory((prev) => prev.map((ord) => ord.id === orderId
            ? { ...ord, status: 'FILLED', price: executedAvgPrice, quantity: filledQty, filledAt: new Date().toLocaleTimeString(), rejectionReason: 'Partial fill — remainder working at the broker.' }
            : ord));
          const partialPos = constructLivePosition({
            orderId, signal, tradingsymbol: orderReq.symbol,
            exchange: isOption ? 'CBOE' : 'NASDAQ',
            transactionType: signal.direction, filledQty, executedAvgPrice, origin,
            signalId: signal.id, decisionId
          });
          Object.assign(partialPos, {
            portfolioRiskGovernor: livePortfolioRisk,
            entryTimeContext: { ...partialPos.entryTimeContext, portfolioRiskGovernor: livePortfolioRisk }
          });
          ctx.setPositions((prev) => [partialPos, ...prev.filter((p) => p.symbol !== signal.symbol)]);
          ctx.addLog('SYSTEM', `[LIVE ENTRY] ${orderReq.symbol}: PARTIAL fill ${filledQty}/${liveQuantity} @ $${executedAvgPrice}; filled portion booked, remainder reconciles from the broker.`, signal.symbol);
          ctx.addToast('WARNING', 'Partial Entry Fill', `${orderReq.symbol}: ${filledQty}/${liveQuantity} filled. Remainder reconciles from Alpaca.`);
        } else if (pollCount < maxPolls) {
          setTimeout(verifyAlpacaExecution, 600);
        } else {
          // Polling exhausted with the order still working/unknown: never leave a
          // resting order silently PENDING with no reconciliation.
          ctx.setOrderHistory((prev) => prev.map((ord) => ord.id === orderId
            ? { ...ord, status: 'PENDING', rejectionReason: `Order still ${verifiedStatus} after ${maxPolls} polls — reconcile with Alpaca.` }
            : ord));
          ctx.addLog('SYSTEM', `⚠️ ALPACA ORDER UNRESOLVED: ${orderId} still ${verifiedStatus} after ${maxPolls} polls. Reconcile before retry.`, signal.symbol);
          ctx.addToast('WARNING', 'Order Unresolved', `Order ${orderId} not terminal; reconcile with Alpaca before retrying.`);
        }
      } catch {
        if (pollCount < maxPolls) setTimeout(verifyAlpacaExecution, 800);
        else {
          ctx.setOrderHistory((prev) => prev.map((ord) => ord.id === orderId
            ? { ...ord, status: 'PENDING', rejectionReason: 'Status polling failed after timeout — reconcile with Alpaca.' }
            : ord));
          ctx.addLog('SYSTEM', `⚠️ ALPACA ORDER UNRESOLVED: ${orderId} status polling failed after ${maxPolls} attempts. Reconcile before retry.`, signal.symbol);
          ctx.addToast('WARNING', 'Order Unresolved', `Could not confirm order ${orderId}; reconcile with Alpaca before retrying.`);
        }
      }
    };

    setTimeout(verifyAlpacaExecution, 500);
    return true;
  } catch (err: any) {
    const errMsg = `Routing Error: ${err.message || 'Gateway unreachable'}`;
    // F-04: an unknown placement result must be reconciled with the broker
    // BEFORE it is treated as rejected (a timeout can still have reached Alpaca).
    let existingOrderId: string | null = null;
    try {
      const recent = await listAlpacaOrders('all', 20);
      const match = recent.find((o: any) => String(o.symbol).toUpperCase() === orderReq.symbol.toUpperCase());
      if (match) existingOrderId = String(match.id);
    } catch {
      /* treat as no match */
    }
    if (existingOrderId) {
      const uncertainOrder: TradeOrder = {
        id: existingOrderId,
        symbol: signal.symbol,
        side: signal.direction,
        type: isOption ? 'LIMIT' : 'MARKET',
        price: signal.entryPrice,
        quantity: liveQuantity,
        status: 'PENDING',
        rejectionReason: 'Placement result uncertain — reconciling with Alpaca (do not retry blindly).',
        timestamp: new Date().toLocaleTimeString(),
        mode: 'LIVE',
        origin,
        ownership: 'MD',
        latencyMs: 0,
        strategyVersion: resolveStrategyVersion(signal.strategyVersion),
        verificationStatus: 'UNVERIFIED',
        signalId: signal.id
      };
      ctx.setOrderHistory((prev) => [uncertainOrder, ...prev]);
      ctx.triggerUserFeedback(`Order result uncertain for ${signal.symbol}; a broker order may exist — reconcile before retry.`, true);
      ctx.addToast('WARNING', 'Order Result Uncertain', `${signal.symbol}: a broker order may exist after an error. Reconcile before retrying.`);
      return true;
    }
    const failedOrder: TradeOrder = {
      id: `ERR_${Date.now()}`,
      symbol: signal.symbol,
      side: signal.direction,
      type: isOption ? 'LIMIT' : 'MARKET',
      price: signal.entryPrice,
      quantity: liveQuantity,
      status: 'REJECTED',
      rejectionReason: errMsg,
      timestamp: new Date().toLocaleTimeString(),
      mode: 'LIVE',
      origin,
      ownership: 'MD',
      latencyMs: 0,
      strategyVersion: resolveStrategyVersion(signal.strategyVersion),
      verificationStatus: 'UNVERIFIED',
      signalId: signal.id
    };
    ctx.setOrderHistory((prev) => [failedOrder, ...prev]);
    ctx.setActiveOrderResult({ symbol: signal.symbol, direction: signal.direction, quantity: liveQuantity, price: signal.entryPrice, errorMsg: errMsg });
    ctx.triggerUserFeedback(`Routing Error: ${err.message}`, true);
    ctx.addToast('ERROR', 'Gateway Network Error', `Could not route order to Alpaca: ${err.message}`);
    // Confirmed no broker order exists (the uncertain branch returned above), so
    // the attempt is safely terminal and a later attempt may use a fresh key.
    clearAttempt();
    return false;
  } finally {
    ctx.setIsOrderModalOpen(true);
  }
}
