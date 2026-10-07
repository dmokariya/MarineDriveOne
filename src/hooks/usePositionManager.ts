import React, { useRef } from 'react';
import { useStableInterval } from './useStableInterval.js';
import { reportWorker } from '../utils/automationHealth.js';
import { ActivePosition, TradeOrder, LiveTradeSignal, EvidenceVerificationStatus, LogType } from '../types.js';
import { lookupLiveQuote } from '../utils/quoteLookup.js';
import { mapAlpacaExchange } from '../utils/alpacaReconciliation.js';
import { evaluateAllOpenPositionsRisk } from '../utils/positionRiskGuardian.js';
import { prepareShadowPositionEntry, prepareShadowPositionExit } from '../utils/shadowExecutionPreparation.js';
import { constructLivePosition } from '../utils/livePositionConstructor.js';
import { recordClosedTradeToJournal, getQuantTradeJournal, type QuantTradeRecord } from '../utils/quantMemory.js';
import { findExistingClosureRecord } from '../utils/closureLifecycle.js';
import { emitEvidenceSafely } from '../utils/executionBoundary.js';
import { syncEmpiricalOutcomesFromServer } from '../utils/probabilityCalibrator.js';
import { registerClosedTradeForCounterfactual } from '../utils/opportunityReplay.js';
import { getTerminalAuthHeaders } from '../utils/authSession.js';
import { executeAlpacaLiveEntry } from '../utils/alpacaEntryExecution.js';
import { executeAlpacaLiveExit, executableExitLimitPrice } from '../utils/alpacaExitExecution.js';
import { listAlpacaPositions } from '../utils/alpacaOrderApi.js';
import { isShadowBookPosition } from '../utils/positionBook.js';
import { shadowLifecycleTracker } from '../utils/shadowLifecycleTracker.js';
import { resolveLinkedComboExits } from '../utils/dualLegComboExit.js';
import { buildExceptionalManagementPolicy, classifyOpportunity } from '../utils/exceptionalOpportunity.js';
import { evaluatePortfolioRiskGovernor } from '../utils/portfolioRiskGovernor.js';
import { isEntryVerifiedShadowPosition } from '../utils/shadowEvidence.js';
import { buildDecisionTimeSnapshot } from '../utils/decisionTimeSnapshot.js';
import { emitPositionExit, emitRealizedPnLThreshold } from '../utils/alertEmit.js';
import {
  buildEntryIntentKey,
  hasActiveEntryIntent,
  recordEntryIntent,
  pruneEntryIntents,
  type EntryIntentMap
} from '../utils/entryIntentLedger.js';
import { etDateKey } from '../utils/etClock.js';
import { resolveStrategyVersion } from '../utils/strategyAttribution.js';

export interface UsePositionManagerProps {
  tradingMode: 'SHADOW' | 'LIVE';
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
  const pendingExitRetries = useRef(new Set<string>());
  // Durable entry-intent ledger: one intent cannot create two economic entries,
  // and the reservation survives a refresh. Stale entries (position no longer
  // open) are ignored and pruned, so a closed trade never blocks a later re-entry.
  const entryIntentsRef = useRef<EntryIntentMap | null>(null);
  if (entryIntentsRef.current === null) {
    try {
      const raw = localStorage.getItem('marinedrive_entry_intents');
      const parsed = raw ? JSON.parse(raw) : {};
      entryIntentsRef.current = parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      entryIntentsRef.current = {};
    }
  }
  const persistEntryIntents = () => {
    try {
      localStorage.setItem('marinedrive_entry_intents', JSON.stringify(entryIntentsRef.current || {}));
    } catch {
      // Blocked/quota storage: the reservation degrades to in-memory only.
    }
  };
  const latestQuotes = useRef(quotes);
  latestQuotes.current = quotes;
  useStableInterval(() => {
      const openIds = new Set(positions.filter(p => p.status === 'OPEN').map(p => p.id));
      for (const id of exitsInFlight.current) if (!openIds.has(id)) exitsInFlight.current.delete(id);
      // Prune stale entry intents (closed/crashed) so they never block re-entry.
      const prunedIntents = pruneEntryIntents(entryIntentsRef.current || {}, openIds, Date.now());
      if (Object.keys(prunedIntents).length !== Object.keys(entryIntentsRef.current || {}).length) {
        entryIntentsRef.current = prunedIntents;
        persistEntryIntents();
      }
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
        // Reservation is owned centrally by handleExitPosition (single gate for
        // guardian + manual + linked exits); it is idempotent.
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
          });
      }
  }, 2000, true);

  // Execute Shadow Paper Trade
  const handleExecuteSignalShadow = async (signal: LiveTradeSignal, origin: 'MANUAL' | 'AUTO' = 'MANUAL'): Promise<boolean> => {
    const now = Date.now();
    const exp = signal.expiresAtMs || ((signal.generatedAtMs || (now - 180000)) + 15 * 60000);
    // A MANUAL operator may deliberately take an expired setup from the card; the
    // AUTOTRADER never trades an expired setup (AUTO stays fail-closed). The
    // authentic-quote gate below still applies to BOTH paths, so even an override
    // cannot enter a Shadow position without genuine live LTP/depth.
    const isExpired = now >= exp;
    if (isExpired && origin !== 'MANUAL') {
      addLog('THROTTLE', `Setup for ${signal.symbol} is expired. Recalibrating fresh live quote...`, signal.symbol);
      handleDiscardAndRefreshTrade(signal.id, signal.symbol);
      return false;
    }
    if (isExpired) {
      addLog('SYSTEM', `⚠️ MANUAL OVERRIDE: operator is deliberately taking the expired setup for ${signal.symbol}.`, signal.symbol);
    }

    // ONE INTENT = ONE ECONOMIC ENTRY. Block a duplicate/concurrent entry for the
    // same (mode, symbol, direction, strategy, ET session) while the prior
    // position is still open — durable across a refresh via the ledger.
    const intentKey = buildEntryIntentKey({
      mode: 'SHADOW',
      symbol: signal.symbol,
      direction: signal.direction,
      strategyVersion: signal.strategyVersion,
      sessionDateET: etDateKey(now)
    });
    const openIdsNow = new Set(positions.filter(p => p.status === 'OPEN').map(p => p.id));
    if (hasActiveEntryIntent(entryIntentsRef.current || {}, intentKey, openIdsNow)) {
      addLog('REJECT', `Duplicate entry blocked: an equivalent SHADOW intent for ${signal.symbol} is already open.`, signal.symbol);
      if (origin === 'MANUAL') {
        addToast('WARNING', 'Duplicate Entry Blocked', `${signal.symbol}: an equivalent position is already open.`);
      }
      return false;
    }

    // Explicit 250ms paper latency assumption; refresh quote at execution, not signal time.
    await new Promise(resolve => setTimeout(resolve, 250));
    if (Date.now() >= exp && origin !== 'MANUAL') return false;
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
          rvol: signal.priceAction?.rvol || 0,
          // SRV-006: without the evaluated price and the simulated target/stop the
          // record could never leave TRACKING (the server advances the outcome from
          // genuine quote prices, which requires these bounds).
          evaluatedPrice: prep.fillPrice,
          currentPrice: prep.fillPrice,
          simulatedTargetPrice: signal.targetPrice,
          simulatedStopLossPrice: signal.stopLossPrice,
          simulatedOutcomeStatus: 'TRACKING'
        })
      }).catch((err: any) => {
        console.warn('[PositionManager] record-rejected-trade write failed:', err?.message || err);
      });
      return false;
    }
    const executionQuantity = shadowPortfolioRisk.adjustedQuantity || prep.quantity;

    const shadowOrderId = `SHD_${Date.now()}`;
    const decisionId = `DEC_${Date.now()}`;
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
      strategyVersion: resolveStrategyVersion(signal.strategyVersion),
      // Determined AFTER the entry-evidence check below; never pre-labelled.
      verificationStatus: 'UNVERIFIED',
      quoteSource: prep.quoteSource,
      signalId: signal.id,
      decisionId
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
      exchange: mapAlpacaExchange(signal.zerodhaPayload?.tradingsymbol || signal.symbol, q.exchange || signal.zerodhaPayload?.exchange),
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
      signalId: signal.id,
      decisionId,
      strategyVersion: resolveStrategyVersion(signal.strategyVersion),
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
      mfePct: 0,
      maePct: 0,
      mfeR: 0,
      maeR: 0,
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
      quoteSource: prep.quoteSource,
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
      },
      decisionTimeSnapshot: buildDecisionTimeSnapshot({
        symbol: signal.symbol,
        marketRegime: signal.marketRegime,
        rvol: signal.priceAction?.rvol,
        atr: signal.atr,
        strategyVersion: signal.strategyVersion,
        predictionVersion: 'entry-model-2026-08-31',
        quoteSource: prep.quoteSource
      })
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
    // Entry evidence verified: only now label the order verified (exit proof is
    // validated at closure).
    setOrderHistory((prev) => prev.map((o) =>
      o.id === shadowOrderId ? { ...o, verificationStatus: 'VERIFIED_SHADOW' } : o
    ));
    entryIntentsRef.current = recordEntryIntent(entryIntentsRef.current || {}, intentKey, newPos.id, Date.now());
    persistEntryIntents();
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
    const isExpired = signal.status === 'DISCARDED' || now >= exp;
    // AUTO must never trade an expired/discarded setup; a MANUAL operator may
    // deliberately force it from the card. The live broker path still runs the
    // arm/auth/risk gates server-side before any order is placed.
    if (isExpired && origin !== 'MANUAL') {
      triggerUserFeedback(`⛔ Execution Blocked (Fail-Closed): Trade setup for ${signal.symbol} is expired/discarded. Recalibrating fresh setup with current LTP...`, true);
      addToast('WARNING', 'Expired Setup Blocked', `Setup for ${signal.symbol} is expired. Recalibrating fresh live quote...`);
      handleDiscardAndRefreshTrade(signal.id, signal.symbol);
      return false;
    }
    if (isExpired) {
      addLog('SYSTEM', `⚠️ MANUAL OVERRIDE: operator is deliberately taking the expired/discarded setup for ${signal.symbol}.`, signal.symbol);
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

  // Execute Order on Live (Alpaca, US broker). Single broker-aware entry point;
  // Zerodha/India execution was removed in the US teardown.
  const handleExecuteSignal = async (signal: LiveTradeSignal, origin: 'MANUAL' | 'AUTO' = 'MANUAL'): Promise<boolean> => {
    return handleExecuteSignalOnAlpaca(signal, origin);
  };

  // Exit Position
  const handleExitPosition = async (pos: ActivePosition, customReasonText?: string) => {
    // Single synchronous reservation gate for ALL exit paths (guardian, manual,
    // linked). Idempotent: a second call while an exit is in flight is ignored.
    if (exitsInFlight.current.has(pos.id)) {
      addLog('SYSTEM', `[EXIT SKIP] ${pos.symbol}: an exit is already in flight.`, pos.symbol);
      return;
    }
    exitsInFlight.current.add(pos.id);
    try {
    // SHADOW PAPER TRADING EXIT HANDLER. Only genuine simulation positions are
    // shadow-exited; a broker-held position is NEVER closed by the simulator, even
    // while the terminal is in SHADOW (GG-MD-EXEC-06 book isolation).
    if (isShadowBookPosition(pos)) {
      const quote = lookupLiveQuote(pos.symbol, pos.tradingsymbol, quotes);
      const prepExit = prepareShadowPositionExit(pos, quote, customReasonText);

      // GGMD-05: never fabricate a Shadow exit. Without a fresh, matching,
      // executable opposite-side quote the position stays OPEN — no realized
      // P&L, no journal outcome, no EXITED state, no counterfactual.
      if (!prepExit.approved) {
        const reason = prepExit.blockReason || 'No fresh executable exit quote.';
        addLog('SYSTEM', `[SHADOW EXIT DEFERRED] ${reason}`, pos.symbol);
        addToast('WARNING', 'Shadow Exit Deferred', `${pos.symbol}: ${reason} Position remains open pending a fresh executable quote.`);
        triggerUserFeedback(`⏸ [SHADOW] Exit for ${pos.symbol} deferred: ${reason}`);
        if (!pendingExitRetries.current.has(pos.id)) {
          pendingExitRetries.current.add(pos.id);
          setTimeout(() => {
            pendingExitRetries.current.delete(pos.id);
            void handleExitPosition(pos, customReasonText);
          }, 15_000);
        }
        return;
      }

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

      const existingClosure = findExistingClosureRecord(getQuantTradeJournal(), posToRecord, { fullQuantity: pos.quantity });
      let closedRecord: QuantTradeRecord;
      if (existingClosure) {
        closedRecord = existingClosure;
        addLog('SYSTEM', `↩️ ${pos.symbol}: closure ${existingClosure.id} already committed; reusing it (no duplicate evidence).`, pos.symbol);
      } else {
        const journalEvidence = emitEvidenceSafely('JOURNAL', () => recordClosedTradeToJournal(posToRecord, prepExit.exitReason));
        if (!journalEvidence.ok || !journalEvidence.value) {
          addLog('SYSTEM', '[SHADOW EXIT DEFERRED] Closed-trade record was not persisted. Position remains open.', pos.symbol);
          addToast('WARNING', 'Shadow Exit Deferred', `${pos.symbol}: closed-trade record not persisted. Position remains open.`);
          triggerUserFeedback(`⏸ [SHADOW] Exit for ${pos.symbol} deferred: closed-trade record not persisted.`);
          if (!pendingExitRetries.current.has(pos.id)) {
            pendingExitRetries.current.add(pos.id);
            setTimeout(() => {
              pendingExitRetries.current.delete(pos.id);
              void handleExitPosition(pos, customReasonText);
            }, 15_000);
          }
          return;
        }
        closedRecord = journalEvidence.value;
      }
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
      for (const linkedPos of linkedCombo.linkedPositionsToExit) {
        addLog('SIGNAL', `⛓️ [LINKED COMBO EXIT] Triggering paired exit for ${linkedPos.symbol} due to ${pos.symbol} exit`, linkedPos.symbol);
        setTimeout(() => {
          void handleExitPosition(linkedPos, linkedCombo.reason);
        }, 100);
      }

      addLog('FILL_SELL', `[🟢 SHADOW SIMULATION] Paper position exited: ${pos.symbol} @ $${prepExit.executableExitPrice}. Net Realized P&L: $${closedRecord.realizedPnL.toFixed(2)} (${prepExit.exitReason})`, pos.symbol);
      triggerUserFeedback(`✓ [SHADOW TRADING] Exited ${pos.symbol} @ $${prepExit.executableExitPrice}. Net Realized P&L: $${closedRecord.realizedPnL.toFixed(2)}`);
      addToast(
        closedRecord.realizedPnL >= 0 ? 'SUCCESS' : 'WARNING',
        'Shadow Position Exited',
        `[SHADOW] Exited ${pos.symbol} (${pos.quantity} Qty @ $${prepExit.executableExitPrice}). Net P&L: $${closedRecord.realizedPnL.toFixed(2)} (${prepExit.exitReason}).`
      );
      emitPositionExit(pos.symbol, prepExit.exitReason, closedRecord.realizedPnL, 'SHADOW');
      if (Math.abs(closedRecord.realizedPnL) >= 500) {
        emitRealizedPnLThreshold(closedRecord.realizedPnL, 500);
      }
      return;
    }

    // A broker-held position is not a simulation: it may only be exited with a
    // real LIVE order. Refuse to touch the broker while SHADOW is active.
    if (tradingMode !== 'LIVE') {
      addLog('SYSTEM', `[EXIT BLOCKED] ${pos.symbol} is a broker-held position; exiting it requires LIVE mode.`, pos.symbol);
      addToast('WARNING', 'Broker Position Exit Blocked', `${pos.symbol} is held at the broker. Switch to LIVE mode to exit it.`);
      triggerUserFeedback(`⛔ ${pos.symbol} is broker-held; switch to LIVE mode to exit.`, true);
      return;
    }

    return executeAlpacaLiveExit(pos, customReasonText, {
      setPositions,
      setOrderHistory,
      setRecentlyExitedSymbols,
      addLog,
      addToast,
      triggerUserFeedback,
      releaseExitReservation: (positionId: string) => { exitsInFlight.current.delete(positionId); },
      getExecutableExitLimitPrice: (p: ActivePosition) => {
        const q = lookupLiveQuote(p.symbol, p.tradingsymbol, quotes);
        return executableExitLimitPrice(p.direction, q?.depth);
      },
      triggerLinkedExits: (linkedPos: ActivePosition, reason: string) => {
        const linkedCombo = resolveLinkedComboExits(linkedPos, positions, reason);
        for (const linked of linkedCombo.linkedPositionsToExit) {
          addLog('SIGNAL', `⛓️ [LINKED COMBO EXIT] Triggering paired Live exit for ${linked.symbol} due to ${linkedPos.symbol} exit`, linked.symbol);
          setTimeout(() => { void handleExitPosition(linked, linkedCombo.reason); }, 250);
        }
      }
    });
    } finally {
      // SHADOW exits are synchronous from the local book: release the reservation
      // so a deferred retry can run. LIVE keeps it until releaseExitReservation
      // (terminal non-fill) or the position disappears.
      if (pos.mode === 'SHADOW') exitsInFlight.current.delete(pos.id);
    }
  };

  const handleForceRemovePosition = async (pos: ActivePosition) => {
    // F-11: broker truth before closure. Never journal a "closed" record for a
    // LIVE position the broker still holds.
    if (!isShadowBookPosition(pos)) {
      try {
        const res = await listAlpacaPositions();
        const stillHeld = res.positions.some((p: any) => String(p.symbol).toUpperCase() === pos.symbol.toUpperCase());
        if (stillHeld) {
          addToast('WARNING', 'Clear Blocked', `${pos.symbol} is still held at Alpaca — exit it first; not clearing.`);
          triggerUserFeedback(`⛔ ${pos.symbol} still held at the broker; clear blocked (no closure journaled).`, true);
          return;
        }
      } catch {
        addToast('WARNING', 'Clear Unconfirmed', `Could not confirm ${pos.symbol} is flat at Alpaca; not clearing.`);
        triggerUserFeedback(`⛔ Could not confirm ${pos.symbol} is flat at the broker; clear blocked.`, true);
        return;
      }
    }
    const existingClosure = findExistingClosureRecord(getQuantTradeJournal(), pos, { fullQuantity: pos.quantity });
    let closedRecord: QuantTradeRecord;
    if (existingClosure) {
      closedRecord = existingClosure;
      addLog('SYSTEM', `↩️ ${pos.symbol}: closure ${existingClosure.id} already committed; reusing it on manual clear (no duplicate evidence).`, pos.symbol);
    } else {
      const journalEvidence = emitEvidenceSafely('JOURNAL', () => recordClosedTradeToJournal(pos, 'MANUAL_CLEARED_DESK'));
      if (!journalEvidence.ok || !journalEvidence.value) {
        // Surface the failure instead of silently reporting a clean closure.
        addToast('WARNING', 'Closure Not Persisted', `${pos.symbol}: cleared from the desk, but the closure record was not persisted.`);
        addLog('SYSTEM', `[CLEAR] ${pos.symbol}: closure record NOT persisted; local clear only.`, pos.symbol);
      }
      closedRecord = journalEvidence.value ?? ({ realizedPnL: 0, realizedPnLPct: 0 } as QuantTradeRecord);
    }
    setPositions((prev) => prev.filter((p) => p.id !== pos.id));
    setRecentlyExitedSymbols((prev) => ({
      ...prev,
      [pos.symbol]: {
        exitPrice: pos.currentPrice,
        reason: 'MANUAL_CLEARED_DESK',
        exitedAt: new Date().toLocaleTimeString(),
        exitedAtMs: Date.now()
      }
    }));
    triggerUserFeedback(`Cleared ${pos.symbol} from active tracking desk. Net Realized P&L: $${closedRecord.realizedPnL.toFixed(2)}`);
    addToast('INFO', 'Position Cleared', `Removed ${pos.symbol} from active desk. Logged $${closedRecord.realizedPnL.toFixed(2)} to trade journal.`);
  };

  return {
    handleExecuteSignalShadow,
    handleExecuteSignal,
    handleExecuteSignalOnAlpaca,
    handleExitPosition,
    handleForceRemovePosition
  };
}
