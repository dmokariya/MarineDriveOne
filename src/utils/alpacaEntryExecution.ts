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
  const isOption = signal.optionStyle === 'CALL' || signal.optionStyle === 'PUT';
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
      quantity: orderReq.qty,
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
  const liveQuantity = livePortfolioRisk.adjustedQuantity || orderReq.qty;

  ctx.addLog('FILL_BUY', `Routing ${signal.direction} Alpaca order for ${orderReq.symbol} (${liveQuantity} ${isOption ? 'contracts' : 'shares'})...`, signal.symbol);
  ctx.addToast('INFO', 'Order Routing Initiated', `Routing ${signal.direction} ${liveQuantity} ${isOption ? 'contracts' : 'shares'} of ${orderReq.symbol} to Alpaca Paper...`);

  try {
    const placementStartedAtMs = Date.now();
    const placed = await placeAlpacaOrder({ ...orderReq, qty: liveQuantity });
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
        latencyMs: 0,
        strategyVersion: signal.strategyVersion || 'ORB_BREAKOUT_V1',
        verificationStatus: 'UNVERIFIED',
        signalId: signal.id
      };
      ctx.setOrderHistory((prev) => [failedOrder, ...prev]);
      ctx.setActiveOrderResult({ symbol: signal.symbol, direction: signal.direction, quantity: liveQuantity, price: signal.entryPrice, errorMsg: rejectionMsg });
      ctx.triggerUserFeedback(`Order Failed: ${rejectionMsg}`, true);
      ctx.addToast('ERROR', 'Order Execution Error', rejectionMsg);
      ctx.addLog('SYSTEM', `ALPACA REJECT: ${rejectionMsg}`, signal.symbol);
      return false;
    }

    const orderId = placed.orderId;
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
      strategyVersion: signal.strategyVersion || 'ORB_BREAKOUT_V1',
      verificationStatus: 'UNVERIFIED',
      signalId: signal.id,
      decisionId: `DEC_${Date.now()}`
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
          return;
        }
        const { status: verifiedStatus, filledQuantity: filledQty, averagePrice: executedAvgPrice, statusMessage } =
          normalizeAlpacaOrderStatus(found, liveQuantity, signal.entryPrice);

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
              netExpectedValueINR: signal.netExpectedValueINR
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
            origin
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
        } else if (verifiedStatus === 'REJECTED' || verifiedStatus === 'CANCELLED' || verifiedStatus === 'EXPIRED') {
          ctx.setOrderHistory((prev) =>
            prev.map((ord) => ord.id === orderId ? { ...ord, status: verifiedStatus === 'CANCELLED' ? 'CANCELLED' : verifiedStatus === 'EXPIRED' ? 'EXPIRED' : 'REJECTED', rejectionReason: statusMessage || 'Broker rejected order' } : ord)
          );
          ctx.addLog('SYSTEM', `❌ ALPACA ORDER ${verifiedStatus}: Order ${orderId} rejected by broker. ${statusMessage}`, signal.symbol);
          ctx.triggerUserFeedback(`Order ${orderId} ${verifiedStatus}: ${statusMessage}`, true);
          ctx.addToast('ERROR', `Order ${verifiedStatus}`, `Broker rejected Order ${orderId}: ${statusMessage || 'Order rejected.'}`);
        } else if (pollCount < maxPolls) {
          setTimeout(verifyAlpacaExecution, 600);
        }
      } catch {
        if (pollCount < maxPolls) setTimeout(verifyAlpacaExecution, 800);
      }
    };

    setTimeout(verifyAlpacaExecution, 500);
    return true;
  } catch (err: any) {
    const errMsg = `Routing Error: ${err.message || 'Gateway unreachable'}`;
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
      latencyMs: 0,
      strategyVersion: signal.strategyVersion || 'ORB_BREAKOUT_V1',
      verificationStatus: 'UNVERIFIED',
      signalId: signal.id
    };
    ctx.setOrderHistory((prev) => [failedOrder, ...prev]);
    ctx.setActiveOrderResult({ symbol: signal.symbol, direction: signal.direction, quantity: liveQuantity, price: signal.entryPrice, errorMsg: errMsg });
    ctx.triggerUserFeedback(`Routing Error: ${err.message}`, true);
    ctx.addToast('ERROR', 'Gateway Network Error', `Could not route order to Alpaca: ${err.message}`);
    return false;
  } finally {
    ctx.setIsOrderModalOpen(true);
  }
}
