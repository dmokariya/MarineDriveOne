import React, { useRef } from 'react';
import { useStableInterval } from './useStableInterval.js';
import { reportWorker } from '../utils/automationHealth.js';
import { ActivePosition, TradeOrder, LiveTradeSignal, EvidenceVerificationStatus, ZerodhaApiCredentials, LogType } from '../types.js';
import { lookupLiveQuote } from '../utils/quoteLookup.js';
import { evaluateAllOpenPositionsRisk } from '../utils/positionRiskGuardian.js';
import { prepareShadowPositionEntry, prepareShadowPositionExit } from '../utils/shadowExecutionPreparation.js';
import { constructLivePosition } from '../utils/livePositionConstructor.js';
import { recordClosedTradeToJournal } from '../utils/quantMemory.js';
import { emitEvidenceSafely } from '../utils/executionBoundary.js';
import { syncEmpiricalOutcomesFromServer } from '../utils/probabilityCalibrator.js';
import { registerClosedTradeForCounterfactual } from '../utils/opportunityReplay.js';
import { getTerminalAuthHeaders } from '../utils/authSession.js';
import { normalizeBrokerOrderStatus, resolveZerodhaEntryRequest } from '../utils/zerodhaOrderNormalization.js';
import { executeAlpacaLiveEntry } from '../utils/alpacaEntryExecution.js';
import { executeAlpacaLiveExit } from '../utils/alpacaExitExecution.js';
import { shadowLifecycleTracker } from '../utils/shadowLifecycleTracker.js';
import { resolveLinkedComboExits } from '../utils/dualLegComboExit.js';
import { buildExceptionalManagementPolicy, classifyOpportunity } from '../utils/exceptionalOpportunity.js';
import { evaluatePortfolioRiskGovernor } from '../utils/portfolioRiskGovernor.js';
import { isEntryVerifiedShadowPosition } from '../utils/shadowEvidence.js';

export interface UsePositionManagerProps {
  tradingMode: 'SHADOW' | 'LIVE';
  zerodhaCreds: ZerodhaApiCredentials;
  activeBrokerKind?: 'ALPACA' | 'ZERODHA';
  quotes: Record<string, any>;
  positions: ActivePosition[];
  setPositions: React.Dispatch<React.SetStateAction<ActivePosition[]>>;
  orderHistory: TradeOrder[];
  setOrderHistory: React.Dispatch<React.SetStateAction<TradeOrder[]>>;
  recentlyExitedSymbols: Record<string, { exitPrice: number; reason: string; exitedAt: string; exitedAtMs?: number }>;
  setRecentlyExitedSymbols: React.Dispatch<React.SetStateAction<Record<string, { exitPrice: number; reason: string; exitedAt: string; exitedAtMs?: number }>>>;
  setLastTradeTimestampMs: React.Dispatch<React.SetStateAction<number>>;
  setActiveOrderResult: React.Dispatch<React.SetStateAction<any>>;
  setIsOrderModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  addLog: (type: LogType, message: string, symbol?: string) => void;
  addToast: (type: 'SUCCESS' | 'ERROR' | 'INFO' | 'WARNING', title: string, message: string) => void;
  triggerUserFeedback: (msg: string, isError?: boolean) => void;
  handleDiscardAndRefreshTrade: (signalId: string, symbol: string) => void;
  handleFetchLiveQuotes: (isAuto?: boolean) => Promise<void>;
}

export function usePositionManager({
  tradingMode,
  zerodhaCreds,
  activeBrokerKind = 'ZERODHA',
  quotes,
  positions,
  setPositions,
  orderHistory,
  setOrderHistory,
  recentlyExitedSymbols,
  setRecentlyExitedSymbols,
  setLastTradeTimestampMs,
  setActiveOrderResult,
  setIsOrderModalOpen,
  addLog,
  addToast,
  triggerUserFeedback,
  handleDiscardAndRefreshTrade,
  handleFetchLiveQuotes
}: UsePositionManagerProps) {

  // Continuous Risk Guardian Loop (SL, TSL, Target, Time-Stop)
  const exitsInFlight = useRef(new Set<string>());
  const latestQuotes = useRef(quotes);
  latestQuotes.current = quotes;
  useStableInterval(() => {
      const openIds = new Set(positions.filter(p => p.status === 'OPEN').map(p => p.id));
      for (const id of exitsInFlight.current) if (!openIds.has(id)) exitsInFlight.current.delete(id);
      const { updatedPositions, triggeredExits } = evaluateAllOpenPositionsRisk(positions, quotes);
      reportWorker('exit', `${openIds.size} open; ${triggeredExits.length} exit triggers; ${exitsInFlight.current.size} exits pending. Missing quotes defer evaluation.`);

      if (updatedPositions && updatedPositions.length > 0) {
        const updateMap = new Map(updatedPositions.map((u) => [u.id, u]));
        setPositions((prev) =>
          prev.map((p) => {
            const update = updateMap.get(p.id);
            if (!update) return p;
            return {
              ...p,
              trailingStopLossPrice: update.trailingStopLossPrice || p.trailingStopLossPrice,
              isBreakevenLocked: update.isBreakevenLocked,
              breakevenLockedPrice: update.breakevenLockedPrice,
              holdingTimeMins: update.holdingTimeMins ?? p.holdingTimeMins
            };
          })
        );
      }

      for (const exit of triggeredExits) {
        if (exitsInFlight.current.has(exit.position.id)) continue;
        exitsInFlight.current.add(exit.position.id);
        addLog(
          'SIGNAL',
          `🛡️ [RISK GUARDIAN AUTO-EXIT] ${exit.position.symbol} (${exit.position.direction}): ${exit.description}`,
          exit.position.symbol
        );
        addToast(
          exit.exitReason === 'TARGET_HIT' ? 'SUCCESS' : 'WARNING',
          `Risk Guardian: ${exit.exitReason.replace(/_/g, ' ')}`,
          exit.description
        );
        void Promise.resolve(handleExitPosition(exit.position, exit.exitReason))
          .catch((err: any) => {
            console.warn('[RiskGuardian] Exit execution failed:', err?.message || err);
          })
          .finally(() => {
            // A Live POST response is not a confirmed fill; never resubmit on the next tick.
            // Keep its reservation until the position disappears through fill/reconciliation.
            if (exit.position.mode === 'SHADOW') exitsInFlight.current.delete(exit.position.id);
          });
      }
  }, 2000);

  // Execute Shadow Paper Trade
  const handleExecuteSignalShadow = async (signal: LiveTradeSignal, origin: 'MANUAL' | 'AUTO' = 'MANUAL'): Promise<boolean> => {
    const now = Date.now();
    const exp = signal.expiresAtMs || ((signal.generatedAtMs || (now - 180000)) + 15 * 60000);
    if (now >= exp) {
      addLog('THROTTLE', `Setup for ${signal.symbol} is expired. Recalibrating fresh live quote...`, signal.symbol);
      handleDiscardAndRefreshTrade(signal.id, signal.symbol);
      return false;
    }

    // Explicit 250ms paper latency assumption; refresh quote at execution, not signal time.
    await new Promise(resolve => setTimeout(resolve, 250));
    if (Date.now() >= exp) return false;
    const q = lookupLiveQuote(signal.symbol, signal.zerodhaPayload?.tradingsymbol, latestQuotes.current);
    const isLtpAvail = !!(q && typeof q.lastPrice === 'number' && q.lastPrice > 0 && q.isLtpAvailable !== false);

    if (!isLtpAvail) {
      addLog('REJECT', `Real Zerodha LTP is unavailable for ${signal.symbol}. Trade entry blocked.`, signal.symbol);
      if (origin === 'MANUAL') {
        addToast('ERROR', 'Trade Blocked (Fail-Closed)', `Verified Zerodha quote missing for ${signal.symbol}.`);
      }
      return false;
    }

    const prep = prepareShadowPositionEntry(signal, q, Date.now());
    if (!prep.approved) {
      addLog('REJECT', `Shadow execution blocked (UNVERIFIED / NO TRADE): ${prep.blockReason}`, signal.symbol);
      if (origin === 'MANUAL') {
        addToast('ERROR', 'Shadow Trade Blocked', prep.blockReason || 'Unverified execution quote');
      }
      return false;
    }

    const shadowPortfolioRisk = evaluatePortfolioRiskGovernor({
      mode: 'SHADOW',
      activePositions: positions,
      candidate: {
        symbol: signal.symbol,
        underlying: signal.underlyingSymbol,
        direction: signal.direction,
        optionStyle: signal.optionStyle,
        entryPrice: prep.fillPrice,
        stopLossPrice: prep.slPrice,
        quantity: prep.quantity,
        lotSize: prep.resolvedLotSize,
        strategyVersion: signal.strategyVersion,
        eventState: signal.eventState,
        spreadPct: signal.spreadPct,
        liquidityVerified: prep.executableDepth >= prep.quantity
      }
    });
    if (!shadowPortfolioRisk.approved) {
      addLog('REJECT', `Portfolio Risk Governor blocked Shadow entry: ${shadowPortfolioRisk.reasonCodes.join(', ')}`, signal.symbol);
      fetch('/api/data-files/record-rejected-trade', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getTerminalAuthHeaders() },
        body: JSON.stringify({
          symbol: signal.symbol,
          rejectionReason: shadowPortfolioRisk.explanation,
          rejectionCategory: 'BAD_RISK_REWARD',
          rejectionDetail: shadowPortfolioRisk.reasonCodes.join(', '),
          score: signal.goldenGateScore || 0,
          delta: signal.greeks?.delta,
          rvol: signal.priceAction?.rvol || 0
        })
      }).catch((err: any) => {
        console.warn('[PositionManager] record-rejected-trade write failed:', err?.message || err);
      });
      return false;
    }
    const executionQuantity = shadowPortfolioRisk.adjustedQuantity || prep.quantity;

    const shadowOrderId = `SHD_${Date.now()}`;
    const timestamp = new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });

    const newOrder: TradeOrder = {
      id: shadowOrderId,
      timestamp,
      symbol: signal.symbol,
      tradingsymbol: signal.zerodhaPayload?.tradingsymbol || signal.symbol,
      type: 'LIMIT',
      side: signal.direction,
      quantity: executionQuantity,
      lotSizeAtEntry: prep.resolvedLotSize,
      price: prep.fillPrice,
      // Snapshot fill: no measured broker latency exists for a Shadow order.
      // Verification status will be determined after position evidence is validated (post-position-creation check in usePositionManager.ts)
      latencyMs: undefined,
      status: 'FILLED',
      mode: 'SHADOW',
      currentLtp: prep.currentLtp,
      unrealizedPnL: 0,
      unrealizedPnLPct: 0,
      origin,
      strategyVersion: signal.strategyVersion || 'ORB_BREAKOUT_V1',
      verificationStatus: 'VERIFIED_SHADOW',
      quoteSource: 'ALPACA_LIVE',
      signalId: signal.id,
      decisionId: `DEC_${Date.now()}`
    };

    setOrderHistory((prev) => [newOrder, ...prev]);

    const opportunityClassification = classifyOpportunity({
      rvol: signal.priceAction?.rvol,
      goldenGateScore: signal.goldenGateScore,
      spreadPct: signal.spreadPct,
      marketRegime: signal.marketRegime,
      volatilityRegime: signal.volatilityRegime,
      persistenceScore: signal.persistenceScore,
      breakoutStrengthPct: signal.breakoutStrengthPct,
      relativeStrengthRatio: signal.relativeStrengthRatio,
      breadthScore: signal.breadthScore,
      eventState: signal.eventState,
      eventContext: signal.eventContext,
      isExecutionVerified: true,
      liquidityVerified: prep.executableDepth >= executionQuantity && Number(signal.spreadPct || 0) <= 0.8
    });
    const exceptionalPolicy = buildExceptionalManagementPolicy({
      classification: opportunityClassification.classification,
      exceptionalManagementAllowed: opportunityClassification.exceptionalManagementAllowed,
      stopLossPrice: prep.slPrice,
      maxAllowedMins: 12
    });

    const newPos: ActivePosition = {
      id: `POS_SHD_${Date.now()}`,
      orderId: shadowOrderId,
      symbol: signal.symbol,
      tradingsymbol: signal.zerodhaPayload?.tradingsymbol || signal.symbol,
      exchange: q.exchange || signal.zerodhaPayload?.exchange || (signal.optionStyle === 'EQUITY' ? 'NSE' : 'NFO'),
      direction: signal.direction,
      quantity: executionQuantity,
      lotSizeAtEntry: prep.resolvedLotSize,
      entryPrice: prep.fillPrice,
      currentPrice: prep.currentLtp,
      highestPriceReached: prep.fillPrice,
      lowestPriceReached: prep.fillPrice,
      stopLossPrice: prep.slPrice,
      initialStopLossPrice: prep.slPrice,
      isBreakevenLocked: false,
      targetPrice: prep.tgPrice,
      trailingStopLossPrice: prep.slPrice,
      trailingDistancePct: 5.0,
      status: 'OPEN',
      mode: 'SHADOW',
      isPaper: true,
      origin,
      strategyVersion: signal.strategyVersion || 'VWAP_PULLBACK_V1',
      executionStrategyTag: signal.executionStrategyTag || 'SINGLE_DIRECTIONAL',
      legRoleTag: signal.legRoleTag,
      comboGroupId: signal.comboGroupId,
      isDualLeg: signal.executionStrategyTag === 'DUAL_STRANGLE_COMBO',
      winProbabilityPct: typeof signal.winProbabilityPct === 'number' && Number.isFinite(signal.winProbabilityPct)
        ? signal.winProbabilityPct
        : 0,
      unrealizedPnL: 0,
      unrealizedPnLPct: 0,
      pnlInR: 0,
      mfe: 0,
      mae: 0,
      distanceToSL: +(Math.abs(prep.currentLtp - prep.slPrice)).toFixed(2),
      distanceToTarget: +(Math.abs(prep.tgPrice - prep.currentLtp)).toFixed(2),
      timestamp,
      openedAtMs: Date.now(),
      holdingTimeMins: 0,
      maxAllowedMins: 12,
      durationFormatted: '00:00',
      isLtpAvailable: true,
      isStale: false,
      instrumentToken: prep.instrumentToken,
      expiryDate: q.expiry,
      bidPriceAtEntry: prep.bestBid,
      askPriceAtEntry: prep.bestAsk,
      executableDepthAtEntry: prep.executableDepth,
      entryDepth: (signal.direction === 'BUY' ? q?.depth?.sell : q?.depth?.buy)?.slice(0,5).map(l=>({price:Number(l.price),quantity:Number(l.quantity)})),
      entryQuoteTimestampMs: prep.entryQuoteTimestampMs,
      quoteSource: 'ALPACA_LIVE',
      entryTimeContext: {
        predictionVersion: 'entry-model-2026-08-31',
        marketRegime: signal.marketRegime,
        rvol: signal.priceAction?.rvol,
        vwap: signal.likelihoodCalculation?.technicalIndicatorsBreakdown?.vwap,
        rsi: signal.likelihoodCalculation?.technicalIndicatorsBreakdown?.rsi,
        atr: signal.atr,
        spreadPct: signal.spreadPct,
        goldenGateScore: signal.goldenGateScore,
        confidenceLevel: signal.confidenceLevel,
        kellyOptimalFraction: signal.kellyFraction,
        keyMarketLevels: signal.keyMarketLevels,
        opportunityClassification: opportunityClassification.classification,
        opportunityClassificationReasons: opportunityClassification.reasons,
        eventState: opportunityClassification.eventState,
        exceptionalManagementActivated: exceptionalPolicy.enabled,
        exceptionalRunnerPolicy: exceptionalPolicy,
        portfolioRiskGovernor: shadowPortfolioRisk
      }
    };
    Object.assign(newPos, {
      opportunityClassification: opportunityClassification.classification,
      opportunityClassificationReasons: opportunityClassification.reasons,
      eventState: opportunityClassification.eventState,
      exceptionalManagementActivated: exceptionalPolicy.enabled,
      exceptionalRunnerPolicy: exceptionalPolicy,
      portfolioRiskGovernor: shadowPortfolioRisk
    });

    setPositions((prev) => [newPos, ...prev]);
    const nowFillMs = Date.now();
    setLastTradeTimestampMs(nowFillMs);
    try {
      localStorage.setItem('marinedrive_last_trade_time_ms', nowFillMs.toString());
    } catch {}
    // Phase 2 validation: only proceed if the freshly created position has
    // complete ENTRY evidence. Exit evidence is validated at closure (via
    // isVerifiedShadowPosition in quantMemory), so it must not be required here.
    const positionVerified = isEntryVerifiedShadowPosition(newPos);
    if (!positionVerified) {
      addLog('REJECT', `Shadow entry blocked: incomplete entry evidence proof for ${signal.symbol}`, signal.symbol);
      // Remove the unverified position and mark order as rejected
      setPositions((prev) => prev.filter((p) => p.id !== newPos.id));
      setOrderHistory((prev) => prev.map((o) =>
        o.id === shadowOrderId ? { ...o, status: 'REJECTED', verificationStatus: 'UNVERIFIED', rejectionReason: 'Incomplete shadow evidence proof' } : o
      ));
      shadowLifecycleTracker.registerShadowExecution(newPos); // still register for audit
      setTimeout(() => handleFetchLiveQuotes(true), 50);
      addLog('FILL_BUY', `⚡ Shadow Trade Blocked (entry evidence incomplete): ${signal.symbol}`, signal.symbol);
      addToast('ERROR', 'Shadow Trade Blocked', `Entry evidence incomplete for ${signal.symbol}. Check fresh quotes and depth.`);
      return true;
    }
    shadowLifecycleTracker.registerShadowExecution(newPos);
    setTimeout(() => handleFetchLiveQuotes(true), 50);
    addLog('FILL_BUY', `⚡ Shadow Trade Executed: ${signal.symbol} (${executionQuantity} Qty @ $${prep.fillPrice.toFixed(2)})`, signal.symbol);
    addToast('SUCCESS', 'Shadow Order Executed', `${signal.symbol}: ${executionQuantity} Qty @ $${prep.fillPrice.toFixed(2)}`);

    try {
      const res = await fetch('/api/data-files/log-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getTerminalAuthHeaders() },
        body: JSON.stringify({
          mode: 'SHADOW',
          order: newOrder
        })
      });
      if (!res.ok) {
        console.warn(`[usePositionManager] Failed to log shadow order (${res.status} ${res.statusText})`);
      }
    } catch (err: any) {
      console.warn('[usePositionManager] Network error logging shadow order:', err?.message || err);
    }
    return true;
  };

  // Execute Order on Live Alpaca (US broker, server-env keys)
  const handleExecuteSignalOnAlpaca = async (signal: LiveTradeSignal, origin: 'MANUAL' | 'AUTO' = 'MANUAL'): Promise<boolean> => {
    const now = Date.now();
    const exp = signal.expiresAtMs || ((signal.generatedAtMs || (now - 180000)) + 15 * 60000);
    if (signal.status === 'DISCARDED' || now >= exp) {
      triggerUserFeedback(`⛔ Execution Blocked (Fail-Closed): Trade setup for ${signal.symbol} is expired/discarded. Recalibrating fresh setup with current LTP...`, true);
      addToast('WARNING', 'Expired Setup Blocked', `Setup for ${signal.symbol} is expired. Recalibrating fresh live quote...`);
      handleDiscardAndRefreshTrade(signal.id, signal.symbol);
      return false;
    }
    if (tradingMode === 'SHADOW') {
      return handleExecuteSignalShadow(signal, origin);
    }
    return executeAlpacaLiveEntry(signal, origin, {
      positions,
      setPositions,
      setOrderHistory,
      setActiveOrderResult,
      setIsOrderModalOpen,
      setLastTradeTimestampMs,
      addLog,
      addToast,
      triggerUserFeedback
    });
  };

  // Execute Order on Live Zerodha Kite
  const handleExecuteSignalOnZerodha = async (signal: LiveTradeSignal, origin: 'MANUAL' | 'AUTO' = 'MANUAL'): Promise<boolean> => {
    if (activeBrokerKind === 'ALPACA') {
      return handleExecuteSignalOnAlpaca(signal, origin);
    }
    const now = Date.now();
    const exp = signal.expiresAtMs || ((signal.generatedAtMs || (now - 180000)) + 15 * 60000);
    if (signal.status === 'DISCARDED' || now >= exp) {
      triggerUserFeedback(`⛔ Execution Blocked (Fail-Closed): Trade setup for ${signal.symbol} is expired/discarded. Recalibrating fresh setup with current LTP...`, true);
      addToast('WARNING', 'Expired Setup Blocked', `Setup for ${signal.symbol} is expired. Recalibrating fresh live quote...`);
      handleDiscardAndRefreshTrade(signal.id, signal.symbol);
      return false;
    }

    const { lotSize, quantity: qty, tradingsymbol, exchange, transactionType, orderType, product } = resolveZerodhaEntryRequest(signal);

    if (tradingMode === 'SHADOW') {
      return handleExecuteSignalShadow(signal, origin);
    }

    const livePortfolioRisk = evaluatePortfolioRiskGovernor({
      mode: 'LIVE',
      activePositions: positions,
      candidate: {
        symbol: signal.symbol,
        underlying: signal.underlyingSymbol,
        direction: transactionType,
        optionStyle: signal.optionStyle,
        entryPrice: signal.entryPrice,
        stopLossPrice: signal.stopLossPrice,
        quantity: qty,
        lotSize,
        strategyVersion: signal.strategyVersion,
        eventState: signal.eventState,
        spreadPct: signal.spreadPct,
        liquidityVerified: signal.executionVerdict === 'EXECUTE_ORDER'
      }
    });
    if (!livePortfolioRisk.approved) {
      triggerUserFeedback(`⛔ Live blocked by Portfolio Risk Governor: ${livePortfolioRisk.reasonCodes.join(', ')}`, true);
      addToast('ERROR', 'Portfolio Risk Block', livePortfolioRisk.explanation);
      addLog('SYSTEM', `LIVE ORDER BLOCKED BY PORTFOLIO RISK GOVERNOR: ${livePortfolioRisk.explanation}`, signal.symbol);
      return false;
    }
    const liveQuantity = livePortfolioRisk.adjustedQuantity || qty;

    const keyToUse = zerodhaCreds.apiKey || localStorage.getItem('zerodha_api_key') || '';
    const tokenToUse = zerodhaCreds.accessToken || sessionStorage.getItem('zerodha_access_token') || '';

    if (!keyToUse || !tokenToUse) {
      const authError = "Order not sent: Zerodha Kite session is not connected. Please click 'LOG IN WITH ZERODHA KITE' in the top header or switch to 'SHADOW MODE' to paper trade.";
      setActiveOrderResult({
        symbol: signal.symbol,
        direction: transactionType,
        quantity: liveQuantity,
        price: signal.entryPrice,
        errorMsg: authError
      });
      setIsOrderModalOpen(true);
      triggerUserFeedback(authError, true);
      addToast('ERROR', 'Zerodha Session Required', authError);
      addLog('SYSTEM', `ORDER BLOCKED: ${authError}`, signal.symbol);
      return false;
    }

    addLog('FILL_BUY', `Routing ${transactionType} order for ${signal.symbol} (${liveQuantity} Qty, ${Math.round(liveQuantity / lotSize)} Lot${Math.round(liveQuantity / lotSize) > 1 ? 's' : ''}) to Zerodha...`, signal.symbol);
    addToast('INFO', 'Order Routing Initiated', `Routing ${transactionType} ${liveQuantity} Qty (${Math.round(liveQuantity / lotSize)} Lot${Math.round(liveQuantity / lotSize) > 1 ? 's' : ''}) of ${signal.symbol} to Zerodha Kite API...`);

    try {
      const res = await fetch('/api/zerodha/execute-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getTerminalAuthHeaders() },
        body: JSON.stringify({
          apiKey: keyToUse,
          accessToken: tokenToUse,
          tradingsymbol,
          exchange,
          transaction_type: transactionType,
          quantity: liveQuantity,
          order_type: orderType,
          product,
          price: signal.entryPrice
        })
      });

      let json: any;
      try {
        const text = await res.text();
        json = JSON.parse(text);
      } catch {
        json = {
          success: false,
          message: `Gateway returned status ${res.status} ${res.statusText}. Please verify Kite session.`
        };
      }

      if (json.success && json.orderId) {
        const orderId = json.orderId;
        setActiveOrderResult({
          orderId,
          symbol: signal.symbol,
          direction: transactionType,
          quantity: liveQuantity,
          price: signal.entryPrice
        });

        const initialOrder: TradeOrder = {
          id: orderId,
          symbol: signal.symbol,
          side: transactionType,
          type: orderType,
          price: signal.entryPrice,
          quantity: liveQuantity,
          status: 'PENDING',
          timestamp: new Date().toLocaleTimeString(),
          latencyMs: 120,
          origin,
          strategyVersion: signal.strategyVersion || 'ORB_BREAKOUT_V1',
          verificationStatus: 'UNVERIFIED',
          signalId: signal.id,
          decisionId: `DEC_${Date.now()}`
        };
        setOrderHistory((prev) => [initialOrder, ...prev]);
        addLog('API_ACK', `Order submitted to Zerodha (ID: ${orderId}). Status: PENDING execution confirmation.`, signal.symbol);

        let pollCount = 0;
        const maxPolls = 8;

        const verifyBrokerExecution = async () => {
          pollCount++;
          try {
            const statusRes = await fetch(`/api/zerodha/order-status?orderId=${orderId}&apiKey=${encodeURIComponent(keyToUse)}&accessToken=${encodeURIComponent(tokenToUse)}`);
            const statusData = await statusRes.json();
            
            const { status: verifiedStatus, filledQuantity: filledQty, averagePrice: executedAvgPrice, statusMessage } =
              normalizeBrokerOrderStatus(statusData, liveQuantity, signal.entryPrice);

            if (verifiedStatus === 'COMPLETE') {
              setOrderHistory((prev) =>
                prev.map((ord) => ord.id === orderId ? { ...ord, status: 'FILLED', price: executedAvgPrice, quantity: filledQty, filledAt: new Date().toLocaleTimeString() } : ord)
              );

              fetch('/api/data-files/record-order', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...getTerminalAuthHeaders() },
                body: JSON.stringify({
                  mode: 'LIVE',
                  orderId,
                  symbol: signal.symbol,
                  tradingsymbol,
                  exchange,
                  direction: transactionType,
                  quantity: filledQty,
                  price: executedAvgPrice,
                  orderType,
                  product,
                  status: 'FILLED',
                  latencyMs: 120,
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
                tradingsymbol,
                exchange,
                transactionType,
                filledQty,
                executedAvgPrice,
                origin
              });
              Object.assign(newPos, {
                portfolioRiskGovernor: livePortfolioRisk,
                entryTimeContext: {
                  ...newPos.entryTimeContext,
                  portfolioRiskGovernor: livePortfolioRisk
                }
              });

              setPositions((prev) => [newPos, ...prev.filter((p) => p.symbol !== signal.symbol)]);
              const nowFillMs = Date.now();
              setLastTradeTimestampMs(nowFillMs);
              localStorage.setItem('marinedrive_last_trade_time_ms', nowFillMs.toString());

              addLog('API_ACK', `ZERODHA ORDER FILLED! Order ID: ${orderId}. ${signal.symbol} (${filledQty} Qty @ $${executedAvgPrice})`, signal.symbol);
              triggerUserFeedback(`✓ Order Executed: ${signal.symbol} (${filledQty} Qty @ $${executedAvgPrice}). Order ID: ${orderId}`);
              addToast('SUCCESS', 'Order Filled on Zerodha', `Order ID: ${orderId}. ${signal.symbol} (${filledQty} Qty @ $${executedAvgPrice}) is now ACTIVE.`);
            } else if (verifiedStatus === 'REJECTED' || verifiedStatus === 'CANCELLED') {
              setOrderHistory((prev) =>
                prev.map((ord) => ord.id === orderId ? { ...ord, status: 'REJECTED', rejectionReason: statusMessage || 'Broker rejected order' } : ord)
              );
              addLog('SYSTEM', `❌ ZERODHA ORDER ${verifiedStatus}: Order ${orderId} rejected by broker. ${statusMessage}`, signal.symbol);
              triggerUserFeedback(`Order ${orderId} ${verifiedStatus}: ${statusMessage}`, true);
              addToast('ERROR', `Order ${verifiedStatus}`, `Broker rejected Order ${orderId}: ${statusMessage || 'Order rejected by exchange.'}`);
            } else if (pollCount < maxPolls) {
              setTimeout(verifyBrokerExecution, 600);
            }
          } catch {
            if (pollCount < maxPolls) {
              setTimeout(verifyBrokerExecution, 800);
            }
          }
        };

        setTimeout(verifyBrokerExecution, 500);
        return true;
      } else {
        const rejectionMsg = json.message || 'Zerodha rejection: Order could not be placed on Kite.';
        const failedOrder: TradeOrder = {
          id: `REJ_${Date.now()}`,
          symbol: signal.symbol,
          side: transactionType,
          type: orderType,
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
        setOrderHistory((prev) => [failedOrder, ...prev]);

        setActiveOrderResult({
          symbol: signal.symbol,
          direction: transactionType,
          quantity: liveQuantity,
          price: signal.entryPrice,
          errorMsg: rejectionMsg
        });
        triggerUserFeedback(`Order Failed: ${rejectionMsg}`, true);
        addToast('ERROR', 'Order Execution Error', rejectionMsg);
        addLog('SYSTEM', `ZERODHA REJECT: ${rejectionMsg}`, signal.symbol);
        return false;
      }
    } catch (err: any) {
      const errMsg = `Routing Error: ${err.message || 'Gateway unreachable'}`;
      const failedOrder: TradeOrder = {
        id: `ERR_${Date.now()}`,
        symbol: signal.symbol,
        side: transactionType,
        type: orderType,
        price: signal.entryPrice,
        quantity: qty,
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
      setOrderHistory((prev) => [failedOrder, ...prev]);

      setActiveOrderResult({
        symbol: signal.symbol,
        direction: transactionType,
        quantity: qty,
        price: signal.entryPrice,
        errorMsg: errMsg
      });
      triggerUserFeedback(`Routing Error: ${err.message}`, true);
      addToast('ERROR', 'Gateway Network Error', `Could not route order to Zerodha: ${err.message}`);
      return false;
    } finally {
      setIsOrderModalOpen(true);
    }
  };

  // Exit Position
  const handleExitPosition = async (pos: ActivePosition, customReasonText?: string) => {
    // SHADOW PAPER TRADING EXIT HANDLER
    if (tradingMode === 'SHADOW' || (pos.orderId && pos.orderId.startsWith('SHADOW-')) || (pos.orderId && pos.orderId.startsWith('SHD_'))) {
      const quote = lookupLiveQuote(pos.symbol, pos.tradingsymbol, quotes);
      const prepExit = prepareShadowPositionExit(pos, quote, customReasonText);

      const posToRecord: ActivePosition = {
        ...pos,
        currentPrice: prepExit.executableExitPrice,
        exitInstrumentToken: prepExit.exitInstrumentToken,
        bidPriceAtExit: prepExit.bidPriceAtExit,
        askPriceAtExit: prepExit.askPriceAtExit,
        executableDepthAtExit: prepExit.executableDepthAtExit,
        exitDepth: (pos.direction === 'BUY' ? quote?.depth?.buy : quote?.depth?.sell)?.slice(0,5).map(l=>({price:Number(l.price),quantity:Number(l.quantity)})),
        exitQuoteTimestampMs: prepExit.exitQuoteTimestampMs,
        quoteSource: pos.quoteSource === 'ALPACA_LIVE' && prepExit.hasVerifiedExitEvidence ? 'ALPACA_LIVE' : 'ESTIMATED_TICK'
      };

      const journalEvidence = emitEvidenceSafely('JOURNAL', () => recordClosedTradeToJournal(posToRecord, prepExit.exitReason));
      const closedRecord = journalEvidence.ok ? journalEvidence.value : { realizedPnL: 0, realizedPnLPct: 0 };
      emitEvidenceSafely('COUNTERFACTUAL', () => { registerClosedTradeForCounterfactual(posToRecord, prepExit.executableExitPrice, prepExit.exitReason, closedRecord.realizedPnL); return true; });
      syncEmpiricalOutcomesFromServer().catch((err: any) => {
        console.warn('[PositionManager] Server outcome sync failed (local evidence retained):', err?.message || err);
      });

      setOrderHistory((prev) =>
        prev.map((o) => {
          if (o.id === pos.orderId || (o.symbol === pos.symbol && o.status === 'FILLED')) {
            return {
              ...o,
              status: 'EXITED',
              exitPrice: prepExit.executableExitPrice,
              realizedPnL: closedRecord.realizedPnL,
              realizedPnLPct: closedRecord.realizedPnLPct,
              closedAtMs: Date.now(),
              exitReason: prepExit.exitReason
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
          tradingMode: 'SHADOW',
          status: 'EXITED',
          exitPrice: prepExit.executableExitPrice,
          realizedPnL: closedRecord.realizedPnL,
          realizedPnLPct: closedRecord.realizedPnLPct,
          exitReason: prepExit.exitReason,
          closedAtMs: Date.now()
        })
      }).catch((err: any) => {
        console.warn('[PositionManager] log-order write (shadow) failed:', err?.message || err);
      });

      setRecentlyExitedSymbols((prev) => ({
        ...prev,
        [pos.symbol]: {
          exitPrice: prepExit.executableExitPrice,
          reason: prepExit.exitReason,
          exitedAt: new Date().toLocaleTimeString(),
          exitedAtMs: Date.now()
        }
      }));

      setPositions((prev) => prev.filter((p) => p.id !== pos.id));

      // GG-025: Linked Combo Auto-Exit for paired legs
      const linkedCombo = resolveLinkedComboExits(pos, positions, prepExit.exitReason);
      if (linkedCombo.linkedPositionsToExit.length > 0) {
        for (const linkedPos of linkedCombo.linkedPositionsToExit) {
          if (!exitsInFlight.current.has(linkedPos.id)) {
            exitsInFlight.current.add(linkedPos.id);
            addLog('SIGNAL', `⛓️ [LINKED COMBO EXIT] Triggering paired exit for ${linkedPos.symbol} due to ${pos.symbol} exit`, linkedPos.symbol);
            setTimeout(() => {
              void handleExitPosition(linkedPos, linkedCombo.reason);
            }, 100);
          }
        }
      }

      addLog('FILL_SELL', `[🟢 SHADOW SIMULATION] Paper position exited: ${pos.symbol} @ $${prepExit.executableExitPrice}. Net Realized P&L: $${closedRecord.realizedPnL.toFixed(2)} (${prepExit.exitReason})`, pos.symbol);
      triggerUserFeedback(`✓ [SHADOW TRADING] Exited ${pos.symbol} @ $${prepExit.executableExitPrice}. Net Realized P&L: $${closedRecord.realizedPnL.toFixed(2)}`);
      addToast(
        closedRecord.realizedPnL >= 0 ? 'SUCCESS' : 'WARNING',
        'Shadow Position Exited',
        `[SHADOW] Exited ${pos.symbol} (${pos.quantity} Qty @ $${prepExit.executableExitPrice}). Net P&L: $${closedRecord.realizedPnL.toFixed(2)} (${prepExit.exitReason}).`
      );
      return;
    }

    if (activeBrokerKind === 'ALPACA') {
      return executeAlpacaLiveExit(pos, customReasonText, {
        setPositions,
        setOrderHistory,
        setRecentlyExitedSymbols,
        addLog,
        addToast,
        triggerUserFeedback,
        triggerLinkedExits: (linkedPos: ActivePosition, reason: string) => {
          const linkedCombo = resolveLinkedComboExits(linkedPos, positions, reason);
          for (const linked of linkedCombo.linkedPositionsToExit) {
            if (!exitsInFlight.current.has(linked.id)) {
              exitsInFlight.current.add(linked.id);
              addLog('SIGNAL', `⛓️ [LINKED COMBO EXIT] Triggering paired Live exit for ${linked.symbol} due to ${linkedPos.symbol} exit`, linked.symbol);
              setTimeout(() => { void handleExitPosition(linked, linkedCombo.reason); }, 250);
            }
          }
        }
      });
    }

    // LIVE ZERODHA API EXIT HANDLER
    const exitDirection = pos.direction === 'BUY' ? 'SELL' : 'BUY';
    addLog('FILL_SELL', `Sending square-off order for ${pos.symbol} to Zerodha...`, pos.symbol);
    addToast('INFO', 'Square-Off Order Sent', `Closing position ${pos.symbol} (${pos.quantity} Qty @ $${pos.currentPrice})...`);

    const keyToUse = zerodhaCreds.apiKey || localStorage.getItem('zerodha_api_key') || '';
    const tokenToUse = zerodhaCreds.accessToken || sessionStorage.getItem('zerodha_access_token') || '';
    const isOpt = pos.symbol.includes('CE') || pos.symbol.includes('PE') || pos.exchange === 'NFO' || pos.exchange === 'BFO';

    try {
      const res = await fetch('/api/zerodha/execute-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getTerminalAuthHeaders() },
        body: JSON.stringify({
          apiKey: keyToUse,
          accessToken: tokenToUse,
          tradingsymbol: pos.tradingsymbol,
          exchange: pos.exchange,
          transaction_type: exitDirection,
          quantity: pos.quantity,
          order_type: isOpt ? 'LIMIT' : 'MARKET',
          product: isOpt ? 'NRML' : 'MIS',
          price: pos.currentPrice
        })
      });

      let json: any;
      try {
        const text = await res.text();
        json = JSON.parse(text);
      } catch {
        json = {
          success: false,
          message: `Server returned non-JSON (${res.status} ${res.statusText}).`
        };
      }

      if (json.success && json.orderId) {
        const exitOrderId = json.orderId;
        let exitPollCount = 0;
        const maxExitPolls = 8;

        const verifyExitFill = async () => {
          exitPollCount++;
          try {
            const statusRes = await fetch(
              `/api/zerodha/order-status?orderId=${exitOrderId}&apiKey=${encodeURIComponent(keyToUse)}&accessToken=${encodeURIComponent(tokenToUse)}`
            );
            const statusData = await statusRes.json();
            const { status: verifiedStatus, averagePrice: exitAvgPrice, filledQuantity: exitFilledQty } =
              normalizeBrokerOrderStatus(statusData, pos.quantity, pos.currentPrice, 'OPEN');

            if (verifiedStatus === 'COMPLETE') {
              const exitReason = customReasonText || 'MANUAL_SQUAREOFF';
              const posToRecord: ActivePosition = {
                ...pos,
                quantity: exitFilledQty,
                currentPrice: exitAvgPrice
              };
const journalEvidence = emitEvidenceSafely('JOURNAL', () => recordClosedTradeToJournal(posToRecord, exitReason));
      const closedRecord = journalEvidence.value ?? { realizedPnL: 0, realizedPnLPct: 0 };

              setOrderHistory((prev) =>
                prev.map((o) => {
                  if (o.id === pos.orderId || (o.symbol === pos.symbol && o.status === 'FILLED')) {
                    return {
                      ...o,
                      status: 'EXITED',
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
                console.warn('[PositionManager] log-order write (live) failed:', err?.message || err);
              });

              setRecentlyExitedSymbols((prev) => ({
                ...prev,
                [pos.symbol]: {
                  exitPrice: exitAvgPrice,
                  reason: exitReason,
                  exitedAt: new Date().toLocaleTimeString(),
                  exitedAtMs: Date.now()
                }
              }));

              if (exitFilledQty >= pos.quantity) {
                setPositions((prev) => prev.filter((p) => p.id !== pos.id));

                // GG-025: Linked Combo Auto-Exit for paired live legs
                const linkedCombo = resolveLinkedComboExits(pos, positions, exitReason);
                if (linkedCombo.linkedPositionsToExit.length > 0) {
                  for (const linkedPos of linkedCombo.linkedPositionsToExit) {
                    if (!exitsInFlight.current.has(linkedPos.id)) {
                      exitsInFlight.current.add(linkedPos.id);
                      addLog('SIGNAL', `⛓️ [LINKED COMBO EXIT] Triggering paired Live exit for ${linkedPos.symbol} due to ${pos.symbol} exit`, linkedPos.symbol);
                      setTimeout(() => {
                        void handleExitPosition(linkedPos, linkedCombo.reason);
                      }, 250);
                    }
                  }
                }
              } else {
                setPositions((prev) =>
                  prev.map((p) =>
                    p.id === pos.id ? { ...p, quantity: p.quantity - exitFilledQty } : p
                  )
                );
              }

              addLog('API_ACK', `POSITION EXITED ON ZERODHA! ${pos.symbol} (${exitFilledQty} Qty @ $${exitAvgPrice}). Net Realized P&L: $${closedRecord.realizedPnL.toFixed(2)}`, pos.symbol);
              triggerUserFeedback(`✓ Position Exited: ${pos.symbol} confirmed filled on Zerodha @ $${exitAvgPrice}. Net Realized P&L: $${closedRecord.realizedPnL.toFixed(2)}`);
              addToast(
                closedRecord.realizedPnL >= 0 ? 'SUCCESS' : 'WARNING',
                'Position Squared Off Confirmed',
                `Exited ${pos.symbol} (${exitFilledQty} Qty @ $${exitAvgPrice}). Net P&L: $${closedRecord.realizedPnL.toFixed(2)} (${exitReason}).`
              );
            } else if (exitPollCount < maxExitPolls) {
              setTimeout(verifyExitFill, 600);
            }
          } catch {
            if (exitPollCount < maxExitPolls) {
              setTimeout(verifyExitFill, 800);
            }
          }
        };

        setTimeout(verifyExitFill, 500);
      } else {
        triggerUserFeedback(`Exit Order Failed: ${json.message || 'Zerodha rejection'}`, true);
        addToast('ERROR', 'Square-Off Rejection', json.message || 'Zerodha rejected exit order.');
      }
    } catch (err: any) {
      addLog('SYSTEM', `Exit Order Error: ${err.message}`, pos.symbol);
      triggerUserFeedback(`Exit Order Error: ${err.message}`, true);
      addToast('ERROR', 'Exit Order Network Error', err.message);
    }
  };

  const handleForceRemovePosition = (pos: ActivePosition) => {
    const journalEvidence = emitEvidenceSafely('JOURNAL', () => recordClosedTradeToJournal(pos, 'MANUAL_CLOSED_ON_KITE_APP'));
    const closedRecord = journalEvidence.value ?? { realizedPnL: 0, realizedPnLPct: 0 };
    setPositions((prev) => prev.filter((p) => p.id !== pos.id));
    setRecentlyExitedSymbols((prev) => ({
      ...prev,
      [pos.symbol]: {
        exitPrice: pos.currentPrice,
        reason: 'MANUAL_CLOSED_ON_KITE_APP',
        exitedAt: new Date().toLocaleTimeString(),
        exitedAtMs: Date.now()
      }
    }));
    triggerUserFeedback(`Cleared ${pos.symbol} from active tracking desk. Net Realized P&L: $${closedRecord.realizedPnL.toFixed(2)}`);
    addToast('INFO', 'Position Cleared', `Removed ${pos.symbol} from active desk. Logged $${closedRecord.realizedPnL.toFixed(2)} to trade journal.`);
  };

  return {
    handleExecuteSignalShadow,
    handleExecuteSignalOnZerodha,
    handleExecuteSignalOnAlpaca,
    handleExitPosition,
    handleForceRemovePosition
  };
}
