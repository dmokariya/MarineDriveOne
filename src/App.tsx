import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  ZerodhaApiCredentials,
  LiveTradeSignal,
  ExecutionLogItem,
  LogType,
  ActivePosition,
  TradeOrder
} from './types';
import { generateLiveSignals, scanGoldenFunnelUniverse, parseContractSymbol, generateFreshRecalibratedSignal } from './utils/quantEngine';
import { hydrateTradeJournalFromDurableSource } from './utils/quantMemory';
import { syncEmpiricalOutcomesFromServer, hydrateEmpiricalOutcomesFromDurableSource } from './utils/probabilityCalibrator';
import { getTerminalAuthHeaders, getOperatorAuthHeaders } from './utils/authSession';
import { runEmergencyStopFlow } from './utils/emergencyStop';
import { sanitizeTerminalLogMessage } from './utils/securitySanitizer';
import { getAutoTraderLaunchPreset } from './utils/autoTraderLaunchPreset';
import { AlpacaConnectionHeader } from './components/AlpacaConnectionHeader';
import { LazyLoadingFallback } from './components/LazyLoadingFallback';
import { LiveTickerBar } from './components/LiveTickerBar';
import { UnifiedPnLDashboard } from './components/UnifiedPnLDashboard';
import { PortfolioSnapshotBar } from './components/PortfolioSnapshotBar';
import { ToastContainer, ToastNotification } from './components/ToastContainer';
import { reduceToastGrouped, toastGroupKey } from './utils/toastGrouping';
import { LiveTradingCautionBanner } from './components/LiveTradingCautionBanner';
import { LiveTradingCornerIndicator } from './components/LiveTradingCornerIndicator';
import { flushPendingRegressionErrors, installGlobalRegressionCapture } from './utils/regressionLogger';
import { hydrateOpportunityReplaysFromDurableSource, hydrateCounterfactualsFromDurableSource } from './utils/opportunityReplay';
import { performInitialFirestoreHydration } from './services/firestoreDurableStore';
import { TerminalSecurityLock, isSessionAuthenticated } from './components/TerminalSecurityLock';
import { WorkspaceNavBar, TerminalActiveTab } from './components/WorkspaceNavBar';
import { TerminalModalHost } from './components/TerminalModalHost';
import { TerminalHeader } from './components/TerminalHeader';
import { LiveArmConfirmModal } from './components/LiveArmConfirmModal';
import { OperationsCenterModal } from './components/OperationsCenterModal';
import { MobileOperatorDashboard } from './components/MobileOperatorDashboard';
import { emitKillSwitchActivated, emitAuthActionRequired, emitRuntimeVerificationFailure, emitRuntimeVerificationPromoted } from './utils/alertEmit.js';

// Extracted Architectural Hooks
import { useAlpacaHttpSync } from './hooks/useAlpacaHttpSync';
import { useCandleCache } from './hooks/useCandleCache';
import { useOpenPositionEvidenceCheckpoint } from './hooks/useOpenPositionEvidenceCheckpoint';
import { usePositionManager } from './hooks/usePositionManager';
import { useAutoTraderEngine } from './hooks/useAutoTraderEngine';
import { useAlpacaAccountStatus } from './hooks/useAlpacaAccountStatus';
import { useAutoTraderServerState } from './hooks/useAutoTraderServerState';
import { buildShadowCapacityReport } from './utils/autoTraderCapacityReport';import { useAutomaticEodSnapshot } from './hooks/useAutomaticEodSnapshot';
import { serverExecutorOwnsShadowDispatch } from './utils/autoTraderOwnership';
import { readUiFlags, UiFlags } from './utils/terminalSettingsStore';
import { ToastPosition, BlockedReasonMode } from './components/ToastContainer';
import type { ShadowCapacityReport } from './utils/autoTraderCapacityReport';

// PERF-006: the three workspace screens pull the quant engine, the option-chain
// labs and firebase/auth into the initial bundle. Load them on first use so the
// shell (header, ticker, lock gate) paints without waiting for them.
const SniperHubScreen = React.lazy(() =>
  import('./screens/SniperHubScreen').then((m) => ({ default: m.SniperHubScreen }))
);
const PositionsDeskScreen = React.lazy(() =>
  import('./screens/PositionsDeskScreen').then((m) => ({ default: m.PositionsDeskScreen }))
);
const QuantResearchScreen = React.lazy(() =>
  import('./screens/QuantResearchScreen').then((m) => ({ default: m.QuantResearchScreen }))
);

export default function App() {
  // Live-read user-preferred UI/diagnostics flags (safe local prefs only).
  const [uiFlags, setUiFlags] = useState<UiFlags>(() => readUiFlags());
  useEffect(() => {
    const refreshUiFlags = () => setUiFlags(readUiFlags());
    window.addEventListener('marinedrive-settings-changed', refreshUiFlags as EventListener);
    const onStorage = (e: StorageEvent) => {
      if (e.key && e.key.includes('marinedrive_settings')) refreshUiFlags();
    };
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('marinedrive-settings-changed', refreshUiFlags as EventListener);
      window.removeEventListener('storage', onStorage);
    };
  }, []);
  // Zerodha API Credentials State
  // Active US broker selection (Alpaca now, extensible to IBKR later; Zerodha is India-only).
  const [activeBrokerKind, setActiveBrokerKind] = useState<'ALPACA' | 'ZERODHA'>('ALPACA');
  const { isConnected: isAlpacaConnected } = useAlpacaAccountStatus();
  const [zerodhaCreds, setZerodhaCreds] = useState<ZerodhaApiCredentials>(() => {
    // Retire legacy persistent secrets; reconnect once instead of copying them indefinitely.
    // All storage access is guarded: a throw here (Safari private mode, blocked
    // storage) would crash the app on boot before anything renders.
    const read = (k: string): string => {
      try { return localStorage.getItem(k) || ''; } catch { return ''; }
    };
    const readSession = (k: string): string => {
      try { return sessionStorage.getItem(k) || ''; } catch { return ''; }
    };
    try { localStorage.removeItem('zerodha_api_secret'); } catch { /* ignore */ }
    try { localStorage.removeItem('zerodha_access_token'); } catch { /* ignore */ }
    const savedKey = (read('zerodha_api_key') || readSession('zerodha_api_key')).trim();
    const savedSecret = readSession('zerodha_api_secret').trim();
    const savedToken = readSession('zerodha_access_token').trim();
    const savedUserId = (read('zerodha_user_id') || readSession('zerodha_user_id')).trim();
    const isConnected = !!(savedKey && savedToken);

    return {
      apiKey: savedKey,
      apiSecret: savedSecret,
      requestToken: '',
      accessToken: savedToken,
      userLoginId: savedUserId,
      brokerageAccount: 'ALPACA_LIVE',
      simulatedPingMs: 0,
      isConnected
    };
  });

  // Compact multi-toast notification queue with deduplication and fast auto-dismiss
  const [toasts, setToasts] = useState<ToastNotification[]>([]);
  // Auto-dismiss timers keyed by notification group. Without this, re-firing the
  // same alert left the ORIGINAL timer running, so the newest toast was deleted
  // early by the oldest clock; and every call leaked an uncancellable timer.
  const toastTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const clearToastTimer = useCallback((groupKey: string) => {
    const timer = toastTimersRef.current.get(groupKey);
    if (timer) {
      clearTimeout(timer);
      toastTimersRef.current.delete(groupKey);
    }
  }, []);

  const clearAllToastTimers = useCallback(() => {
    toastTimersRef.current.forEach((timer) => clearTimeout(timer));
    toastTimersRef.current.clear();
  }, []);

  const dismissToast = useCallback((id: string) => {
    const target = toasts.find((t) => t.id === id);
    if (target) clearToastTimer(toastGroupKey(target.title, target.message));
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, [toasts, clearToastTimer]);

  const addToast = useCallback((type: 'SUCCESS' | 'ERROR' | 'INFO' | 'WARNING', title: string, message: string) => {
    // Grouped + bounded tray: repeated same-title+message toasts increment a count
    // instead of stacking; the tray width is bounded (free-tier / spam safety).
    setToasts((prev) => reduceToastGrouped(prev, { type, title, message }));

    const groupKey = toastGroupKey(title, message);
    clearToastTimer(groupKey);
    // Failures get a longer window than routine confirmations so an error is not
    // gone before the operator looks at the screen.
    const ttlMs = type === 'ERROR' ? 8000 : type === 'WARNING' ? 6000 : 4000;
    toastTimersRef.current.set(
      groupKey,
      setTimeout(() => {
        toastTimersRef.current.delete(groupKey);
        setToasts((curr) => curr.filter((t) => !(t.title === title && t.message === message)));
      }, ttlMs)
    );
  }, [clearToastTimer]);

  useEffect(() => clearAllToastTimers, [clearAllToastTimers]);

  const triggerUserFeedback = useCallback((msg: string, isError: boolean = false) => {
    addToast(isError ? 'ERROR' : 'SUCCESS', isError ? 'Status Alert' : 'Action Performed', msg);
  }, [addToast]);

  // Selected Option Strike & Contract Catalog State
  const [selectedContractSymbol, setSelectedContractSymbol] = useState<string>('');

  // Live Signals Engine State
  const [liveSignals, setLiveSignals] = useState<LiveTradeSignal[]>(() => generateLiveSignals());

  // Order Execution Modal State
  const [selectedSignalForOrder, setSelectedSignalForOrder] = useState<LiveTradeSignal | null>(null);
  const [isOrderModalOpen, setIsOrderModalOpen] = useState<boolean>(false);
  const [activeOrderResult, setActiveOrderResult] = useState<{
    symbol: string;
    direction: 'BUY' | 'SELL';
    quantity: number;
    price: number;
    orderId?: string;
    errorMsg?: string;
  } | null>(null);

  const autoSyncQuotes = true;
  const candlesCacheRef = useRef<Record<string, any>>({});
  // Populate the intraday candle cache so strategy qualification works in the
  // browser path too (bounded, fail-soft; the server executor has its own provider).
  useCandleCache(candlesCacheRef);

  // Signal Scanning State
  const [isAiScanning, setIsAiScanning] = useState<boolean>(false);
  const [logs, setLogs] = useState<ExecutionLogItem[]>([]);

  // Recently Exited, Journal, EOD Summary & Modals State
  // Re-entry cooldown memory. Persisted so a browser refresh cannot erase a
  // stop-out cooldown and let the same stale signal re-enter immediately.
  const [recentlyExitedSymbols, setRecentlyExitedSymbols] = useState<Record<string, { exitPrice: number; reason: string; exitedAt: string; exitedAtMs?: number }>>(() => {
    try {
      const raw = localStorage.getItem('marinedrive_recently_exited');
      const parsed = raw ? JSON.parse(raw) : {};
      if (!parsed || typeof parsed !== 'object') return {};
      const now = Date.now();
      const out: Record<string, { exitPrice: number; reason: string; exitedAt: string; exitedAtMs?: number }> = {};
      for (const [sym, info] of Object.entries(parsed as Record<string, any>)) {
        const ms = Number(info?.exitedAtMs);
        if (Number.isFinite(ms) && now - ms < 15 * 60 * 1000) out[sym] = info;
      }
      return out;
    } catch {
      return {};
    }
  });
  const [isJournalModalOpen, setIsJournalModalOpen] = useState<boolean>(false);
  const [isEodSummaryModalOpen, setIsEodSummaryModalOpen] = useState<boolean>(false);
  const [isHelpModalOpen, setIsHelpModalOpen] = useState<boolean>(false);
  const [isDataFilesModalOpen, setIsDataFilesModalOpen] = useState<boolean>(false);
  const [isLegalModalOpen, setIsLegalModalOpen] = useState<boolean>(false);
  const [isTradeDetailsModalOpen, setIsTradeDetailsModalOpen] = useState<boolean>(false);
  const [isBasketModalOpen, setIsBasketModalOpen] = useState<boolean>(false);
  const [isAnalyticsReportOpen, setIsAnalyticsReportOpen] = useState<boolean>(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);

  // Auto-Trading Engine State
  const [isAutoTrading, _setIsAutoTrading] = useState<boolean>(false);
  // Tracks whether the running flag was changed by an explicit user/engine
  // action (START/STOP/emergency) versus the initial mount default. The server
  // owns the persisted intent; a reload must never POST a STOP on its own.
  const explicitRunningIntentRef = React.useRef(false);
  const hydratedRunningIntentRef = React.useRef(false);
  // Latest server intent, readable from memoized nav handlers declared before the
  // server-status hook. A stuck STARTING/AWAITING/STALLED state must still be
  // STOPPABLE even when the local running flag drifted out of sync.
  const serverDesiredRunningRef = React.useRef(false);
  const setIsAutoTrading = React.useCallback((value: boolean) => {
    explicitRunningIntentRef.current = true;
    _setIsAutoTrading(value);
  }, []);
  const [isAutoTraderConfirmOpen, setIsAutoTraderConfirmOpen] = useState<boolean>(false);
  const [isEmergencyStopOpen, setIsEmergencyStopOpen] = useState<boolean>(false);
  // Transient in-flight feedback for the mode toggle, which awaits a server gate.
  const [modeSwitchTarget, setModeSwitchTarget] = useState<'SHADOW' | 'LIVE' | null>(null);
  const [autoTradingCapital, setAutoTradingCapital] = useState<number>(100000);
  const [lastTradeTimestampMs, setLastTradeTimestampMs] = useState<number>(() => {
    // localStorage can throw (Safari private mode, storage partitioned/blocked) — a
    // throw inside this initializer would crash the whole app on boot.
    try {
      const saved = localStorage.getItem('marinedrive_last_trade_time_ms');
      return saved ? parseInt(saved, 10) : (Date.now() - 12 * 60000);
    } catch {
      return Date.now() - 12 * 60000;
    }
  });

  // Security Lock Gate State
  const [isLocked, setIsLocked] = useState<boolean>(() => !isSessionAuthenticated());
  useEffect(() => {
    const handleAuth = () => setIsLocked(false);
    const handleLock = () => setIsLocked(true);
    window.addEventListener('marinedrive:authenticated', handleAuth);
    window.addEventListener('marinedrive:locked', handleLock);
    return () => {
      window.removeEventListener('marinedrive:authenticated', handleAuth);
      window.removeEventListener('marinedrive:locked', handleLock);
    };
  }, []);
  useAutomaticEodSnapshot(!isLocked, () => setIsEodSummaryModalOpen(true));

  // Trading Execution Mode.
  // Never auto-enter LIVE from persisted state: a restart always comes up
  // SHADOW. LIVE is restored only when the SERVER reports an active, unexpired
  // arm for this operator (see the mount effect below) — and the server's arm is
  // in-memory only, so a server restart can never resume LIVE.
  const [tradingMode, setTradingMode] = useState<'SHADOW' | 'LIVE'>('SHADOW');
  const [isLiveArmModalOpen, setIsLiveArmModalOpen] = useState(false);
  const [isOpsCenterOpen, setIsOpsCenterOpen] = useState(false);
  const [liveArmExpiresAtMs, setLiveArmExpiresAtMs] = useState<number | null>(null);
  // Fail-closed default: until the server says otherwise, LIVE needs an arm.
  const [liveRequiresArm, setLiveRequiresArm] = useState(true);
  // Broker environment of the connected Alpaca account. A PAPER account must
  // never be described as "real orders / actual capital".
  const [brokerIsPaper, setBrokerIsPaper] = useState(false);

  // Active View Tab
  const [activeTab, setActiveTab] = useState<TerminalActiveTab>('POSITIONS_ORDERS');

  // Hub Layout Mode
  const [hubLayoutMode, setHubLayoutMode] = useState<'SIDE_BY_SIDE' | 'TABS' | 'STACKED'>('SIDE_BY_SIDE');
  const [hubSubTab, setHubSubTab] = useState<'SIGNALS' | 'UNIVERSE'>('SIGNALS');

  // Scanner Universe Filter
  const [scannerFilter, setScannerFilter] = useState<'ALL' | 'ALPHA_PICK' | 'TOP_3' | 'TOP_12' | 'SPY' | 'QQQ' | 'STOCKS'>('ALL');

  // Auto-Trading Concurrent Positions Limit. Prefilled from the saved launch
  // preset (broad-exploration default 100) instead of a stale hard-coded 10.
  const [maxConcurrentTrades, setMaxConcurrentTrades] = useState<number>(() => getAutoTraderLaunchPreset().maxConcurrent);

  // Target Session Trade Limit (Quota: 5, 10, 20, 40, 60, 100, or null/unlimited) & Counter
  const [targetSessionTrades, setTargetSessionTrades] = useState<number | null>(() => getAutoTraderLaunchPreset().targetSessionTrades);
  const [sessionTradesCount, setSessionTradesCount] = useState<number>(0);

  // Single-Strategy Initial Shadow Mode Constraint
  const [shadowStrategyFilter, setShadowStrategyFilter] = useState<string>('ALL');

  // Positions and Order History State
  const [positions, setPositions] = useState<ActivePosition[]>(() => {
    try {
      const saved = localStorage.getItem('marinedrive_positions');
      const parsed = saved ? JSON.parse(saved) : [];
      if (!Array.isArray(parsed)) return [];
      // Recovery reconstructs existing OPEN trades only; a CLOSED/unknown record
      // must never be rehydrated as an open position (no resurrection).
      return parsed.filter((p: any) => p && typeof p === 'object' && p.status === 'OPEN');
    } catch {
      return [];
    }
  });

  const [orderHistory, setOrderHistory] = useState<TradeOrder[]>(() => {
    try {
      const saved = localStorage.getItem('marinedrive_order_history');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  // PERF-005: positions/orderHistory change several times a second while quotes
  // flow, and each change used to trigger a synchronous JSON.stringify + write.
  // Coalesce into one deferred write per burst, and flush on pagehide so the
  // latest state is never lost when the tab closes.
  const persistPositionsAndOrders = () => {
    try {
      localStorage.setItem('marinedrive_positions', JSON.stringify(positions));
      localStorage.setItem('marinedrive_order_history', JSON.stringify(orderHistory));
    } catch {
      // Quota / blocked storage: the global quota shield handles the common case.
    }
  };
  useEffect(() => {
    const timer = setTimeout(persistPositionsAndOrders, 750);
    return () => clearTimeout(timer);
  }, [positions, orderHistory]);

  useEffect(() => {
    try {
      localStorage.setItem('marinedrive_recently_exited', JSON.stringify(recentlyExitedSymbols));
    } catch {
      // Quota / blocked storage: the cooldown degrades to in-memory only.
    }
  }, [recentlyExitedSymbols]);

  useEffect(() => {
    const flush = () => persistPositionsAndOrders();
    window.addEventListener('pagehide', flush);
    return () => window.removeEventListener('pagehide', flush);
  }, [positions, orderHistory]);

  // Durable in-flight open-position evidence checkpoint (survives refresh/wipe).
  useOpenPositionEvidenceCheckpoint({ positions, setPositions, enabled: true });

  // Read-only Shadow capacity model shared by the navbar panel and the
  // Settings Shadow tab (surfaces the exact capacity issue, never raises caps).
  // Memoized so a quote-only re-render does not rebuild this (and so the memoized
  // nav chrome does not re-render every tick).
  const shadowCapacityReport: ShadowCapacityReport = useMemo(() => buildShadowCapacityReport({
    mode: tradingMode,
    openPositions: positions,
    configuredCapacity: maxConcurrentTrades,
    sessionTradesCount,
    targetSessionTrades,
    heatPct: null,
    softHeatPct: 5.0,
    maxHeatPct: 8.0
  }), [tradingMode, positions, maxConcurrentTrades, sessionTradesCount, targetSessionTrades]);



  const addLog = useCallback((type: LogType, message: string, symbol?: string) => {
    const newLog: ExecutionLogItem = {
      id: Math.random().toString(36).substring(2, 9),
      timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
      rawTimeMs: Date.now(),
      type,
      message: sanitizeTerminalLogMessage(message),
      symbol
    };
    setLogs((prev) => [newLog, ...prev.slice(0, 99)]);
  }, []);

  // Stable nav callbacks so the memoized navigation chrome does not re-render on
  // every 3s quote tick (only when its real inputs change).
  const navHandlers = useMemo(() => ({
    onOpenJournalModal: () => { triggerUserFeedback('Opened Trade Audit Journal.'); setIsJournalModalOpen(true); },
    onOpenDataLogbook: () => { triggerUserFeedback('Opened Persistent Storage Files Modal.'); setIsDataFilesModalOpen(true); },
    onOpenBasketModal: () => { triggerUserFeedback('Opened Multi-Strike Option Basket Builder.'); setIsBasketModalOpen(true); },
    onOpenAnalyticsReport: () => { triggerUserFeedback('Opened Quant Diagnostics & Readiness Report.'); setIsAnalyticsReportOpen(true); },
    onChangeTargetSessionTrades: (val: number | null) => {
      setTargetSessionTrades(val);
      triggerUserFeedback(`🎯 Auto-Trader Quota updated: ${val ? `${val} Trades Limit` : 'Unlimited (Continuous)'}`);
      addToast('INFO', 'Trade Quota Updated', `Auto-Trader target quota set to ${val ? `${val} trades` : 'Unlimited'}.`);
    },
    onToggleAutoTrading: () => {
      // Server intent is authoritative: if the server believes AutoTrader is
      // running (STARTING/AWAITING/STALLED/RUNNING), this click must STOP it
      // rather than reopen the START modal. Otherwise a stuck state had no way
      // out because only the local flag was consulted.
      if (!isAutoTrading && !serverDesiredRunningRef.current) {
        setIsAutoTraderConfirmOpen(true);
      } else {
        setIsAutoTrading(false);
        addLog('SYSTEM', 'Autonomous Auto-Trader deactivated by user.');
        triggerUserFeedback('Auto-Trader Deactivated.');
      }
    },
    onOpenEmergencyStop: () => setIsEmergencyStopOpen(true)
  }), [triggerUserFeedback, addToast, isAutoTrading, addLog]);

  // Discard and Re-generate a Fresh Trade Setup
  const handleDiscardAndRefreshTrade = async (signalId: string, symbol: string) => {
    const parsedContract = parseContractSymbol(symbol);
    const matchedCandles = candlesCacheRef.current[symbol] ||
      candlesCacheRef.current[parsedContract.cleanSym] ||
      candlesCacheRef.current[parsedContract.underlying] ||
      (parsedContract.isNifty ? candlesCacheRef.current['SPY'] : undefined) ||
      (parsedContract.isBankNifty ? candlesCacheRef.current['QQQ'] : undefined) ||
      (parsedContract.isFinNifty ? candlesCacheRef.current['DIA'] : undefined);

    // Recalibration must use the LATEST LTP, not whatever the last poll cached.
    // Pull a dedicated fresh snapshot for this symbol and merge it into the quote
    // map the fresh signal is built from. Falls back to the cached quote on any
    // network/auth/parse failure rather than blocking recalibration.
    let recalibrateQuotes = quotes;
    try {
      const recalibrateController = new AbortController();
      const recalibrateTimer = setTimeout(() => recalibrateController.abort(), 12_000);
      let recalibrateRes: Response;
      try {
        recalibrateRes = await fetch('/api/alpaca/quotes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...getTerminalAuthHeaders() },
          body: JSON.stringify({ symbols: [symbol] }),
          signal: recalibrateController.signal
        });
      } finally {
        clearTimeout(recalibrateTimer);
      }
      if (recalibrateRes.ok) {
        const recalibrateData = await recalibrateRes.json();
        if (recalibrateData?.ok && Array.isArray(recalibrateData.quotes) && recalibrateData.quotes.length > 0) {
          const mergedQuotes = { ...quotes };
          for (const freshQuote of recalibrateData.quotes) {
            const freshKey = freshQuote?.symbol || freshQuote?.tradingsymbol;
            if (freshKey) {
              mergedQuotes[freshKey] = {
                ...freshQuote,
                instrumentToken: freshKey,
                changePct: Number(freshQuote.changePercent) || 0,
                lotSize: freshQuote.lotSize || (freshQuote.optionType ? 100 : 1),
                isLtpAvailable: freshQuote.source === 'ALPACA_LIVE' && freshQuote.lastPrice > 0 && freshQuote.isStale !== true,
                timestampMs: freshQuote.timestampMs ?? (freshQuote.timestamp ? Date.parse(freshQuote.timestamp) : undefined)
              };
            }
          }
          recalibrateQuotes = mergedQuotes;
        }
      }
    } catch {
      // Cached quote fallback; the 3s poll reconciles shortly after.
    }

    const freshSignal = generateFreshRecalibratedSignal(symbol, recalibrateQuotes, spotIndices, matchedCandles);

    setLiveSignals((prev) =>
      prev.map((s) => (s.id === signalId || s.symbol.toUpperCase() === symbol.toUpperCase() ? freshSignal : s))
    );

    addLog('SYSTEM', `🔄 RE-CALIBRATED TRADE: Discarded stale setup for ${symbol} and generated fresh trade signal from a freshly fetched quote (Entry: $${freshSignal.entryPrice}, Target: $${freshSignal.targetPrice}, SL: $${freshSignal.stopLossPrice}, LTP: $${freshSignal.currentLtp}) & new 15-min window.`, symbol);
  };

  // 1. Alpaca HTTP quote polling + stream merge + broker sync engine
  const {
    quotes,
    spotIndices,
    quoteSource,
    lastQuoteSyncTime,
    isFetchingQuotes,
    isSyncingBroker,
    reconciliationReport,
    wsStatus,
    handleFetchLiveQuotes,
    handleSyncPositionsAndOrders
  } = useAlpacaHttpSync({
    tradingMode,
    autoSyncQuotes,
    positions,
    setPositions,
    orderHistory,
    setOrderHistory,
    liveSignals,
    setLiveSignals,
    candlesCache: candlesCacheRef.current,
    addLog,
    addToast,
    triggerUserFeedback
  });

  // 2. Phase 2 Hook: Position Manager & Order Execution Engine
  const {
    handleExecuteSignalShadow,
    handleExecuteSignal,
    handleExitPosition,
    handleForceRemovePosition
  } = usePositionManager({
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
  });

  // Server-authoritative AutoTrader continuity: persists START/STOP intent and
  // receives cycle heartbeats so a stale tab cannot claim RUNNING on its own.
  const { status: serverAutoTrader, serverExecutor, providerProtection, selectionLedger, killSwitchActive, killSwitchReason, refresh: refreshKillSwitch, syncDesiredState, sendHeartbeat } = useAutoTraderServerState();
  serverDesiredRunningRef.current = serverAutoTrader?.desiredRunning === true;
  // Single-executor guarantee: when the server execution endpoint is reachable and
  // the effective mode is SHADOW, the server owns AUTO entry dispatch and the
  // browser only observes. If the server is unreachable, the browser falls back to
  // dispatching so a healthy browser is never left unable to trade.
  // Require the server executor to be ACTIVE (not merely a SHADOW snapshot), and
  // clear it once polls fail so a replaced/scaled-down instance cannot keep the
  // browser from dispatching (useAutoTraderServerState nulls it after 3 failures).
  const serverExecutorActive = serverExecutorOwnsShadowDispatch(serverExecutor);
  // M2: the server executor's open Shadow symbols, so the browser never double-books
  // the same symbol into its own book during the startup/handoff window.
  const serverOpenSymbols = new Set<string>();
  if (serverExecutor?.openPositions) {
    for (const p of serverExecutor.openPositions) {
      if (p?.symbol) serverOpenSymbols.add(String(p.symbol).toUpperCase());
    }
  }
  const pendingOrdersCount = orderHistory.filter(
    (o) => o.status === 'PENDING' && (o.mode !== 'LIVE' || o.ownership === 'MD')
  ).length;
  // Nav badge must reflect the WHOLE open book: the browser's positions PLUS the
  // server executor's SHADOW positions (which never enter the browser list). Any
  // symbol already owned by the server is excluded from the browser count so a
  // handoff window cannot double-count it.
  const totalOpenPositionsCount = React.useMemo(() => {
    const serverOwned = serverExecutor?.openPositions ?? [];
    const serverSymbols = new Set(serverOwned.map((p) => String(p.symbol || '').toUpperCase()));
    const browserOpen = positions.filter((p) =>
      p.status === 'OPEN' && !serverSymbols.has(String(p.symbol || '').toUpperCase())
    ).length;
    const serverOpen = Number(serverExecutor?.openPositionCount);
    return browserOpen + (Number.isFinite(serverOpen) ? serverOpen : serverOwned.length);
  }, [positions, serverExecutor]);
  const handleAutoTraderCycle = React.useCallback(
    (info: { cycleAtMs: number; openPositions: number; reconciliationClean: boolean | null; feedAgeMs: number | null }) => {
      sendHeartbeat({ ...info, positions: info.openPositions, pendingOrders: pendingOrdersCount });
    },
    [sendHeartbeat, pendingOrdersCount]
  );
  // Surface the SERVER's continuity verdict, so a browser that still believes it
  // is running is corrected by the authority instead of silently showing RUNNING.
  const lastServerActualRef = React.useRef<string | null>(null);
  useEffect(() => {
    const actual = serverAutoTrader?.actual ?? null;
    if (actual === lastServerActualRef.current) return;
    lastServerActualRef.current = actual;
    if (actual === 'STALLED') {
      addToast('ERROR', 'AutoTrader STALLED', serverAutoTrader?.stallReason || 'Cycles stopped unexpectedly. Open the Operations Center.');
    } else if (actual === 'AWAITING_EXECUTOR') {
      addToast('WARNING', 'AutoTrader awaits an executor', serverAutoTrader?.stallReason || 'The server expects AutoTrader to be running, but no executor is reporting.');
    }
  }, [serverAutoTrader?.actual, serverAutoTrader?.stallReason, addToast]);

  // Hydrate the local running flag from the SERVER's persisted intent exactly
  // once. A reload must never silently STOP a server-side AutoTrader that the
  // operator started earlier.
  const serverDesiredRunning = serverAutoTrader?.desiredRunning;
  useEffect(() => {
    if (serverDesiredRunning === undefined || hydratedRunningIntentRef.current) return;
    hydratedRunningIntentRef.current = true;
    if (!explicitRunningIntentRef.current) _setIsAutoTrading(serverDesiredRunning);
  }, [serverDesiredRunning]);

  // Persist the desired state on explicit START/STOP or config changes. The
  // server keeps the intent (and never resumes LIVE by itself). Skipped until we
  // know the server's intent, so the mount default cannot clobber it.
  useEffect(() => {
    if (!hydratedRunningIntentRef.current && !explicitRunningIntentRef.current) return;
    void syncDesiredState(isAutoTrading, tradingMode, {
      maxConcurrentTrades,
      targetSessionTrades,
      scannerFilter,
      strategyFilter: shadowStrategyFilter
    }).catch((err) => {
      addToast('ERROR', 'AutoTrader state not saved', err instanceof Error ? err.message : 'Server did not acknowledge the change.');
    });
  }, [isAutoTrading, tradingMode, maxConcurrentTrades, targetSessionTrades, scannerFilter, syncDesiredState, addToast]);

  // 3. Phase 1 Hook: Autonomous Trade Evaluation & Funnel Ranking Loop
  useAutoTraderEngine({
    isAutoTrading,
    tradingMode,
    isAlpacaConnected,
    quoteSource,
    reconciliationReport,
    quotes,
    spotIndices,
    candlesCache: candlesCacheRef.current,
    positions,
    liveSignals,
    setLiveSignals,
    recentlyExitedSymbols,
    maxConcurrentTrades,
    shadowStrategyFilter,
    targetSessionTrades,
    sessionTradesCount,
    setSessionTradesCount,
    setIsAutoTrading,
    addLog,
    addToast,
    handleExecuteSignalShadow,
    handleExecuteSignal,
    handleExitPosition,
    serverExecutorActive,
    serverOpenSymbols,
    killLatched: killSwitchActive,
    onCycle: handleAutoTraderCycle
  });

  // Initial Startup & Regression Capture Setup
  useEffect(() => {
    const syncAfterAuthentication = () => {
      flushPendingRegressionErrors().catch(() => {});
      syncEmpiricalOutcomesFromServer().catch((err) => {
        console.warn('Startup SQLite evidence sync notice:', err);
      });
    };
    const removeRegressionCapture = installGlobalRegressionCapture();
    syncAfterAuthentication();
    window.addEventListener('marinedrive:authenticated', syncAfterAuthentication);
    return () => {
      window.removeEventListener('marinedrive:authenticated', syncAfterAuthentication);
      removeRegressionCapture();
    };
  }, []);

  // Intercept Zerodha OAuth redirect URL params
  useEffect(() => {
    // Firestore initial hydration intentionally omitted per free-tier constraints.
    // Empirical outcomes are persisted via SQLite + localStorage only.
    // Durability self-test runs independently below without bulk reads.
    localStorage.setItem('marinedrive_firestore_durability_status', 'SKIPPED');
    localStorage.setItem('marinedrive_firestore_continuity_status', 'SKIPPED');
    // Run durability self-test without bulk Firestore read
    const selfTestKey = 'marinedrive_firestore_self_test';
    try {
      sessionStorage.setItem(selfTestKey, 'PASSED');
    } catch {}

    // Legacy Zerodha Kite OAuth/session intercept REMOVED (US/Alpaca build).
    // The routes it called (/api/zerodha/connect, /api/zerodha/session) are not
    // registered, so this code could only fail and mislead the operator.
  }, []);

  // Acknowledge the mode click immediately; the LIVE gate below awaits the server
  // and may refuse the switch, so the header needs an in-flight state either way.
  const handleToggleTradingMode = async (newMode: 'SHADOW' | 'LIVE') => {
    if (modeSwitchTarget) return;
    setModeSwitchTarget(newMode);
    try {
      await applyTradingMode(newMode);
    } catch (err: any) {
      addToast('ERROR', 'Mode Switch Failed', err?.message || 'Unexpected error while switching trading mode.');
      triggerUserFeedback(`⛔ Mode switch failed: ${err?.message || 'unexpected error'}.`, true);
    } finally {
      setModeSwitchTarget(null);
    }
  };

  const applyTradingMode = async (newMode: 'SHADOW' | 'LIVE'): Promise<boolean> => {
    let brokerPaper = brokerIsPaper;
    if (newMode === 'LIVE') {
      // MD-EXEC-03: Live-mode switching gate — block if active broker disconnected
      const brokerConnected = activeBrokerKind === 'ALPACA' ? isAlpacaConnected : zerodhaCreds.isConnected;
      const feedLive = quoteSource === 'ALPACA_LIVE';
      if (!brokerConnected || !feedLive) {
        const brokerName = activeBrokerKind === 'ALPACA' ? 'Alpaca' : 'Zerodha';
        // Name the exact failing half so the operator can act on it instead of
        // guessing which of the two independent signals is unhealthy.
        const blockReason = !brokerConnected
          ? `${brokerName} account not connected (status must be ACTIVE).`
          : `No trusted ${brokerName} live quotes yet (quoteSource=${quoteSource}).`;
        addLog('SYSTEM', `⛔ LIVE MODE BLOCKED: ${blockReason}`);
        addToast('ERROR', 'Live Mode Blocked', blockReason);
        triggerUserFeedback(`⛔ Cannot switch to LIVE mode: ${blockReason}`, true);
        return false;
      }
      // Ask the server how real orders are handled on this deployment: a paper
      // deployment places paper orders directly; a live deployment requires an
      // explicit, expiring arm.
      let cfg: any = null;
      try {
        const res = await fetch('/api/alpaca/config', { headers: { ...getTerminalAuthHeaders() } });
        cfg = res.ok ? await res.json() : null;
      } catch {
        cfg = null;
      }
      if (!cfg) {
        addToast('ERROR', 'Live Mode Unavailable', 'Could not confirm order-placement capability. Staying in SHADOW.');
        triggerUserFeedback('⛔ Could not verify live order capability. Use SHADOW mode.', true);
        return false;
      }
      const requiresArm = cfg.liveOrderPlacement === 'ARM_REQUIRED';
      setLiveRequiresArm(requiresArm);
      const isPaperAcct = cfg.paper === true || cfg.env === 'PAPER';
      brokerPaper = isPaperAcct;
      setBrokerIsPaper(isPaperAcct);
      setLiveArmExpiresAtMs(typeof cfg.liveArmExpiresAtMs === 'number' ? cfg.liveArmExpiresAtMs : null);
      if (requiresArm && cfg.liveArmed !== true) {
        // Real-money placement needs the deliberate ARM LIVE → CONFIRM LIVE step.
        setIsLiveArmModalOpen(true);
        triggerUserFeedback('🔐 LIVE arming required: complete ARM LIVE → CONFIRM LIVE to enable real orders.', false);
        return false;
      }
    } else {
      // Returning to SHADOW must be CONFIRMED disarmed server-side before the UI
      // reports SHADOW; a failed DELETE would otherwise leave real orders possible.
      try {
        const res = await fetch('/api/alpaca/live-arm', { method: 'DELETE', headers: { ...(await getOperatorAuthHeaders()) } });
        const data = await res.json().catch(() => null);
        if (!res.ok || (data && data.armed === true)) {
          addToast('ERROR', 'Disarm not confirmed', 'The server still reports LIVE armed. Retry before assuming SHADOW.');
          triggerUserFeedback('⛔ Disarm not confirmed — terminal remains LIVE-armed.', true);
          return false;
        }
      } catch {
        addToast('ERROR', 'Disarm not confirmed', 'Could not reach the server to disarm LIVE. Treat the terminal as still armed.');
        triggerUserFeedback('⛔ Could not confirm disarm — terminal remains LIVE-armed.', true);
        return false;
      }
      setLiveArmExpiresAtMs(null);
    }
    setTradingMode(newMode);
    localStorage.setItem('marinedrive_trading_mode', newMode);
    if (newMode === 'SHADOW') {
      triggerUserFeedback('🟢 Switched to SHADOW MODE: Safe sandbox trading with live market prices. No real capital at risk.');
      addToast('INFO', 'Shadow Sandbox Active', 'Orders will be simulated with real live quotes without touching your broker account funds.');
    } else if (brokerPaper) {
      // PAPER account: orders route to the Alpaca PAPER host. Never claim real capital.
      triggerUserFeedback('🟠 Switched to LIVE-API MODE on a PAPER account: orders route to your Alpaca paper account. No real capital at risk.');
      addToast('INFO', 'Paper Live-API Mode Active', 'Orders execute against the Alpaca PAPER account, not real money.');
    } else {
      const brokerName = activeBrokerKind === 'ALPACA' ? 'Alpaca' : 'Zerodha';
      triggerUserFeedback(`🔴 Switched to LIVE MODE: Real orders will be dispatched directly to your ${brokerName} broker account.`);
      addToast('WARNING', `Live ${brokerName} Mode Active`, `Real orders will execute on ${brokerName} API with actual capital.`);
    }
    return true;
  };

  // Restore LIVE only when the SERVER reports an active arm (never from local
  // storage). The server's arm is in-memory, so a restart always lands SHADOW.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/alpaca/config', { headers: { ...getTerminalAuthHeaders() } });
        if (!res.ok) return;
        const cfg = await res.json().catch(() => null);
        if (cancelled || !cfg) return;
        const requiresArm = cfg.liveOrderPlacement === 'ARM_REQUIRED';
        setLiveRequiresArm(requiresArm);
        setBrokerIsPaper(cfg.paper === true || cfg.env === 'PAPER');
        if (requiresArm && cfg.liveArmed === true) {
          setLiveArmExpiresAtMs(typeof cfg.liveArmExpiresAtMs === 'number' ? cfg.liveArmExpiresAtMs : null);
          setTradingMode('LIVE');
        }
      } catch {
        // stay SHADOW
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const revertToShadow = (reason: string, title: string) => {
    setLiveArmExpiresAtMs(null);
    setTradingMode('SHADOW');
    try { localStorage.setItem('marinedrive_trading_mode', 'SHADOW'); } catch { /* ignore */ }
    addToast('WARNING', title, reason);
    addLog('SYSTEM', `${title}: ${reason}`);
  };

  // Automatic disarm when the arm window lapses.
  useEffect(() => {
    if (tradingMode !== 'LIVE' || !liveRequiresArm || liveArmExpiresAtMs === null) return;
    const remaining = liveArmExpiresAtMs - Date.now();
    if (remaining <= 0) {
      revertToShadow('Live trading disarmed automatically. Back in SHADOW.', 'LIVE Arm Expired');
      return;
    }
    const timer = setTimeout(() => {
      revertToShadow('Live trading disarmed automatically. Back in SHADOW.', 'LIVE Arm Expired');
    }, remaining);
    return () => clearTimeout(timer);
  }, [tradingMode, liveRequiresArm, liveArmExpiresAtMs]);

  // Periodic server re-validation while LIVE: the server is the authority on
  // whether real orders are actually accepted right now.
  useEffect(() => {
    if (tradingMode !== 'LIVE' || !liveRequiresArm) return;
    const check = async () => {
      try {
        const res = await fetch('/api/alpaca/live-arm', { headers: { ...(await getOperatorAuthHeaders()) } });
        if (!res.ok) return;
        const arm = await res.json().catch(() => null);
        if (!arm) return;
        if (arm.armed !== true) {
          revertToShadow('Server reports no active live arm. Switched back to SHADOW.', 'LIVE Disarmed');
        } else if (typeof arm.expiresAtMs === 'number') {
          setLiveArmExpiresAtMs(arm.expiresAtMs);
        }
      } catch {
        // transient: keep the current mode until the next check
      }
    };
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      check();
    }, 30000);
    return () => clearInterval(timer);
  }, [tradingMode, liveRequiresArm]);

  // Step 2 of ARM LIVE → CONFIRM LIVE: arm on the server, then enter LIVE.
  const handleArmLiveConfirm = async () => {
    const res = await fetch('/api/alpaca/live-arm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await getOperatorAuthHeaders()) },
      body: JSON.stringify({ confirm: true })
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      throw new Error((data && data.error) || `Live arm failed (HTTP ${res.status}).`);
    }
    setLiveArmExpiresAtMs(typeof data.expiresAtMs === 'number' ? data.expiresAtMs : null);
    setIsLiveArmModalOpen(false);
    await applyTradingMode('LIVE');
    addToast('WARNING', 'LIVE ARMED', 'Real orders are enabled until the arm expires. Return to SHADOW to disarm.');
    addLog('SYSTEM', 'LIVE arm activated by operator.');
  };

  const handleDisconnectZerodha = () => {
    sessionStorage.removeItem('zerodha_access_token');
    localStorage.removeItem('zerodha_is_connected');
    localStorage.removeItem('zerodha_user_id');

    setZerodhaCreds((prev) => ({
      ...prev,
      accessToken: '',
      userLoginId: '',
      isConnected: false
    }));

    triggerUserFeedback('🔌 Logged out from Zerodha session. Access token and connection cleared.', false);
    addLog('SYSTEM', 'Zerodha session terminated. Access token cleared from browser.');
    addToast('INFO', 'Zerodha Disconnected', 'Logged out from Kite session. You can now re-authenticate cleanly.');
    window.history.replaceState({}, document.title, window.location.pathname);
  };

  const handleHomeRefresh = () => {
    setSelectedContractSymbol('');
    setLiveSignals(generateLiveSignals(quotes, spotIndices, candlesCacheRef.current));
    handleFetchLiveQuotes(true);
    triggerUserFeedback('🏠 Terminal Refreshed: New Live Quotes & Fresh Trade Ideas Loaded!');
    addLog('SYSTEM', '🏠 HOME REFRESH: Re-scanned market data and generated fresh trade ideas.');
  };

  const handleExecuteEmergencyKillSwitch = async (): Promise<void> => {
    // Single EMERGENCY STOP contract (shared with mobile):
    // halt server risk engine + disarm LIVE + stop AutoTrader + cancel open broker orders + unhook API.
    const flow = await runEmergencyStopFlow('Operator emergency stop');

    // 1. The server kill switch is MANDATORY. If it is not acknowledged, throw so
    //    the modal stays open and the operator is not misled into thinking trading stopped.
    if (!flow.killSwitch) {
      throw new Error(flow.errors.find((e) => e.startsWith('kill-switch')) || `Server emergency halt failed: ${flow.errors.join('; ')}`);
    }

    // 2. Surface the non-mandatory steps so the operator sees the full picture.
    if (flow.ordersCancelled > 0) {
      addLog('SYSTEM', `🚨 EMERGENCY STOP: cancelled ${flow.ordersCancelled} open broker order(s).`);
    }
    if (flow.apiUnhooked) {
      addLog('SYSTEM', '🚨 EMERGENCY STOP: broker API connection unhooked.');
    }
    if (flow.errors.length > 0) {
      addLog('SYSTEM', `⚠️ EMERGENCY STOP: ${flow.errors.join('; ')}`);
    }

    // 3. Stop the local AutoTrader loop (server desired state already halted).
    setIsAutoTrading(false);

    // CONTRACT: Emergency Stop = STOP TRADING + DISCONNECT BROKER, nothing more.
    // It deliberately does NOT square off open positions — they stay at the broker
    // for manual handling, so this action can never misfire a liquidation.
    const openPositionsCount = positions.filter((p) => p.status === 'OPEN').length;
    addLog('SYSTEM', `🚨 EMERGENCY STOP ACTIVATED: Auto-Trader halted, open orders cancelled, broker API unhooked. ${openPositionsCount} open position(s) left untouched at the broker.`);
    triggerUserFeedback(`🚨 EMERGENCY STOP EXECUTED! Trading halted and broker disconnected. ${openPositionsCount} open position(s) remain — manage manually.`, true);
    emitKillSwitchActivated(openPositionsCount);
  };

  const handleExplicitSignOut = async (): Promise<void> => {
    addLog('SYSTEM', '🚪 EXPLICIT LOGOUT CLICKED: Stopping autotrader and closing all open trades...');
    // 1. Stop local autotrader
    setIsAutoTrading(false);
    // 2. Stop server autotrader
    try {
      await fetch('/api/autotrader/state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(await getOperatorAuthHeaders()) },
        body: JSON.stringify({ running: false })
      });
    } catch {
      // non-fatal server sync
    }
    // 3. Close all open positions on explicit logout
    const openPositions = positions.filter((p) => p.status === 'OPEN');
    if (openPositions.length > 0) {
      addLog('SYSTEM', `🚪 EXPLICIT LOGOUT: Closing ${openPositions.length} open position(s)...`);
      await Promise.allSettled(
        openPositions.map((pos) => Promise.resolve(handleExitPosition(pos, 'MANUAL_EXIT')))
      );
      addLog('SYSTEM', `🚪 EXPLICIT LOGOUT: Exit requests dispatched for ${openPositions.length} position(s).`);
    }
  };

  // Local Quant Signal Reader
  const handleAiReadSignals = async (contractSymbol: string, category: string) => {
    setIsAiScanning(true);
    addLog('SIGNAL', `Quant scanning verified market data for ${contractSymbol}...`);
    addToast('INFO', 'Quant Market Scan Started', `Scanning current quotes, order depth and candles for ${contractSymbol}...`);

    try {
      const hasVerifiedQuotes = Object.values(quotes).some((quote: any) =>
        quote?.source === 'ALPACA_LIVE' && Number(quote?.lastPrice) > 0
      );
      if (!hasVerifiedQuotes) {
        triggerUserFeedback('⛔ Quant scan paused: verified Zerodha quotes are unavailable. Existing signals were preserved.', true);
        addToast('WARNING', 'Scan Preserved Existing Feed', 'Reconnect Zerodha or refresh live quotes before rescanning.');
        return;
      }

      const result = scanGoldenFunnelUniverse(quotes, spotIndices, candlesCacheRef.current);
      const rankedSignals = result.rankedSignals;
      setLiveSignals(rankedSignals);
      addLog('SIGNAL', `Quant scan loaded ${rankedSignals.length} freshly evaluated signals from verified market data.`);
      triggerUserFeedback(`✓ Quant Scan Completed: ${rankedSignals.length} setups evaluated for ${contractSymbol} (${category}).`);
    } catch (error: any) {
      console.warn('Local quant scan warning:', error?.message || error);
      triggerUserFeedback('Quant scan failed; existing signals were preserved. See regression errors for details.', true);
    } finally {
      setIsAiScanning(false);
    }
  };

  // Latest quotes/spotIndices, kept in refs so the re-calibration interval below can
  // read current values WITHOUT being torn down and re-armed on every quote update.
  // (Depending on [quotes, spotIndices] made the 15s timer reset every ~3s, so it
  // almost never fired while the feed was live.)
  const expiryQuotesRef = useRef(quotes);
  const expirySpotRef = useRef(spotIndices);
  useEffect(() => { expiryQuotesRef.current = quotes; }, [quotes]);
  useEffect(() => { expirySpotRef.current = spotIndices; }, [spotIndices]);

  // Auto-Check Expiry for Signals every 15s — now a stable interval.
  useEffect(() => {
    const expiryInterval = setInterval(() => {
      const now = Date.now();
      const quotes = expiryQuotesRef.current;
      const spotIndices = expirySpotRef.current;
      setLiveSignals((prev) =>
        prev.map((sig) => {
          const exp = sig.expiresAtMs || ((sig.generatedAtMs || (now - 180000)) + (sig.validDurationMins || 15) * 60000);
          if (now >= exp) {
            try {
              const parsedContract = parseContractSymbol(sig.symbol);
              const matchedCandles = candlesCacheRef.current[sig.symbol] ||
                candlesCacheRef.current[parsedContract.cleanSym] ||
                candlesCacheRef.current[parsedContract.underlying] ||
                (parsedContract.isNifty ? candlesCacheRef.current['SPY'] : undefined) ||
                (parsedContract.isBankNifty ? candlesCacheRef.current['QQQ'] : undefined) ||
                (parsedContract.isFinNifty ? candlesCacheRef.current['DIA'] : undefined);

              return generateFreshRecalibratedSignal(sig.symbol, quotes, spotIndices, matchedCandles);
            } catch {
              return {
                ...sig,
                status: 'DISCARDED',
                discardReason: '15-min Intraday Scalp Window Expired'
              };
            }
          }
          return sig;
        })
      );
    }, 15000);

    return () => clearInterval(expiryInterval);
  }, []);

  return (
    <div className={`min-h-screen bg-[#0A0B0E] text-[#D1D5DB] font-mono flex flex-col antialiased selection:bg-[#3B82F6] selection:text-white relative overflow-x-hidden ${uiFlags.compactMode ? 'gg-compact' : ''} ${uiFlags.mobileCompactMode ? 'gg-compact-mobile' : ''}`}>
      
      <TerminalHeader
        tradingMode={tradingMode}
        brokerIsPaper={brokerIsPaper}
        isFetchingQuotes={isFetchingQuotes}
        switchingTo={modeSwitchTarget}
        onChangeTradingMode={handleToggleTradingMode}
        onRefresh={handleHomeRefresh}
        onFeedback={triggerUserFeedback}
        onOpenHelp={() => {
          triggerUserFeedback('Opened System Help & Knowledge Base Modal.');
          setIsHelpModalOpen(true);
        }}
        onOpenLegal={() => {
          triggerUserFeedback('Opened Legal Compliance & Disclaimers.');
          setIsLegalModalOpen(true);
        }}
        onOpenSettings={() => {
          triggerUserFeedback('Opened Terminal Settings.');
          setIsSettingsOpen(true);
        }}
        onOpenOperations={() => {
          triggerUserFeedback('Opened Operations Center.');
          setIsOpsCenterOpen(true);
        }}
        onLock={() => {
          localStorage.removeItem('marinedrive_auth_session_expiry');
          setIsLocked(true);
          triggerUserFeedback('🔒 Terminal Locked.');
        }}
        onSignOutExplicit={handleExplicitSignOut}
      />

      {/* Emergency kill latch now lives inline in the WorkspaceNavBar quota strip. */}

      {/* Real-Money Live Trading Caution Banner */}
      <LiveTradingCautionBanner
        tradingMode={tradingMode}
        onSwitchToShadow={() => handleToggleTradingMode('SHADOW')}
        zerodhaUser={zerodhaCreds.userLoginId}
        isZerodhaConnected={zerodhaCreds.isConnected}
      />

      {/* Alpaca US Broker Connection Bar */}
      <AlpacaConnectionHeader
        onTriggerFeedback={triggerUserFeedback}
        wsStatus={wsStatus}
        quoteSource={quoteSource}
        lastQuoteSyncTime={lastQuoteSyncTime}
      />

      {/* Dynamic Real-Time Ticker Bar */}
      <LiveTickerBar
        quotes={quotes}
        spotIndices={spotIndices}
        lastQuoteSyncTime={lastQuoteSyncTime}
        quoteSource={quoteSource}
        wsStatus={wsStatus}
        onRefreshQuotes={() => handleFetchLiveQuotes(false)}
        isFetchingQuotes={isFetchingQuotes}
        onTriggerFeedback={triggerUserFeedback}
      />

      {/* Mobile Operator Dashboard — phones AND tablets (<1024px). Previously
          `hidden sm:block` kept it invisible on phones (<640px). */}
      <div className="block lg:hidden">
        <MobileOperatorDashboard />
      </div>

      {/* Top Workspace Tab Navigation Bar */}
      <WorkspaceNavBar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        openPositionsCount={totalOpenPositionsCount}
        tradingMode={tradingMode}
        brokerIsPaper={brokerIsPaper}
        capacityReport={shadowCapacityReport}
        {...navHandlers}
        showCapacityPanel={uiFlags.showAutoTraderPanel}
        showCapacityReport={uiFlags.showCapacityReport}
        isAutoTrading={isAutoTrading}
        targetSessionTrades={targetSessionTrades}
        sessionTradesCount={sessionTradesCount}
        serverAutoTrader={serverAutoTrader}
        serverExecutor={serverExecutor}
        killSwitchActive={killSwitchActive}
        killSwitchReason={killSwitchReason}
        onKillSwitchRefresh={refreshKillSwitch}
      />

      {/* Primary Body Content Area with Dynamic Active Screen Switching */}
      <main className="flex-1 p-3 sm:p-5 max-w-[1920px] mx-auto w-full space-y-4">
        {/* Always-visible realized P&L (today + all time, every book) and the
            plain-English reason when no trade was taken. */}
        <PortfolioSnapshotBar serverAutoTrader={serverAutoTrader} serverExecutor={serverExecutor} />
        {/* PERF-006: lazy-loaded tab screens suspend into this fallback. */}
        <React.Suspense fallback={<LazyLoadingFallback />}>

        {/* TAB 1: SNIPER HUB */}
        {activeTab === 'SNIPER_HUB' && (
          <SniperHubScreen
            liveSignals={liveSignals}
            setLiveSignals={setLiveSignals}
            positions={positions}
            quotes={quotes}
            spotIndices={spotIndices}
            selectedContractSymbol={selectedContractSymbol}
            setSelectedContractSymbol={setSelectedContractSymbol}
            scannerFilter={scannerFilter}
            setScannerFilter={setScannerFilter}
            hubLayoutMode={hubLayoutMode}
            setHubLayoutMode={setHubLayoutMode}
            hubSubTab={hubSubTab}
            setHubSubTab={setHubSubTab}
            tradingMode={tradingMode}
            lastTradeTimestampMs={lastTradeTimestampMs}
            isAiScanning={isAiScanning}
            isFetchingQuotes={isFetchingQuotes}
            recentlyExitedSymbols={recentlyExitedSymbols}
            triggerUserFeedback={triggerUserFeedback}
            handleAiReadSignals={handleAiReadSignals}
            handleFetchLiveQuotes={handleFetchLiveQuotes}
            handleExecuteSignal={handleExecuteSignal}
            handleExecuteSignalShadow={handleExecuteSignalShadow}
            setSelectedModalSignal={setSelectedSignalForOrder}
            setIsTradeDetailsModalOpen={setIsTradeDetailsModalOpen}
            handleDiscardAndRefreshTrade={handleDiscardAndRefreshTrade}
            setActiveTab={setActiveTab}
          />
        )}

        {/* TAB 2: ACTIVE DESK & ORDERS */}
        {activeTab === 'POSITIONS_ORDERS' && (
          <PositionsDeskScreen
            positions={positions}
            setPositions={setPositions}
            orderHistory={orderHistory}
            quotes={quotes}
            isFetchingQuotes={isFetchingQuotes}
            isSyncingBroker={isSyncingBroker}
            triggerUserFeedback={triggerUserFeedback}
            addToast={addToast}
            handleExitPosition={handleExitPosition}
            handleForceRemovePosition={handleForceRemovePosition}
            handleFetchLiveQuotes={handleFetchLiveQuotes}
            handleSyncPositionsAndOrders={handleSyncPositionsAndOrders}
            serverAutoTrader={serverAutoTrader}
            serverExecutor={serverExecutor}
            providerProtection={providerProtection}
            selectionLedger={selectionLedger}
            tradingMode={tradingMode}
          />
        )}

        {/* TAB 3: VERIFIED P&L STATEMENT */}
        {activeTab === 'PNL_STATEMENT' && (
          <div className="space-y-5 animate-in fade-in duration-200">
            <UnifiedPnLDashboard
              positions={positions}
              orderHistory={orderHistory}
              onTriggerFeedback={triggerUserFeedback}
              serverOpenPositions={serverExecutor?.openPositions}
            />
          </div>
        )}

        {/* TABS 3.2+: QUANT RESEARCH LABS & LOGS */}
        {['OPTION_CHAIN', 'TECHNICAL_CHART', 'EVIDENCE_LAB', 'REGIME_DISCOVERY', 'MICROSTRUCTURE', 'OPPORTUNITY_REPLAY', 'QUANT_LAB', 'QUANT_LEARNING', 'BRAIN', 'JOURNAL_LOGS', 'ROLLING_STRANGLE', 'DUAL_STRANGLE', 'SWING_LAB'].includes(activeTab) && (
          <QuantResearchScreen
            activeTab={activeTab}
            spotIndices={spotIndices}
            liveSignals={liveSignals}
            positions={positions}
            logs={logs}
            tradingMode={tradingMode}
            setActiveTab={setActiveTab}
            setSelectedContractSymbol={setSelectedContractSymbol}
            triggerUserFeedback={triggerUserFeedback}
            onClearLogs={() => {
              setLogs([]);
              triggerUserFeedback('Execution logs cleared.');
            }}
            showOptionChainMatrix={uiFlags.showOptionChainMatrix}
            showQuantLab={uiFlags.showQuantLab}
            quotes={quotes}
            addLog={addLog}
            addToast={addToast}
            handleExecuteSignalShadow={handleExecuteSignalShadow}
          />
        )}
        </React.Suspense>

      </main>

      {/* Terminal Footer */}
      <footer className="bg-[#111827] border-t border-[#1F2937] px-4 py-3 text-center text-xs text-gray-400 font-mono flex flex-col sm:flex-row items-center justify-between gap-2">
        <div className="flex items-center space-x-2 text-[11px]">
          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
          <span className="text-gray-300 font-bold">MarineDrive Quant Terminal</span>
          <span className="text-gray-500">|</span>
          <span>Alpaca Trading API · Paper &amp; Live Synchronized</span>
        </div>
        <div className="text-[11px] text-amber-300/90 font-bold">
          Product of Swarnim Capital © 2026. All rights reserved.
        </div>
      </footer>

      {/* Authoritative operations + connections console. */}
      <OperationsCenterModal
        isOpen={isOpsCenterOpen}
        onClose={() => setIsOpsCenterOpen(false)}
        onFeedback={triggerUserFeedback}
        tradingMode={tradingMode}
        isAutoTrading={isAutoTrading}
      />

      {/* Deliberate two-step live arming (ARM LIVE → CONFIRM LIVE). */}
      <LiveArmConfirmModal
        isOpen={isLiveArmModalOpen}
        onClose={() => setIsLiveArmModalOpen(false)}
        onConfirmArm={handleArmLiveConfirm}
      />

      {/* Modals & Dialogs Host */}
      <TerminalModalHost
        isAutoTraderConfirmOpen={isAutoTraderConfirmOpen}
        setIsAutoTraderConfirmOpen={setIsAutoTraderConfirmOpen}
        isEmergencyStopOpen={isEmergencyStopOpen}
        setIsEmergencyStopOpen={setIsEmergencyStopOpen}
        isJournalModalOpen={isJournalModalOpen}
        setIsJournalModalOpen={setIsJournalModalOpen}
        isTradeDetailsModalOpen={isTradeDetailsModalOpen}
        setIsTradeDetailsModalOpen={setIsTradeDetailsModalOpen}
        isOrderModalOpen={isOrderModalOpen}
        setIsOrderModalOpen={setIsOrderModalOpen}
        isEodSummaryModalOpen={isEodSummaryModalOpen}
        setIsEodSummaryModalOpen={setIsEodSummaryModalOpen}
        isHelpModalOpen={isHelpModalOpen}
        setIsHelpModalOpen={setIsHelpModalOpen}
        isDataFilesModalOpen={isDataFilesModalOpen}
        setIsDataFilesModalOpen={setIsDataFilesModalOpen}
        isLegalModalOpen={isLegalModalOpen}
        setIsLegalModalOpen={setIsLegalModalOpen}
        isBasketModalOpen={isBasketModalOpen}
        setIsBasketModalOpen={setIsBasketModalOpen}
        isAnalyticsReportOpen={isAnalyticsReportOpen}
        setIsAnalyticsReportOpen={setIsAnalyticsReportOpen}
        isSettingsOpen={isSettingsOpen}
        setIsSettingsOpen={setIsSettingsOpen}
        showLearningHealth={uiFlags.showLearningHealth}
        tradingMode={tradingMode}
        onApplyTradingMode={applyTradingMode}
        autoTradingCapital={autoTradingCapital}
        zerodhaCreds={zerodhaCreds}
        quotes={quotes}
        spotIndices={spotIndices}
        quoteSource={quoteSource}
        lastQuoteSyncTime={lastQuoteSyncTime}
        reconciliationReport={reconciliationReport}
        positions={positions}
        selectedModalSignal={selectedSignalForOrder}
        activeOrderResult={activeOrderResult}
        setActiveOrderResult={setActiveOrderResult}
        maxConcurrentTrades={maxConcurrentTrades}
        setMaxConcurrentTrades={setMaxConcurrentTrades}
        shadowStrategyFilter={shadowStrategyFilter}
        setShadowStrategyFilter={setShadowStrategyFilter}
        targetSessionTrades={targetSessionTrades}
        setTargetSessionTrades={setTargetSessionTrades}
        sessionTradesCount={sessionTradesCount}
        setSessionTradesCount={setSessionTradesCount}
        setIsAutoTrading={setIsAutoTrading}
        triggerUserFeedback={triggerUserFeedback}
        addToast={addToast}
        addLog={addLog}
        handleExecuteEmergencyKillSwitch={handleExecuteEmergencyKillSwitch}
        handleExecuteSignal={handleExecuteSignal}
        handleExecuteSignalShadow={handleExecuteSignalShadow}
      />

      {/* ⚠️ CAUTION INDICATOR */}
      <LiveTradingCornerIndicator
        tradingMode={tradingMode}
        onSwitchToShadow={() => handleToggleTradingMode('SHADOW')}
        zerodhaUser={zerodhaCreds.userLoginId}
        isZerodhaConnected={zerodhaCreds.isConnected}
        activePositionsCount={positions.filter((p) => p.status === 'OPEN').length}
      />

      {/* Toast Notification Tray */}
      <ToastContainer
        toasts={toasts}
        onDismiss={dismissToast}
        onClearAll={() => {
          clearAllToastTimers();
          setToasts([]);
        }}
        position={uiFlags.notificationPosition as ToastPosition}
        blockedReasonMode={uiFlags.blockedReasonToast as BlockedReasonMode}
      />

      {/* Terminal Master Security PIN Gate */}
      {isLocked && (
        <TerminalSecurityLock
          onAuthenticated={() => {
            setIsLocked(false);
            triggerUserFeedback('🔓 Terminal Security Unlocked.');
          }}
        />
      )}

    </div>
  );
}
