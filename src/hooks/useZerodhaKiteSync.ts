import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  ActivePosition,
  TradeOrder,
  LiveTradeSignal,
  ZerodhaApiCredentials,
  LogType
} from '../types.js';
import { lookupLiveQuote, calculateRealtimePnL, calculateDynamicShadowMetrics } from '../utils/quoteLookup.js';
import {
  evaluateContractQuantMetrics,
  parseContractSymbol
} from '../utils/quantEngine.js';
import { getCounterfactualExits, getOpportunityReplays, updateReplayAndCounterfactualTicks } from '../utils/opportunityReplay.js';
import { getDynamicTradeableContracts } from '../data/contracts.js';
import { generateDualStranglePair } from '../utils/optionEngine.js';
import {
  ReconciliationReport,
  reconcileBrokerState
} from '../utils/brokerReconciliation.js';
import { KiteStreamTick, WebSocketConnectionStatus } from '../utils/kiteTickerManager.js';
import { useKiteTickerSync } from './useKiteTickerSync.js';
import { failedReconciliation, readReconciliationResponse } from '../utils/reconciliationHealth.js';
import { getTerminalAuthHeaders } from '../utils/authSession.js';
import { reportWorker } from '../utils/automationHealth.js';
import { useAlpacaStreamSync } from './useAlpacaStreamSync.js';
import { toNormalizedQuote, AlpacaStreamQuote } from '../utils/alpacaStreamManager.js';
import { listAlpacaPositions, listAlpacaOrders } from '../utils/alpacaOrderApi.js';
import { mapAlpacaPosition, mapAlpacaOrder } from '../utils/alpacaReconciliation.js';

export interface UseZerodhaKiteSyncProps {
  tradingMode: 'SHADOW' | 'LIVE';
  zerodhaCreds: ZerodhaApiCredentials;
  activeBrokerKind?: 'ALPACA' | 'ZERODHA';
  autoSyncQuotes: boolean;
  positions: ActivePosition[];
  setPositions: React.Dispatch<React.SetStateAction<ActivePosition[]>>;
  orderHistory: TradeOrder[];
  setOrderHistory: React.Dispatch<React.SetStateAction<TradeOrder[]>>;
  liveSignals: LiveTradeSignal[];
  setLiveSignals: React.Dispatch<React.SetStateAction<LiveTradeSignal[]>>;
  candlesCache: Record<string, any>;
  addLog: (type: LogType, message: string, symbol?: string) => void;
  addToast: (type: 'SUCCESS' | 'ERROR' | 'INFO' | 'WARNING', title: string, message: string) => void;
  triggerUserFeedback: (msg: string, isError?: boolean) => void;
}

export function useZerodhaKiteSync({
  tradingMode,
  zerodhaCreds,
  activeBrokerKind = 'ZERODHA',
  autoSyncQuotes,
  positions,
  setPositions,
  orderHistory,
  setOrderHistory,
  liveSignals,
  setLiveSignals,
  candlesCache,
  addLog,
  addToast,
  triggerUserFeedback
}: UseZerodhaKiteSyncProps) {
  const [quotes, setQuotes] = useState<Record<string, any>>({});
  const [spotIndices, setSpotIndices] = useState<Record<string, number>>({});
  const [quoteSource, setQuoteSource] = useState<string>('CONNECTING');
  const [lastQuoteSyncTime, setLastQuoteSyncTime] = useState<string>('');
  const [isFetchingQuotes, setIsFetchingQuotes] = useState<boolean>(false);
  const [isSyncingZerodha, setIsSyncingZerodha] = useState<boolean>(false);
  const [reconciliationReport, setReconciliationReport] = useState<ReconciliationReport | null>(null);
  const quoteFetchInFlightRef = useRef(false);
  const reconciliationInFlightRef = useRef(false);
  const brokerSyncInFlightRef = useRef(false);
  const lastHttpQuoteFetchMsRef = useRef(0);
  const quotesRef = useRef<Record<string, any>>({});
  const marketStateRef = useRef({ positions, orderHistory, liveSignals, spotIndices });

  useEffect(() => {
    marketStateRef.current = { positions, orderHistory, liveSignals, spotIndices };
  }, [positions, orderHistory, liveSignals, spotIndices]);

  const mergeStreamTicks = useCallback((ticks: KiteStreamTick[]) => {
    const nextQuotes = { ...quotesRef.current };
    let changed = false;
    const tickByToken = new Map<number, KiteStreamTick>();
    for (const tick of ticks) tickByToken.set(tick.instrumentToken, tick);
    for (const [key, existing] of Object.entries(nextQuotes)) {
      const token = Number((existing as any)?.instrumentToken);
      const tick = tickByToken.get(token);
      if (!tick) continue;
      nextQuotes[key] = {
        ...(existing as any),
        ...tick,
        depth: tick.depth || (existing as any).depth,
        source: 'ALPACA_LIVE',
        isLtpAvailable: tick.lastPrice > 0
      };
      changed = true;
    }
    if (!changed) return;
    quotesRef.current = nextQuotes;
    setQuotes(nextQuotes);
    setSpotIndices((previous) => {
      const next = { ...previous };
      const spotAliases: Record<string, string[]> = {
        SPY: ['SPY'],
        QQQ: ['QQQ'],
        DIA: ['DIA'],
        IWM: ['IWM'],
        'VIX': ['VIX', 'INDIAVIX']
      };
      for (const [canonical, aliases] of Object.entries(spotAliases)) {
        const quote = aliases.map(alias => nextQuotes[alias]).find(item => Number(item?.lastPrice) > 0);
        if (quote) next[canonical] = quote.lastPrice;
      }
      return next;
    });
    setPositions((previous) => previous.map((position) => {
      if (position.status !== 'OPEN') return position;
      const quote = lookupLiveQuote(position.symbol, position.tradingsymbol, nextQuotes);
      if (!quote || Number(quote.lastPrice) <= 0 || quote.isLtpAvailable === false) {
        return { ...position, isLtpAvailable: false, isStale: true };
      }
      const quoteTimestampMs = Number(quote.timestampMs) || 0;
      const metrics = calculateDynamicShadowMetrics({
        direction: position.direction,
        entryPrice: position.entryPrice,
        quantity: position.quantity,
        stopLossPrice: position.stopLossPrice,
        targetPrice: position.targetPrice,
        highestPriceReached: position.highestPriceReached,
        lowestPriceReached: position.lowestPriceReached,
        openedAtMs: position.openedAtMs
      }, quote.lastPrice, quoteTimestampMs);
      return {
        ...position,
        currentPrice: quote.lastPrice,
        highestPriceReached: metrics.highestPriceReached,
        lowestPriceReached: metrics.lowestPriceReached,
        unrealizedPnL: metrics.unrealizedPnL,
        unrealizedPnLPct: metrics.unrealizedPnLPct,
        pnlInR: metrics.pnlInR,
        mfe: metrics.mfe,
        mae: metrics.mae,
        distanceToSL: metrics.distanceToSL,
        distanceToTarget: metrics.distanceToTarget,
        durationFormatted: metrics.durationFormatted,
        quoteTimestampMs,
        isLtpAvailable: true,
        isStale: Date.now() - quoteTimestampMs > 3_000
      };
    }));
    setOrderHistory((previous) => previous.map((order) => {
      const quote = lookupLiveQuote(order.symbol, order.tradingsymbol, nextQuotes);
      if (!quote || Number(quote.lastPrice) <= 0) return order;
      const pnl = calculateRealtimePnL(order.price, quote.lastPrice, order.quantity, order.side);
      return { ...order, currentLtp: quote.lastPrice, unrealizedPnL: pnl.pnlVal, unrealizedPnLPct: pnl.pnlPct };
    }));
    setLastQuoteSyncTime(new Date().toLocaleTimeString());
    updateReplayAndCounterfactualTicks(nextQuotes, {
      source: 'ALPACA_LIVE',
      receivedAtMs: Date.now()
    });
  }, [setPositions, setOrderHistory]);

  // Alpaca stream quotes merge (GG-MD-WS-001): overlays live stream prices/bid-ask
  // onto the HTTP snapshot quote store. Only trusted (fresh trade) quotes carry the
  // ALPACA_LIVE source; stale/unavailable entries never relabel the stored quote.
  const applyAlpacaStreamQuotes = useCallback((streamQuotes: AlpacaStreamQuote[]) => {
    if (!streamQuotes || streamQuotes.length === 0) return;
    const nextQuotes = { ...quotesRef.current };
    let changed = false;
    const spotAliases: Record<string, string[]> = {
      SPY: ['SPY'],
      QQQ: ['QQQ'],
      DIA: ['DIA'],
      IWM: ['IWM'],
      'VIX': ['VIX', 'INDIAVIX']
    };
    for (const q of streamQuotes) {
      if (!q || !q.symbol || Number(q.lastPrice) <= 0) continue;
      const key = q.tradingsymbol || q.symbol;
      const existing = nextQuotes[key] as Record<string, unknown> | undefined;
      nextQuotes[key] = {
        ...(existing || {}),
        ...toNormalizedQuote(q, existing),
        timestampMs: q.timestampMs ?? (existing?.timestampMs as number | undefined) ?? undefined,
        isLtpAvailable: !q.isStale
      };
      changed = true;
    }
    if (!changed) return;
    quotesRef.current = nextQuotes;
    setQuotes(nextQuotes);
    setSpotIndices((previous) => {
      const next = { ...previous };
      for (const [canonical, aliases] of Object.entries(spotAliases)) {
        const quote = aliases.map((alias) => nextQuotes[alias]).find((item) => Number((item as any)?.lastPrice) > 0);
        if (quote) next[canonical] = Number((quote as any).lastPrice);
      }
      return next;
    });
    setLastQuoteSyncTime(new Date().toLocaleTimeString());
    updateReplayAndCounterfactualTicks(nextQuotes, {
      source: 'ALPACA_LIVE',
      receivedAtMs: Date.now()
    });
  }, [setPositions, setOrderHistory]);

  const { wsStatus, updateSubscriptions, isWsHealthy } = useKiteTickerSync({
    apiKey: zerodhaCreds.apiKey || (typeof localStorage !== 'undefined' ? localStorage.getItem('zerodha_api_key') || '' : ''),
    accessToken: zerodhaCreds.accessToken || (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('zerodha_access_token') || '' : ''),
    onTicksReceived: mergeStreamTicks
  });

  // Alpaca WebSocket stream subscriptions = core spots + open positions + live
  // signal symbols + order history (bounded to 250, matching the server cap).
  const streamProbeSymbols = [
    'SPY', 'QQQ', 'DIA', 'IWM', 'XLK', 'XLF', 'VIX'
  ].concat(
    positions.filter((p) => p.status === 'OPEN').flatMap((p) => [p.tradingsymbol, p.symbol]),
    liveSignals.flatMap((s) => [s.symbol, s.zerodhaPayload?.tradingsymbol]),
    orderHistory.flatMap((o) => [o.tradingsymbol, o.symbol])
  ).filter(Boolean).slice(0, 250);

  const { streamStatus } = useAlpacaStreamSync({
    enabled: autoSyncQuotes,
    symbols: streamProbeSymbols,
    getAuthHeaders: getTerminalAuthHeaders,
    onQuotes: applyAlpacaStreamQuotes
  });

  // Fetch Live Quotes with rate limit protection
  const handleFetchLiveQuotes = async (isAuto = false) => {
    if (isAuto && isWsHealthy && Date.now() - lastHttpQuoteFetchMsRef.current < 30_000) return;
    if (quoteFetchInFlightRef.current) return;
    quoteFetchInFlightRef.current = true;
    if (!isAuto) setIsFetchingQuotes(true);

    try {
      const current = marketStateRef.current;
      const dynamicUniverse = getDynamicTradeableContracts(current.spotIndices);
      const dualContracts = ['SPY', 'QQQ'].flatMap((underlying) => {
        const pair = generateDualStranglePair(underlying, current.spotIndices[underlying] || current.spotIndices[underlying === 'SPY' ? 'SPY' : 'QQQ']);
        return [pair.callContract.symbol, pair.putContract.symbol];
      });
      const observationSymbols = [
        ...getOpportunityReplays().filter((item) => item.status === 'OBSERVING').map((item) => item.symbol),
        ...getCounterfactualExits().filter((item) => item.status === 'OBSERVING').map((item) => item.symbol)
      ];
      const coreSpots = [
        'SPY',
        'QQQ',
        'DIA',
        'IWM',
        'XLK',
        'XLF',
        'VIX'
      ];
      const instruments = Array.from(new Set([
        ...coreSpots,
        ...current.positions.filter((position) => position.status === 'OPEN').flatMap((position) => [position.tradingsymbol, position.symbol]),
        ...current.liveSignals.flatMap((signal) => [signal.symbol, signal.zerodhaPayload?.tradingsymbol]),
        ...dualContracts,
        ...observationSymbols,
        ...dynamicUniverse.flatMap((contract) => [contract.tradingsymbol, contract.symbol]),
        ...current.orderHistory.flatMap((order) => [order.tradingsymbol, order.symbol])
      ].filter(Boolean))).slice(0, 250);

      const res = await fetch('/api/alpaca/quotes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getTerminalAuthHeaders() },
        body: JSON.stringify({ symbols: instruments })
      });

      let data: any;
      if (res.status === 401 || res.status === 403) {
        data = {
          ok: false,
          error: 'Terminal authentication required. Please log in at /terminal.'
        };
      } else {
        try {
          data = await res.json();
        } catch {
          data = null;
        }
      }

      if (data && data.ok && data.quotes) {
        lastHttpQuoteFetchMsRef.current = Date.now();

        // Convert Alpaca quotes array to Record keyed by symbol/tradingsymbol
        const quotesArray = data.quotes as any[];
        const quotesRecord: Record<string, any> = {};
        const spotIndicesRecord: Record<string, number> = {};

        for (const q of quotesArray) {
          const key = q.symbol || q.tradingsymbol;
          if (key) {
            // Ensure quote has fields expected by lookupLiveQuote
            quotesRecord[key] = {
              ...q,
              instrumentToken: undefined, // Alpaca uses symbol, not numeric token
              lotSize: q.lotSize || (q.optionType ? 100 : 1),
              isLtpAvailable: q.source === 'ALPACA_LIVE' && q.lastPrice > 0,
              timestampMs: q.timestampMs || q.timestamp ? Date.parse(q.timestamp) : Date.now()
            };

            // Derive spot indices for core symbols
            if (['SPY', 'QQQ', 'DIA', 'IWM', 'XLK', 'XLF'].includes(key) && q.lastPrice > 0) {
              spotIndicesRecord[key] = q.lastPrice;
            }
          }
        }

        quotesRef.current = quotesRecord;
        setQuotes(quotesRecord);
        setSpotIndices(spotIndicesRecord);
        setQuoteSource('ALPACA_LIVE');
        const syncTime = new Date().toLocaleTimeString();
        setLastQuoteSyncTime(syncTime);

        // No instrumentToken-based subscriptions for Alpaca (uses symbol-based WS)
        // updateSubscriptions is for Kite ticker only

        // Update positions with current prices
        setPositions((prev) =>
          prev.map((p) => {
            const q = lookupLiveQuote(p.symbol, p.tradingsymbol, data.quotes);
            const isLtpAvail = !!(q && typeof q.lastPrice === 'number' && q.lastPrice > 0 && q.isLtpAvailable !== false);
            if (isLtpAvail && p.status === 'OPEN') {
              const livePx = q.lastPrice;
              const quoteTs = q.timestampMs || Date.now();
              const quoteAgeSec = +((Date.now() - quoteTs) / 1000).toFixed(1);
              const isStale = quoteAgeSec > 3.0;
              const shadowMetrics = calculateDynamicShadowMetrics(
                {
                  direction: p.direction,
                  entryPrice: p.entryPrice,
                  quantity: p.quantity,
                  stopLossPrice: p.stopLossPrice,
                  targetPrice: p.targetPrice,
                  highestPriceReached: p.highestPriceReached,
                  lowestPriceReached: p.lowestPriceReached,
                  openedAtMs: p.openedAtMs
                },
                livePx,
                quoteTs
              );

              return {
                ...p,
                currentPrice: livePx,
                highestPriceReached: shadowMetrics.highestPriceReached,
                lowestPriceReached: shadowMetrics.lowestPriceReached,
                unrealizedPnL: shadowMetrics.unrealizedPnL,
                unrealizedPnLPct: shadowMetrics.unrealizedPnLPct,
                pnlInR: shadowMetrics.pnlInR,
                mfe: shadowMetrics.mfe,
                mae: shadowMetrics.mae,
                distanceToSL: shadowMetrics.distanceToSL,
                distanceToTarget: shadowMetrics.distanceToTarget,
                durationFormatted: shadowMetrics.durationFormatted,
                isLtpAvailable: true,
                isStale
              };
            } else if (p.status === 'OPEN') {
              return {
                ...p,
                isLtpAvailable: false,
                isStale: true
              };
            }
            return p;
          })
        );

        // Update order history with live LTP and unrealized PnL
        setOrderHistory((prev) =>
          prev.map((ord) => {
            const q = lookupLiveQuote(ord.symbol, ord.tradingsymbol, data.quotes);
            const isLtpAvail = !!(q && typeof q.lastPrice === 'number' && q.lastPrice > 0 && q.isLtpAvailable !== false);
            if (isLtpAvail) {
              const livePx = q.lastPrice;
              const { pnlVal, pnlPct } = calculateRealtimePnL(ord.price, livePx, ord.quantity, ord.side);
              return {
                ...ord,
                currentLtp: livePx,
                unrealizedPnL: pnlVal,
                unrealizedPnLPct: pnlPct
              };
            }
            return ord;
          })
        );

        // Update liveSignals with real-time LTP & dynamic quant re-evaluation
        setLiveSignals((prevSignals) =>
          prevSignals.map((sig) => {
            const q = lookupLiveQuote(sig.symbol, sig.zerodhaPayload?.tradingsymbol, data.quotes);
            if (q && typeof q.lastPrice === 'number' && q.lastPrice > 0) {
              const liveLtp = q.lastPrice;
              const parsedContract = parseContractSymbol(sig.symbol);
              const matchedCandles = candlesCache[sig.symbol] ||
                candlesCache[parsedContract.cleanSym] ||
                candlesCache[parsedContract.underlying] ||
                (parsedContract.isNifty ? (candlesCache['SPY'] || candlesCache['NIFTY']) : undefined) ||
                (parsedContract.isBankNifty ? (candlesCache['QQQ'] || candlesCache['BANKNIFTY']) : undefined) ||
                (parsedContract.isFinNifty ? (candlesCache['FINNIFTY'] || candlesCache['DIA']) : undefined) ||
                (parsedContract.isMidcpNifty ? candlesCache['MIDCPNIFTY'] : undefined) ||
                (parsedContract.isSensex ? candlesCache['SENSEX'] : undefined);

              const evaluated = evaluateContractQuantMetrics(sig.symbol, liveLtp, q, data.spotIndices, matchedCandles);
              const isValidSetup = evaluated.isBadTradeWarning !== true &&
                Number(evaluated.executableEntryPrice || liveLtp) > 0 &&
                Number(evaluated.spotPriceUsed) > 0 &&
                (evaluated.candleStatus === 'VALID' || evaluated.candleStatus === 'DERIVED') &&
                (evaluated.executionVerdict === 'EXECUTE_ORDER' || !evaluated.executionRejectionReason);
              const nowMs = Date.now();
              const priorExpiryMs = sig.expiresAtMs || ((sig.generatedAtMs || 0) + (sig.validDurationMins || 15) * 60_000);
              const startsFreshLifecycle = isValidSetup && (sig.status === 'DISCARDED' || priorExpiryMs <= nowMs);

              return {
                ...sig,
                id: startsFreshLifecycle ? `refreshed-${sig.symbol.replace(/\s+/g, '-')}-${nowMs}` : sig.id,
                status: isValidSetup ? 'ACTIVE' : 'DISCARDED',
                generatedAtMs: startsFreshLifecycle ? nowMs : sig.generatedAtMs,
                expiresAtMs: startsFreshLifecycle ? nowMs + (sig.validDurationMins || 15) * 60_000 : sig.expiresAtMs,
                timestamp: startsFreshLifecycle ? new Date(nowMs).toLocaleTimeString() : sig.timestamp,
                source: 'ALPACA_LIVE',
                currentLtp: liveLtp,
                entryPrice: evaluated.executableEntryPrice || liveLtp,
                targetPrice: evaluated.targetPrice,
                stopLossPrice: evaluated.stopLossPrice,
                winProbabilityPct: evaluated.winProbabilityPct,
                riskRewardRatio: evaluated.riskRewardRatio,
                confidenceLevel: evaluated.confidenceLevel,
                isMustTakeTrade: evaluated.isMustTakeTrade,
                mustTakeReason: evaluated.mustTakeReason,
                isBadTradeWarning: evaluated.isBadTradeWarning,
                badTradeReason: evaluated.badTradeReason,
                isCounterTrend: evaluated.isCounterTrend,
                greeks: evaluated.greeks,
                likelihoodCalculation: evaluated.likelihoodCalculation,
                laymanReason: evaluated.laymanReason,
                spotPriceUsed: evaluated.spotPriceUsed,
                underlyingSymbol: evaluated.underlyingSymbol,
                marketRegime: evaluated.marketRegime,
                candleStatus: evaluated.candleStatus || (matchedCandles && matchedCandles.length >= 25 ? 'VALID' : 'DERIVED'),
                strategyVersion: evaluated.strategyVersion,
                isStrategyQualified: evaluated.isStrategyQualified !== false,
                executableEntryPrice: evaluated.executableEntryPrice || liveLtp,
                spreadPct: evaluated.spreadPct || sig.spreadPct || 0.1,
                executionVerdict: evaluated.executionVerdict || 'EXECUTE_ORDER',
                executionRejectionReason: evaluated.executionRejectionReason,
                goldenGateScore: evaluated.goldenGateScore ?? sig.goldenGateScore,
                strategyAttribution: evaluated.strategyAttribution || sig.strategyAttribution,
                netExpectedValueINR: evaluated.netExpectedValueINR ?? sig.netExpectedValueINR,
                transactionCostINR: evaluated.transactionCostINR ?? sig.transactionCostINR,
                zerodhaPayload: sig.zerodhaPayload ? {
                  ...sig.zerodhaPayload,
                  price: evaluated.executableEntryPrice || liveLtp
                } : undefined
              };
            }
            return sig;
          })
        );

        updateReplayAndCounterfactualTicks(data.quotes, {
          source: data.source || 'ALPACA_LIVE',
          receivedAtMs: Date.now()
        });

        if (!isAuto) {
          triggerUserFeedback(`Synchronized live Zerodha market quotes! Updated at ${syncTime}.`);
          addLog('SYSTEM', `Quotes updated from ${data.source}`);
        }
      } else if (data && !data.success) {
        setQuoteSource('DISCONNECTED');
        if (!isAuto) {
          triggerUserFeedback(`Market Quote Alert: ${data.message || 'Live Kite feed disconnected'}`, true);
        }
      }
    } catch (err: any) {
      console.warn('Notice while updating market quotes:', err?.message || err);
      setQuoteSource('DISCONNECTED');
      if (!isAuto) {
        triggerUserFeedback(`Quote fetch error: ${err?.message || 'Check connection'}`, true);
      }
    } finally {
      quoteFetchInFlightRef.current = false;
      if (!isAuto) setIsFetchingQuotes(false);
    }
  };

  // Polling interval for live quotes (3.0s interval)
  useEffect(() => {
    handleFetchLiveQuotes(true);
    if (!autoSyncQuotes) return;

    const interval = setInterval(() => {
      handleFetchLiveQuotes(true);
    }, 3000);

    return () => clearInterval(interval);
  }, [autoSyncQuotes, zerodhaCreds.accessToken]);

  // Periodic Zerodha broker state reconciliation every 15s
  useEffect(() => {
    let active = true;
    setReconciliationReport(null);
    if (!zerodhaCreds.isConnected || !zerodhaCreds.accessToken) return;

    const reconcile = async () => {
      if (reconciliationInFlightRef.current) return;
      reconciliationInFlightRef.current = true;
      try {
        const res = await fetch('/api/zerodha/reconcile', {
          method: 'POST',
          signal: AbortSignal.timeout(12_000),
          headers: { 'Content-Type': 'application/json', ...getTerminalAuthHeaders() },
          body: JSON.stringify({
            apiKey: zerodhaCreds.apiKey,
            accessToken: zerodhaCreds.accessToken
          })
        });
        const data = await readReconciliationResponse(res);
        if (!active) return;
        if (data.success) {
          const brokerPositions = (data.positions || []).map((p: any) => ({
            tradingsymbol: p.tradingsymbol,
            exchange: p.exchange || 'NFO',
            quantity: Number(p.quantity) || 0,
            buy_quantity: Number(p.buy_quantity) || 0,
            sell_quantity: Number(p.sell_quantity) || 0,
            average_price: Number(p.average_price) || 0,
            pnl: Number(p.pnl) || 0,
            product: p.product || 'NRML'
          }));

          const brokerOrders = (data.orders || []).map((o: any) => ({
            order_id: o.order_id,
            tradingsymbol: o.tradingsymbol,
            exchange: o.exchange || 'NFO',
            transaction_type: o.transaction_type,
            quantity: Number(o.quantity) || 0,
            filled_quantity: Number(o.filled_quantity) || 0,
            pending_quantity: Number(o.pending_quantity) || 0,
            status: o.status,
            price: Number(o.price) || 0,
            average_price: Number(o.average_price) || 0,
            order_timestamp: o.order_timestamp
          }));

          const localLivePosList = marketStateRef.current.positions
            .filter((p) => p.status === 'OPEN' && p.mode === 'LIVE')
            .map((p) => ({ symbol: p.tradingsymbol || p.symbol, quantity: p.direction === 'SELL' ? -p.quantity : p.quantity, mode: 'LIVE' as const }));

          const report = reconcileBrokerState(localLivePosList, brokerPositions, brokerOrders);
          setReconciliationReport(report);
          reportWorker('reconciliation', report.summary);

          if (!report.isReconciliationClean && tradingMode === 'LIVE') {
            addLog('SYSTEM', `⚠️ BROKER RECONCILIATION DISCREPANCY: ${report.summary}`);
          }
        }
      } catch (err: any) {
        if (!active) return;
        setReconciliationReport(failedReconciliation());
        reportWorker('reconciliation', 'UNKNOWN — reconciliation request failed; inspect API routing/session');
        console.warn('Broker reconciliation error:', err.message);
      } finally {
        reconciliationInFlightRef.current = false;
      }
    };

    reconcile();
    const interval = setInterval(reconcile, 15000);
    return () => { active = false; clearInterval(interval); };
  }, [zerodhaCreds.isConnected, zerodhaCreds.accessToken, tradingMode]);

  // Sync Live Positions and Orders directly from Alpaca (US broker, server-env keys)
  const handleSyncAlpacaPositionsAndOrders = async () => {
    if (brokerSyncInFlightRef.current) return;
    brokerSyncInFlightRef.current = true;
    setIsSyncingZerodha(true);
    addToast('INFO', 'Syncing with Alpaca', 'Querying live open positions and order history directly from Alpaca Paper API...');

    try {
      const [rawPositions, rawOrders] = await Promise.all([
        listAlpacaPositions(),
        listAlpacaOrders('all', 100)
      ]);

      const liveAlpacaPositions: ActivePosition[] = rawPositions
        .map((p) => mapAlpacaPosition(p))
        .filter((p): p is ActivePosition => p !== null);
      const liveAlpacaOrders: TradeOrder[] = rawOrders.map((o) => mapAlpacaOrder(o));

      setPositions((prev) => {
        const shadowPositions = prev.filter((p) => p.mode === 'SHADOW' || p.isPaper || (p.orderId && p.orderId.startsWith('SHADOW-')));
        const merged = [...liveAlpacaPositions, ...shadowPositions];
        localStorage.setItem('marinedrive_positions', JSON.stringify(merged));
        return merged;
      });

      setOrderHistory((prev) => {
        const shadowOrders = prev.filter((o) => (o.id && String(o.id).startsWith('SHADOW-')) || (o as any).mode === 'SHADOW');
        const merged = [...liveAlpacaOrders, ...shadowOrders];
        localStorage.setItem('marinedrive_order_history', JSON.stringify(merged));
        return merged;
      });

      triggerUserFeedback(`✓ Synced with Alpaca: ${liveAlpacaPositions.length} active position(s) found in Alpaca.`);
      addToast('SUCCESS', 'Alpaca Portfolio Synced', `Found ${liveAlpacaPositions.length} active position(s) in your Alpaca account.`);
      addLog('API_ACK', `Synced live portfolio with Alpaca: ${liveAlpacaPositions.length} open position(s).`);
    } catch (err: any) {
      triggerUserFeedback(`Alpaca Sync Error: ${err.message}`, true);
      addToast('ERROR', 'Alpaca Gateway Error', err.message);
    } finally {
      brokerSyncInFlightRef.current = false;
      setIsSyncingZerodha(false);
    }
  };

  // Sync Live Positions and Orders directly from Zerodha Kite OMS
  const handleSyncZerodhaPositionsAndOrders = async () => {
    if (activeBrokerKind === 'ALPACA') {
      return handleSyncAlpacaPositionsAndOrders();
    }
    if (brokerSyncInFlightRef.current) return;
    const keyToUse = zerodhaCreds.apiKey || localStorage.getItem('zerodha_api_key') || '';
    const tokenToUse = zerodhaCreds.accessToken || sessionStorage.getItem('zerodha_access_token') || '';

    if (!keyToUse || !tokenToUse) {
      triggerUserFeedback("Cannot sync: Please click 'LOG IN WITH ZERODHA KITE' to authenticate your session first.", true);
      addToast('WARNING', 'Zerodha Session Disconnected', "Please authenticate with Zerodha Kite in the top bar.");
      return;
    }

    brokerSyncInFlightRef.current = true;
    setIsSyncingZerodha(true);
    addToast('INFO', 'Syncing with Zerodha Kite', 'Querying live open positions and order history directly from Zerodha Kite API...');

    try {
      const [posRes, ordRes] = await Promise.all([
        fetch('/api/zerodha/positions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ apiKey: keyToUse, accessToken: tokenToUse })
        }),
        fetch('/api/zerodha/orders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ apiKey: keyToUse, accessToken: tokenToUse })
        })
      ]);

      let posJson: any = { success: false, net: [] };
      let ordJson: any = { success: false, orders: [] };
      try {
        const posText = await posRes.text();
        posJson = JSON.parse(posText);
      } catch {
        posJson = { success: false, net: [] };
      }
      try {
        const ordText = await ordRes.text();
        ordJson = JSON.parse(ordText);
      } catch {
        ordJson = { success: false, orders: [] };
      }

      if (posJson.success && Array.isArray(posJson.net)) {
        const liveKitePositions: ActivePosition[] = posJson.net
          .filter((p: any) => p.quantity !== 0)
          .map((p: any) => {
            const isBuy = p.quantity > 0;
            const avgP = p.average_price || p.buy_price || p.last_price || 0;
            const currentP = p.last_price || avgP;
            const pnl = p.pnl || p.m2m || ((currentP - avgP) * p.quantity);
            const pnlPct = avgP > 0 ? (pnl / (avgP * Math.abs(p.quantity))) * 100 : 0;

            return {
              id: `pos-${p.tradingsymbol}`,
              orderId: `KITE-${p.instrument_token || Date.now()}`,
              symbol: p.tradingsymbol,
              tradingsymbol: p.tradingsymbol,
              exchange: p.exchange || 'NFO',
              direction: isBuy ? 'BUY' : 'SELL',
              quantity: Math.abs(p.quantity),
              entryPrice: avgP,
              currentPrice: currentP,
              unrealizedPnL: pnl,
              unrealizedPnLPct: pnlPct,
              timestamp: new Date().toLocaleTimeString(),
              status: 'OPEN',
              mode: 'LIVE' as const,
              isPaper: false,
              expectedTimeHorizon: 'Broker-synced position (entry time and risk controls unverified)',
              autoTimeStopEnabled: false,
              autoTrailingStopEnabled: false
            };
          });

        setPositions((prev) => {
          const shadowPositions = prev.filter((p) => p.mode === 'SHADOW' || p.isPaper || (p.orderId && p.orderId.startsWith('SHADOW-')));
          const merged = [...liveKitePositions, ...shadowPositions];
          localStorage.setItem('marinedrive_positions', JSON.stringify(merged));
          return merged;
        });

        if (ordJson.success && Array.isArray(ordJson.orders)) {
          const liveOrders: TradeOrder[] = ordJson.orders.map((o: any) => ({
            id: o.order_id,
            symbol: o.tradingsymbol,
            side: o.transaction_type,
            type: o.order_type,
            price: o.price || o.average_price || 0,
            quantity: o.quantity,
            status: o.status === 'COMPLETE' ? 'FILLED' : o.status === 'REJECTED' ? 'REJECTED' : 'PENDING',
            timestamp: o.order_timestamp ? new Date(o.order_timestamp).toLocaleTimeString() : new Date().toLocaleTimeString(),
            latencyMs: 85,
            mode: 'LIVE' as const
          }));
          
          setOrderHistory((prev) => {
            const shadowOrders = prev.filter((o) => (o.id && String(o.id).startsWith('SHADOW-')) || (o as any).mode === 'SHADOW');
            const merged = [...liveOrders, ...shadowOrders];
            localStorage.setItem('marinedrive_order_history', JSON.stringify(merged));
            return merged;
          });
        }

        triggerUserFeedback(`✓ Synced with Zerodha: ${liveKitePositions.length} active position(s) found in Zerodha.`);
        addToast('SUCCESS', 'Zerodha Portfolio Synced', `Found ${liveKitePositions.length} active position(s) in your Zerodha account.`);
        addLog('API_ACK', `Synced live portfolio with Zerodha Kite: ${liveKitePositions.length} open position(s).`);
      } else {
        triggerUserFeedback(`Sync error: ${posJson.message || 'Could not fetch positions'}`, true);
        addToast('ERROR', 'Zerodha Sync Rejection', posJson.message || 'Failed to fetch positions.');
      }
    } catch (err: any) {
      triggerUserFeedback(`Zerodha Sync Error: ${err.message}`, true);
      addToast('ERROR', 'Zerodha Gateway Error', err.message);
    } finally {
      brokerSyncInFlightRef.current = false;
      setIsSyncingZerodha(false);
    }
  };

  return {
    quotes,
    spotIndices,
    quoteSource,
    lastQuoteSyncTime,
    isFetchingQuotes,
    isSyncingZerodha,
    reconciliationReport,
    wsStatus: streamStatus,
    handleFetchLiveQuotes,
    handleSyncZerodhaPositionsAndOrders,
    handleSyncAlpacaPositionsAndOrders
  };
}
