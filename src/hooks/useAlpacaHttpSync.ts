import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  ActivePosition,
  TradeOrder,
  LiveTradeSignal,
  LogType
} from '../types.js';
import { lookupLiveQuote, calculateRealtimePnL, calculateDynamicShadowMetrics } from '../utils/quoteLookup.js';
import {
  evaluateContractQuantMetrics,
  parseContractSymbol
} from '../utils/quantEngine.js';
import { getCounterfactualExits, getOpportunityReplays, updateReplayAndCounterfactualTicks } from '../utils/opportunityReplay.js';
import { getDynamicTradeableContractsMemo } from '../data/contracts.js';
import { generateDualStranglePair } from '../utils/optionEngine.js';
import {
  ReconciliationReport,
  buildReconciliationReport
} from '../utils/brokerReconciliation.js';
import { getTerminalAuthHeaders, getOperatorAuthHeaders } from '../utils/authSession.js';
import { useAlpacaStreamSync } from './useAlpacaStreamSync.js';
import { toNormalizedQuote, AlpacaStreamQuote } from '../utils/alpacaStreamManager.js';
import { listAlpacaPositions, listAlpacaOrders } from '../utils/alpacaOrderApi.js';
import { mapAlpacaPosition, mapAlpacaOrder } from '../utils/alpacaReconciliation.js';
import { isShadowBookPosition } from '../utils/positionBook.js';
import { clearFlatPendingSquareOffs } from '../utils/pendingSquareOffDispatch.js';
import { recordOrderLifecycleDiff } from '../utils/orderLifecycleEvents.js';
import { mergeLiveOrders } from '../utils/orderHistoryMerge.js';
import { mergeBrokerSnapshotIntoTracked } from '../utils/closureLifecycle.js';
import { reconcileBrowserWithServerAuthority, type ServerLiveAuthorityView } from '../utils/liveAuthorityReconciliation.js';
import { createClientAlertBridge, classifyTransportAlert } from '../utils/clientAlertBridge.js';
import type { MarketDataTransportStatus } from '../utils/marketDataTransport.js';
import { emitReconciliationMismatch, emitReconciliationRecovered } from '../utils/alertEmit.js';

// HTTP auto-poll is throttled ONLY while the stream is genuinely delivering fresh
// quotes; a "connected" but silent stream must never suppress the REST fallback
// that actually populates quotes for symbols the feed cannot stream (GG-MD-WS-002).
const STREAM_FRESH_MS = 5_000;
// If the WebSocket is down but REST quotes landed within this window, live quote
// evidence IS available via HTTP fallback — report that honestly (WARNING) rather
// than a false "disconnected / evidence unavailable" ERROR.
const HTTP_FALLBACK_FRESH_MS = 15_000;

export interface UseAlpacaHttpSyncProps {
  tradingMode: 'SHADOW' | 'LIVE';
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

// Coalesce rapid stream-driven React renders to one per animation frame. The SSE
// hub flushes as often as every 250ms; without coalescing each flush repaints the
// whole dashboard. Refs/tick-capture stay synchronous — only setState is deferred.
let streamRenderPending = false;
let streamRenderFn: (() => void) | null = null;
function scheduleStreamRender(fn: () => void): void {
  streamRenderFn = fn;
  if (streamRenderPending) return;
  streamRenderPending = true;
  requestAnimationFrame(() => {
    streamRenderPending = false;
    const run = streamRenderFn;
    streamRenderFn = null;
    run?.();
  });
}

// PERF-002: per-signal quant evaluation (Black-Scholes / IV / confluence) is the
// most expensive work on the 3s poll, and it used to run INSIDE the setLiveSignals
// state updater — which React StrictMode invokes twice, doubling the work. It is
// now computed once per poll outside the updater and memoized on a conservative
// input signature (every field the evaluator reads + a one-minute time bucket so
// expiry/theta math still refreshes). Identical inputs therefore never recompute.
const SIGNAL_EVAL_CACHE_MAX = 400;
const signalEvalCache = new Map<string, Partial<LiveTradeSignal>>();
const candleIdentityIds = new WeakMap<object, number>();
let candleIdentitySeq = 0;

function candleIdentity(candles: unknown): number {
  if (!candles || typeof candles !== 'object') return 0;
  let id = candleIdentityIds.get(candles as object);
  if (id === undefined) {
    id = ++candleIdentitySeq;
    candleIdentityIds.set(candles as object, id);
  }
  return id;
}

function buildSignalEvalKey(
  symbol: string,
  price: number,
  quote: any,
  spots: Record<string, number> | undefined,
  candles: unknown
): string {
  const s = spots || {};
  return [
    symbol,
    price,
    quote?.lastPrice ?? '',
    quote?.changePct ?? '',
    quote?.volume ?? '',
    quote?.pcr ?? '',
    quote?.depth?.buy?.[0]?.price ?? '',
    quote?.depth?.sell?.[0]?.price ?? '',
    s.SPY ?? '', s.QQQ ?? '', s.DIA ?? '', s.IWM ?? '', s.VIX ?? '', s.XLK ?? '', s.XLF ?? '',
    candleIdentity(candles),
    Math.floor(Date.now() / 60_000)
  ].join('|');
}

function cachedSignalEvaluation(
  key: string,
  compute: () => Partial<LiveTradeSignal>
): Partial<LiveTradeSignal> {
  const hit = signalEvalCache.get(key);
  if (hit) {
    // Refresh insertion order so the bound evicts the least-recently-used entry.
    signalEvalCache.delete(key);
    signalEvalCache.set(key, hit);
    return hit;
  }
  const result = compute();
  signalEvalCache.set(key, result);
  if (signalEvalCache.size > SIGNAL_EVAL_CACHE_MAX) {
    const oldest = signalEvalCache.keys().next().value;
    if (oldest !== undefined) signalEvalCache.delete(oldest);
  }
  return result;
}

export function useAlpacaHttpSync({
  tradingMode,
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
}: UseAlpacaHttpSyncProps) {
  const [quotes, setQuotes] = useState<Record<string, any>>({});
  const [spotIndices, setSpotIndices] = useState<Record<string, number>>({});
  const [quoteSource, setQuoteSource] = useState<string>('CONNECTING');
  const [lastQuoteSyncTime, setLastQuoteSyncTime] = useState<string>('');
  const [isFetchingQuotes, setIsFetchingQuotes] = useState<boolean>(false);
  const [isSyncingBroker, setIsSyncingBroker] = useState<boolean>(false);
  const [reconciliationReport, setReconciliationReport] = useState<ReconciliationReport | null>(null);
  const quoteFetchInFlightRef = useRef(false);
  // Bound the quote request so a half-open connection can't wedge the in-flight
  // latch indefinitely (see CORR-003). 8s is well above the normal round-trip.
  const QUOTE_FETCH_TIMEOUT_MS = 8000;
  const brokerSyncInFlightRef = useRef(false);
  const lastHttpQuoteFetchMsRef = useRef(0);
  const lastStreamQuoteMsRef = useRef(0);
  // Set when the HTTP quote request is dispatched, so a response that arrives after
  // a newer stream tick can be discarded instead of clobbering fresh data (CORR-004).
  const httpQuoteRequestSentMsRef = useRef(0);
  // Bounded re-notification for quote-feed failures, so a broken feed is surfaced
  // without emitting a toast on every 3s poll tick.
  const lastQuoteFailureNotifyMsRef = useRef(0);
  const streamStatusRef = useRef<MarketDataTransportStatus>('DISCONNECTED');
  const quotesRef = useRef<Record<string, any>>({});
  const marketStateRef = useRef({ positions, orderHistory, liveSignals, spotIndices });

  useEffect(() => {
    marketStateRef.current = { positions, orderHistory, liveSignals, spotIndices };
  }, [positions, orderHistory, liveSignals, spotIndices]);

  // Alpaca stream quotes merge (GG-MD-WS-001): overlays live stream prices/bid-ask
  // onto the HTTP snapshot quote store. Only trusted (fresh trade) quotes carry the
  // ALPACA_LIVE source; stale/unavailable entries never relabel the stored quote.
  const applyAlpacaStreamQuotes = useCallback((streamQuotes: AlpacaStreamQuote[]) => {
    if (!streamQuotes || streamQuotes.length === 0) return;
    const nextQuotes = { ...quotesRef.current };
    let changed = false;
    let liveChanged = false;
    const spotAliases: Record<string, string[]> = {
      SPY: ['SPY'],
      QQQ: ['QQQ'],
      DIA: ['DIA'],
      IWM: ['IWM'],
      'VIX': ['VIX']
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
      // Only a genuine trusted tick counts as "the stream is delivering"; degraded
      // UNAVAILABLE placeholders must NOT suppress the HTTP fallback.
      if (q.source === 'ALPACA_LIVE' && !q.isStale) liveChanged = true;
      changed = true;
    }
    if (!changed) return;
    if (liveChanged) {
      lastStreamQuoteMsRef.current = Date.now();
      // A trusted, non-stale stream tick IS trusted live evidence. The REST quote
      // path is suppressed and early-returned while the stream is fresh (CORR-004),
      // so quoteSource could otherwise stay CONNECTING/UNAVAILABLE forever and the
      // LIVE-mode gate would refuse a genuinely healthy feed. Reflect stream trust
      // here too so the gate can never disagree with the header.
      setQuoteSource('ALPACA_LIVE');
    }
    quotesRef.current = nextQuotes;
    // Coalesce the React renders: the server flushes up to every 250ms, so without
    // this several frames per animation frame each trigger a full repaint. Refs and
    // replay-tick capture stay synchronous (evidence fidelity); only the React state
    // commits are deferred to the next animation frame (PERF-001).
    scheduleStreamRender(() => {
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
    });
    updateReplayAndCounterfactualTicks(nextQuotes, {
      source: 'ALPACA_LIVE',
      receivedAtMs: Date.now()
    });
  }, [setPositions, setOrderHistory]);

  // Stream subscription is deliberately a FIXED set of core benchmarks only.
  // The SSE symbol set is fixed at connect time, so ANY change forces a full
  // client restart (disconnect -> reconnect -> upstream WS restart). Open
  // positions churn constantly while the AutoTrader trades, and including them
  // made the browser detach/re-attach every few seconds — the visible
  // "Stream Disconnected" flicker. Position and signal symbols are still fully
  // covered by the 3s HTTP poll below, and the server executor (the authority
  // during SHADOW/LIVE) uses REST quotes regardless.
  const streamProbeSymbols = ['SPY', 'QQQ', 'DIA', 'IWM', 'XLK', 'XLF', 'VIX'];

  const { streamStatus } = useAlpacaStreamSync({
    enabled: autoSyncQuotes,
    symbols: streamProbeSymbols,
    getAuthHeaders: getTerminalAuthHeaders,
    onQuotes: applyAlpacaStreamQuotes
  });
  // Read through a ref so the 3s poll interval never closes over a stale status.
  streamStatusRef.current = streamStatus;

  // GGMD-30: surface transport status as bounded, non-blocking alerts. The sink
  // is addToast; a sink failure is swallowed inside the bridge, never affecting
  // quote fetching or execution.
  const alertBridgeRef = useRef<ReturnType<typeof createClientAlertBridge> | null>(null);
  if (!alertBridgeRef.current) {
    alertBridgeRef.current = createClientAlertBridge({
      sink: (event) => addToast(event.severity === 'ERROR' ? 'ERROR' : event.severity === 'WARNING' ? 'WARNING' : 'INFO', event.title, event.message)
    });
  }
  // Seed with the CURRENT initial status so a fresh page load (state starts
  // DISCONNECTED before the stream connects) does not raise a spurious
  // "Stream Disconnected" alert. Only genuine transitions after connect alert.
  const lastStreamStatusRef = useRef<string | null>(streamStatus);
  useEffect(() => {
    if (streamStatus === lastStreamStatusRef.current) return;
    lastStreamStatusRef.current = streamStatus;
    // Honesty: a dropped WS while REST quotes are still landing is an HTTP
    // fallback, not an evidence outage. Report it as such so a transient stream
    // reconnect does not raise a false "live quote evidence unavailable" ERROR.
    const httpFallbackHealthy = Date.now() - lastHttpQuoteFetchMsRef.current < HTTP_FALLBACK_FRESH_MS;
    const alert = classifyTransportAlert(streamStatus, { httpFallbackHealthy });
    if (alert) alertBridgeRef.current?.emit(alert);
  }, [streamStatus]);

  // GGMD-034: surface a reconciliation mismatch as a bounded, deduped alert only on
  // the clean->unclean transition (not every poll); never affects the trading path.
  const lastReconciliationCleanRef = useRef<boolean | null>(null);
  useEffect(() => {
    const clean = reconciliationReport ? reconciliationReport.isReconciliationClean && reconciliationReport.tradingAllowed : null;
    if (clean === lastReconciliationCleanRef.current) return;
    lastReconciliationCleanRef.current = clean;
    if (clean === false) {
      alertBridgeRef.current?.emit({
        kind: 'OTHER',
        severity: 'WARNING',
        title: 'Reconciliation Mismatch',
        message: 'Broker reconciliation is not clean; Live entries are paused until it recovers.'
      });
      emitReconciliationMismatch('Broker reconciliation is not clean; Live entries are paused until it recovers.');
    } else if (clean === true) {
      emitReconciliationRecovered();
    }
  }, [reconciliationReport]);

  // Fetch Live Quotes with rate limit protection
  const handleFetchLiveQuotes = async (isAuto = false) => {
    const streamFresh = streamStatusRef.current === 'WS_CONNECTED' && Date.now() - lastStreamQuoteMsRef.current < STREAM_FRESH_MS;
    if (isAuto && streamFresh && Date.now() - lastHttpQuoteFetchMsRef.current < 30_000) return;
    if (quoteFetchInFlightRef.current) return;
    quoteFetchInFlightRef.current = true;
    if (!isAuto) setIsFetchingQuotes(true);

    try {
      const current = marketStateRef.current;
      const dynamicUniverse = getDynamicTradeableContractsMemo(current.spotIndices);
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

      // Without a timeout, a half-open request never resolves and the in-flight
      // latch (`quoteFetchInFlightRef`) stays set forever — the 3s poll and the
      // manual Refresh button both die until a full page reload. Bound it so the
      // latch always clears and the operator is notified (see UX-005).
      const quoteFetchController = new AbortController();
      const quoteFetchTimer = setTimeout(() => quoteFetchController.abort(), QUOTE_FETCH_TIMEOUT_MS);
      httpQuoteRequestSentMsRef.current = Date.now();
      let res;
      try {
        res = await fetch('/api/alpaca/quotes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...getTerminalAuthHeaders() },
          body: JSON.stringify({ symbols: instruments }),
          signal: quoteFetchController.signal
        });
      } finally {
        clearTimeout(quoteFetchTimer);
      }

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
        // CORR-004: the 3s HTTP poll used to UNCONDITIONALLY replace the whole
        // quote store. A slow HTTP response (sent at T0, arrives at T2) would then
        // clobber stream ticks that landed at T1 — causing a transient price/time
        // regression that could even pollute replay MFE/MAE evidence. If a trusted
        // stream tick arrived while this request was in flight, keep the fresher
        // stream state and let the next poll reconcile.
        if (lastStreamQuoteMsRef.current > httpQuoteRequestSentMsRef.current) {
          lastHttpQuoteFetchMsRef.current = Date.now();
          lastQuoteFailureNotifyMsRef.current = 0;
          return;
        }
        lastHttpQuoteFetchMsRef.current = Date.now();
        // Feed recovered: the next failure should notify immediately.
        lastQuoteFailureNotifyMsRef.current = 0;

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
              instrumentToken: key, // Alpaca identifies instruments by symbol (OCC for options)
              // The evaluator reads `changePct`; the server emits `changePercent`.
              // Without this, equity direction is always BUY (changePct defaults 0).
              changePct: Number(q.changePercent) || 0,
              lotSize: q.lotSize || (q.optionType ? 100 : 1),
              // F-17: freshness is part of trust — a stale REST quote must not
              // count as an available LTP (the stream path already checks isStale).
              isLtpAvailable: q.source === 'ALPACA_LIVE' && q.lastPrice > 0 && q.isStale !== true,
              timestampMs: q.timestampMs ?? (q.timestamp ? Date.parse(q.timestamp) : undefined),
              // Derive executable depth from the best bid/ask so the execution-eligibility
              // gate sees the same two-sided depth the stream path provides.
              depth: q.depth || {
                buy: q.bid !== null && q.bid !== undefined ? [{ price: q.bid, quantity: q.bidSize ?? 0, orders: 1 }] : undefined,
                sell: q.ask !== null && q.ask !== undefined ? [{ price: q.ask, quantity: q.askSize ?? 0, orders: 1 }] : undefined
              }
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
        // Derive the source from the ACTUAL trusted quotes, not from the mere
        // presence of an HTTP 200 (which can be all-UNAVAILABLE off-hours).
        const trustedQuoteCount = Object.values(quotesRecord)
          .filter((q: any) => q && q.source === 'ALPACA_LIVE' && Number(q.lastPrice) > 0).length;
        setQuoteSource(trustedQuoteCount > 0 ? 'ALPACA_LIVE' : 'UNAVAILABLE');
        const syncTime = new Date().toLocaleTimeString();
        setLastQuoteSyncTime(syncTime);

        // No instrumentToken-based subscriptions for Alpaca (uses symbol-based WS)
        // updateSubscriptions is for Kite ticker only

        // Update positions with current prices
        setPositions((prev) =>
          prev.map((p) => {
            const q = lookupLiveQuote(p.symbol, p.tradingsymbol, quotesRecord);
            const isLtpAvail = !!(q && typeof q.lastPrice === 'number' && q.lastPrice > 0 && q.isLtpAvailable !== false);
            if (isLtpAvail && p.status === 'OPEN') {
              const livePx = q.lastPrice;
              // Never substitute "now" for a missing timestamp: that would label a
              // stale quote as fresh. Missing timestamp => stale.
              const hasRealTs = typeof q.timestampMs === 'number' && q.timestampMs > 0;
              const quoteTs = hasRealTs ? q.timestampMs : Date.now();
              const quoteAgeSec = hasRealTs ? +((Date.now() - q.timestampMs) / 1000).toFixed(1) : Number.POSITIVE_INFINITY;
              const isStale = !hasRealTs || quoteAgeSec > 3.0;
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
                // Persist the FULL excursion set, not just INR. Omitting mfePct/maePct
                // left `capitalProductivityMetrics.MFE_PCT/R` and
                // `profitGivebackLearning.peakProfitPct` null on every closed trade.
                mfePct: shadowMetrics.mfePct,
                maePct: shadowMetrics.maePct,
                mfeR: shadowMetrics.mfeR,
                maeR: shadowMetrics.maeR,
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
            const q = lookupLiveQuote(ord.symbol, ord.tradingsymbol, quotesRecord);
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

        // PERF-002: compute each quoted signal's metrics ONCE, before the state
        // updater (StrictMode double-invokes updaters, so doing this inside doubled
        // the Black-Scholes work) and behind a memoized input cache.
        const signalEvaluations = new Map<string, {
          evaluated: Partial<LiveTradeSignal>;
          liveLtp: number;
          isValidSetup: boolean;
          nowMs: number;
          startsFreshLifecycle: boolean;
          hasCandleHistory: boolean;
        }>();
        for (const sig of current.liveSignals) {
          const q = lookupLiveQuote(sig.symbol, sig.zerodhaPayload?.tradingsymbol, quotesRecord);
          if (!(q && typeof q.lastPrice === 'number' && q.lastPrice > 0)) continue;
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

          const evaluated = cachedSignalEvaluation(
            buildSignalEvalKey(sig.symbol, liveLtp, q, data.spotIndices, matchedCandles),
            () => evaluateContractQuantMetrics(sig.symbol, liveLtp, q, data.spotIndices, matchedCandles)
          );
          const isValidSetup = evaluated.isBadTradeWarning !== true &&
            Number(evaluated.executableEntryPrice || liveLtp) > 0 &&
            Number(evaluated.spotPriceUsed) > 0 &&
            (evaluated.candleStatus === 'VALID' || evaluated.candleStatus === 'DERIVED') &&
            (evaluated.executionVerdict === 'EXECUTE_ORDER' || !evaluated.executionRejectionReason);
          const nowMs = Date.now();
          const priorExpiryMs = sig.expiresAtMs || ((sig.generatedAtMs || 0) + (sig.validDurationMins || 15) * 60_000);
          signalEvaluations.set(sig.symbol, {
            evaluated,
            liveLtp,
            isValidSetup,
            nowMs,
            startsFreshLifecycle: isValidSetup && (sig.status === 'DISCARDED' || priorExpiryMs <= nowMs),
            hasCandleHistory: !!(matchedCandles && matchedCandles.length >= 25)
          });
        }

        // Update liveSignals with real-time LTP & dynamic quant re-evaluation
        setLiveSignals((prevSignals) =>
          prevSignals.map((sig) => {
            const pre = signalEvaluations.get(sig.symbol);
            if (!pre) return sig;
            const { evaluated, liveLtp, isValidSetup, nowMs, startsFreshLifecycle, hasCandleHistory } = pre;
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
              candleStatus: evaluated.candleStatus || (hasCandleHistory ? 'VALID' : 'DERIVED'),
              strategyVersion: evaluated.strategyVersion,
              isStrategyQualified: evaluated.isStrategyQualified !== false,
              executableEntryPrice: evaluated.executableEntryPrice || liveLtp,
              spreadPct: evaluated.spreadPct || sig.spreadPct || 0.1,
              executionVerdict: evaluated.executionVerdict || 'EXECUTE_ORDER',
              executionRejectionReason: evaluated.executionRejectionReason,
              goldenGateScore: evaluated.goldenGateScore ?? sig.goldenGateScore,
              strategyAttribution: evaluated.strategyAttribution || sig.strategyAttribution,
              netExpectedValueUSD: evaluated.netExpectedValueUSD ?? sig.netExpectedValueUSD,
              transactionCostUSD: evaluated.transactionCostUSD ?? sig.transactionCostUSD,
              zerodhaPayload: sig.zerodhaPayload ? {
                ...sig.zerodhaPayload,
                price: evaluated.executableEntryPrice || liveLtp
              } : undefined
            };
          })
        );

        // Only feed genuinely trusted quotes into replay/counterfactual research;
        // an off-hours all-UNAVAILABLE batch must not be recorded as live ticks.
        const trustedQuotes: Record<string, any> = {};
        for (const [sym, q] of Object.entries(quotesRecord)) {
          if ((q as any)?.source === 'ALPACA_LIVE' && Number((q as any)?.lastPrice) > 0) trustedQuotes[sym] = q;
        }
        if (Object.keys(trustedQuotes).length > 0) {
          updateReplayAndCounterfactualTicks(trustedQuotes, {
            source: 'ALPACA_LIVE',
            receivedAtMs: Date.now()
          });
        }

        if (!isAuto) {
          triggerUserFeedback(`Synchronized live Alpaca market quotes! Updated at ${syncTime}.`);
          addLog('SYSTEM', `Quotes updated from ${data.source}`);
        }
      } else if (data && !data.success) {
        setQuoteSource('DISCONNECTED');
        const isAuthFailure = res.status === 401 || res.status === 403;
        const detail = data.error || data.message || 'Live Alpaca feed disconnected';
        // This used to be gated on !isAuto, so the 3-second poll (isAuto=true) never
        // told the operator anything — the desk just froze on stale prices. Also, the
        // 401/403 payload carries `error`, not `message`, so the real cause was being
        // replaced by a generic "feed disconnected". Notify on a bounded cadence.
        const nowMs = Date.now();
        const notifyIntervalMs = isAuthFailure ? 60_000 : 30_000;
        if (!isAuto || nowMs - lastQuoteFailureNotifyMsRef.current >= notifyIntervalMs) {
          lastQuoteFailureNotifyMsRef.current = nowMs;
          addToast(
            isAuthFailure ? 'ERROR' : 'WARNING',
            isAuthFailure ? 'Terminal Session Required' : 'Market Quote Feed',
            isAuthFailure
              ? `${detail} Quotes stay stale until you sign in again.`
              : detail
          );
          if (!isAuto) triggerUserFeedback(`Market Quote Alert: ${detail}`, true);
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
      // PERF-007: a hidden tab still triggers renders and network churn it cannot
      // show. Skip the poll while backgrounded; the next tick resumes on focus.
      if (typeof document !== 'undefined' && document.hidden) return;
      handleFetchLiveQuotes(true);
    }, 3000);

    return () => clearInterval(interval);
  }, [autoSyncQuotes]);

  // Quiet periodic reconciliation: keeps the report fresh (45s window) for the
  // Live gate without operator clicks or toasts. Fail-soft to null on error.
  useEffect(() => {
    let cancelled = false;
    const reconcile = async () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      try {
        // GG-MD-ORD-003: the periodic reconcile used to fetch positions only, so
        // broker orders never appeared until the manual Sync button. Fetch both and
        // merge orders additively (never drops a locally-finalized order).
        const [res, rawOrders] = await Promise.all([
          listAlpacaPositions(),
          listAlpacaOrders('all', 100)
        ]);
        const broker = res.positions
          .map((p) => mapAlpacaPosition(p, res.environment))
          .filter((p): p is ActivePosition => p !== null);
        if (cancelled) return;
        const brokerOrders = rawOrders.map((o) => mapAlpacaOrder(o));
        if (brokerOrders.length > 0) {
          setOrderHistory((prev) => mergeLiveOrders(prev, brokerOrders));
        }
        const localLive = marketStateRef.current.positions.filter((p) => p.status === 'OPEN' && !isShadowBookPosition(p));
        setReconciliationReport(buildReconciliationReport(localLive, broker, []));

        // M10: broker truth is authoritative on the quiet cycle too, not only on
        // manual Sync. Drop a local LIVE position the broker no longer holds so a
        // stale phantom cannot later fire a spurious exit order. Only drop when the
        // broker responded authoritatively (res.ok), never on a transient fetch error.
        if (res.ok) {
          const brokerSymbols = new Set(broker.map((p) => p.symbol.toUpperCase()));
          const phantomIds = localLive
            .filter((p) => !brokerSymbols.has(p.symbol.toUpperCase()))
            .map((p) => p.id);
          if (phantomIds.length > 0) {
            setPositions((prev) => prev.filter((p) => !phantomIds.includes(p.id)));
            addLog('SYSTEM', `[RECONCILIATION] ${phantomIds.length} local LIVE position(s) no longer held at Alpaca; dropped from active book (no closure journaled).`, '');
          }

          // B3-5: broker truth also RECOVERS. A position the broker holds but the
          // terminal is not tracking (crash/restart/storage wipe) is re-imported as
          // an UNMANAGED position — recovery reconstructs an existing trade, it
          // never creates a new economic one (no order is placed here).
          const localSymbols = new Set(localLive.map((p) => p.symbol.toUpperCase()));
          const orphans = broker.filter((p) => !localSymbols.has(p.symbol.toUpperCase()));
          if (orphans.length > 0) {
            setPositions((prev) => {
              const existingIds = new Set(prev.map((p) => p.id));
              const add = orphans.filter((o) => !existingIds.has(o.id));
              return add.length > 0 ? [...prev, ...add] : prev;
            });
            addLog('SYSTEM', `[RECOVERY] ${orphans.length} broker position(s) not tracked locally were reconstructed as unmanaged (auto risk controls disabled).`, '');
          }
        }

        // F-08 prerequisite: push LIVE position metadata to the server so it can
        // observe exit levels even when no browser is attached (observability
        // only; the server places no LIVE orders yet).
        if (localLive.length > 0) {
          void (async () => {
            try {
              await fetch('/api/alpaca/live-positions/sync', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...(await getOperatorAuthHeaders()) },
                body: JSON.stringify({
                  positions: localLive.map((p) => ({
                    symbol: p.symbol,
                    direction: p.direction,
                    quantity: p.quantity,
                    stopLossPrice: p.stopLossPrice ?? null,
                    targetPrice: p.targetPrice ?? null,
                    orderId: p.orderId ?? null,
                    openedAtMs: p.openedAtMs ?? Date.now()
                  }))
                })
              });
            } catch {
              /* best-effort */
            }
          })();
        }
      } catch {
        if (!cancelled) setReconciliationReport(null);
      }
    };
    void reconcile();
    const timer = setInterval(reconcile, 30000);
    return () => { cancelled = true; clearInterval(timer); };
  }, []);

  // Sync Live Positions and Orders directly from Alpaca (US broker, server-env keys)
  const handleSyncAlpacaPositionsAndOrders = async () => {
    if (brokerSyncInFlightRef.current) return;
    brokerSyncInFlightRef.current = true;
    setIsSyncingBroker(true);
    addToast('INFO', 'Syncing with Alpaca', 'Querying live open positions and order history directly from Alpaca Paper API...');

    try {
      const [positionsResult, rawOrders] = await Promise.all([
        listAlpacaPositions(),
        listAlpacaOrders('all', 100)
      ]);

      const liveAlpacaPositions: ActivePosition[] = positionsResult.positions
        .map((p) => mapAlpacaPosition(p, positionsResult.environment))
        .filter((p): p is ActivePosition => p !== null);
      const liveAlpacaOrders: TradeOrder[] = rawOrders.map((o) => mapAlpacaOrder(o));

      // F-01: produce a REAL reconciliation report from local-vs-broker truth so
      // the Live gate has a genuine verdict (it previously never left null, which
      // permanently paused Live entries).
      try {
        const localLive = marketStateRef.current.positions.filter((p) => p.status === 'OPEN' && !isShadowBookPosition(p));
        setReconciliationReport(buildReconciliationReport(localLive, liveAlpacaPositions, liveAlpacaOrders));

        // F-02: a local LIVE position the broker does not hold is a phantom.
        // Broker truth wins (it is dropped from the active book), but never
        // silently — surface it so it is reconciled, not lost.
        const brokerSymbols = new Set(liveAlpacaPositions.map((p) => p.symbol.toUpperCase()));
        const phantomLocal = localLive.filter((p) => !brokerSymbols.has(p.symbol.toUpperCase()));
        if (phantomLocal.length > 0) {
          const names = phantomLocal.map((p) => p.symbol).join(', ');
          addLog('SYSTEM', `[RECONCILIATION] ${phantomLocal.length} local LIVE position(s) not held at Alpaca: ${names}. Broker truth wins; reconcile or close manually.`, '');
          addToast('WARNING', 'Phantom local positions', `${names}: not held at Alpaca. Removed from the active book (no closure journaled).`);
        }
      } catch {
        setReconciliationReport(null);
      }

      // S2/Part 9: the SERVER canonical LIVE book is authoritative. Fetch it so it
      // can win over the browser's own Alpaca observation (no resurrection, no valid
      // position loss, no browser-authored truth).
      let serverLiveBook: ServerLiveAuthorityView | null = null;
      try {
        const lb = await fetch('/api/alpaca/live-book', { headers: { ...getTerminalAuthHeaders() } });
        if (lb.ok) {
          const data = await lb.json().catch(() => null);
          if (data?.book && Array.isArray(data.book.positions)) serverLiveBook = data.book as ServerLiveAuthorityView;
        }
      } catch {
        serverLiveBook = null;
      }

      setPositions((prev) => {
        const shadowPositions = prev.filter((p) => isShadowBookPosition(p));
        // Preserve the tracked LIVE position's identity/lineage when a broker
        // snapshot arrives, so the eventual exit journals under the ORIGINAL
        // entryOrderId (GGMD closureLifecycle).
        const trackedBySymbol = new Map<string, ActivePosition>();
        for (const p of prev) {
          if (!isShadowBookPosition(p)) trackedBySymbol.set(p.symbol.toUpperCase(), p);
        }
        const mergedLive = liveAlpacaPositions.map((p) => {
          const tracked = trackedBySymbol.get(p.symbol.toUpperCase());
          return tracked ? mergeBrokerSnapshotIntoTracked(tracked, p) : p;
        });
        const merged = [...mergedLive, ...shadowPositions];
        // GGMD-032: idempotent merge — dedupe by stable id so rehydration can never
        // produce duplicate rows (broker truth authoritative, shadow preserved).
        const byId = new Map<string, ActivePosition>();
        for (const p of merged) byId.set(p.id, p);
        const deduped = [...byId.values()];
        // Server canonical LIVE truth wins over the browser merge when available.
        const authoritative = serverLiveBook ? reconcileBrowserWithServerAuthority(deduped, serverLiveBook).positions : deduped;
        // PERF-005: persistence is owned by App's coalesced writer; writing here too
        // meant a synchronous JSON.stringify inside a (StrictMode double-invoked)
        // state updater.
        return authoritative;
      });

      setOrderHistory((prev) => {
        // GGMD orderHistoryMerge: additive, never drops a locally-finalized order;
        // a broker/older copy can never downgrade an EXITED order or erase exit metadata.
        const merged = mergeLiveOrders(prev, liveAlpacaOrders);
        // PERF-005: persistence is owned by App's coalesced writer (see above).
        // GGMD-011: record discrete order-lifecycle events (fire-and-forget; never blocks).
        recordOrderLifecycleDiff(prev, merged);
        return merged;
      });

      triggerUserFeedback(`✓ Synced with Alpaca: ${liveAlpacaPositions.length} active position(s) found in Alpaca.`);
      addToast('SUCCESS', 'Alpaca Portfolio Synced', `Found ${liveAlpacaPositions.length} active position(s) in your Alpaca account.`);
      addLog('API_ACK', `Synced live portfolio with Alpaca: ${liveAlpacaPositions.length} open position(s).`);
      // GGMD-035: reconciliation (not order submission) finalizes a pending square-off.
      void clearFlatPendingSquareOffs(new Set(liveAlpacaPositions.map((p) => p.symbol.toUpperCase())))
        .then((cleared) => {
          if (cleared > 0) addLog('SYSTEM', `✓ PENDING SQUARE-OFF CONFIRMED: ${cleared} position(s) flat by reconciliation.`, '');
        })
        .catch(() => {});
    } catch (err: any) {
      triggerUserFeedback(`Alpaca Sync Error: ${err.message}`, true);
      addToast('ERROR', 'Alpaca Gateway Error', err.message);
    } finally {
      brokerSyncInFlightRef.current = false;
      setIsSyncingBroker(false);
    }
  };

  // Sync Live Positions and Orders directly from Alpaca (US broker, server-env keys)
  const handleSyncPositionsAndOrders = async () => {
    return handleSyncAlpacaPositionsAndOrders();
  };

  return {
    quotes,
    spotIndices,
    quoteSource,
    lastQuoteSyncTime,
    isFetchingQuotes,
    isSyncingBroker,
    reconciliationReport,
    wsStatus: streamStatus,
    handleFetchLiveQuotes,
    handleSyncPositionsAndOrders,
    handleSyncAlpacaPositionsAndOrders
  };
}
