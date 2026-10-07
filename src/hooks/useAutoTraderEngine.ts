import React, { useRef, useEffect } from 'react';
import { useStableInterval } from './useStableInterval.js';
import { availableAutoSlots } from '../utils/autoTraderCapacity.js';
import { reportWorker } from '../utils/automationHealth.js';
import { reconciliationAllowsLive } from '../utils/reconciliationHealth.js';
import { useAutoTraderOwnership } from './useAutoTraderOwnership.js';
import { LiveTradeSignal, ActivePosition, CandleData, LogType } from '../types.js';
import { scanGoldenFunnelUniverse } from '../utils/quantEngine.js';
import { lookupLiveQuote } from '../utils/quoteLookup.js';
import { isOptionSymbol } from '../utils/occOptionParser.js';
import { normalizeQuantityToLot } from '../utils/shadowEvidence.js';
import { evaluateExecutionQuoteEligibility } from '../utils/executionEligibility.js';
import { registerCandidateSelectionSetForReplay, registerRejectedSignalForReplay } from '../utils/opportunityReplay.js';
import { recordCandidateDecision } from '../utils/candidateEvidence.js';
import { normalizeEmpiricalMarketRegime } from '../utils/quantMemory.js';
import { etMinutesOfDay } from '../utils/etClock.js';
import { emitEvidenceSafely } from '../utils/executionBoundary.js';
import { ReconciliationReport } from '../utils/brokerReconciliation.js';
import { evaluateAutoTraderCandidatePolicy, isAutoTraderSignalLifecycleEligible } from '../utils/autoTraderCandidatePolicy.js';
import { rankAutoTraderCandidates } from '../utils/autoTraderShadowRotation.js';
import { getExecutedTodayByStrategy, recordStrategyExecution, underQuotaStrategyVersions } from '../utils/strategyCoverage.js';
import { evaluateCasClosingFlowPortfolio } from '../utils/casStrategy.js';
import { validateTradeCountObjective } from '../config/tradingPhilosophy.js';
import {
  buildAutoTraderDiagnostics,
  publishAutoTraderDiagnostics,
  type AutoTraderDiagnosticsSummary
} from '../utils/autoTraderDiagnostics.js';
import { dispatchPendingSquareOffs } from '../utils/pendingSquareOffDispatch.js';
import { resolveStrategyVersion } from '../utils/strategyAttribution.js';
import { publishStrategyAttributionSummary } from '../utils/strategyAttributionDiagnostics.js';
import { requestScreenWakeLock, releaseScreenWakeLock, setupWakeLockReacquisition } from '../utils/wakeLock.js';

export interface UseAutoTraderEngineProps {
  isAutoTrading: boolean;
  tradingMode: 'SHADOW' | 'LIVE';
  isAlpacaConnected: boolean;
  quoteSource: string;
  reconciliationReport: ReconciliationReport | null;
  quotes: Record<string, any>;
  spotIndices: Record<string, number>;
  candlesCache: Record<string, any>;
  positions: ActivePosition[];
  liveSignals: LiveTradeSignal[];
  setLiveSignals: React.Dispatch<React.SetStateAction<LiveTradeSignal[]>>;
  recentlyExitedSymbols: Record<string, { exitPrice: number; reason: string; exitedAt: string; exitedAtMs?: number }>;
  maxConcurrentTrades: number;
  shadowStrategyFilter: string;
  targetSessionTrades?: number | null;
  sessionTradesCount?: number;
  setSessionTradesCount?: React.Dispatch<React.SetStateAction<number>>;
  setIsAutoTrading?: React.Dispatch<React.SetStateAction<boolean>>;
  addLog: (type: LogType, message: string, symbol?: string) => void;
  addToast: (type: 'SUCCESS' | 'ERROR' | 'INFO' | 'WARNING', title: string, message: string) => void;
  handleExecuteSignalShadow: (signal: LiveTradeSignal, origin: 'MANUAL' | 'AUTO') => Promise<boolean>;
  handleExecuteSignal: (signal: LiveTradeSignal, origin: 'MANUAL' | 'AUTO') => Promise<boolean>;
  /** Canonical reduce-only exit path, used to dispatch pending square-offs. */
  handleExitPosition: (pos: ActivePosition, reason?: string) => Promise<void>;
  /**
   * When true, the server-side executor owns entry dispatch. The browser still
   * scans and records observations for the UI, but MUST NOT dispatch entries —
   * this is the single-executor guarantee that prevents double execution during
   * handoff or restart.
   */
  serverExecutorActive?: boolean;
  /**
   * M2: the server executor's currently-open Shadow symbols. When present, the
   * browser must skip dispatching an AUTO entry for any symbol the server already
   * holds, so the startup/handoff window cannot double-book the same symbol into
   * two independent books.
   */
  serverOpenSymbols?: ReadonlySet<string>;
  /**
   * Server-authoritative emergency kill latch. When true, ALL new automatic
   * entries are blocked (browser SHADOW included) until an explicit authorized
   * reset. Scanning/observation and position exits are unaffected.
   */
  killLatched?: boolean;
  /**
   * Server continuity: called once per executing cycle so the server can hold the
   * authoritative running state and detect a stall. Must never throw or block the
   * cycle.
   */
  onCycle?: (info: {
    cycleAtMs: number;
    openPositions: number;
    reconciliationClean: boolean | null;
    feedAgeMs: number | null;
  }) => void;
}

export function useAutoTraderEngine({
  isAutoTrading,
  tradingMode,
  isAlpacaConnected,
  quoteSource,
  reconciliationReport,
  quotes,
  spotIndices,
  candlesCache,
  positions,
  liveSignals,
  setLiveSignals,
  recentlyExitedSymbols,
  maxConcurrentTrades,
  shadowStrategyFilter,
  targetSessionTrades = null,
  sessionTradesCount = 0,
  setSessionTradesCount,
  setIsAutoTrading,
  addLog,
  addToast,
  handleExecuteSignalShadow,
  handleExecuteSignal,
  handleExitPosition,
  serverExecutorActive = false,
  serverOpenSymbols,
  killLatched = false,
  onCycle
}: UseAutoTraderEngineProps) {
  const lastAutoScannerRunRef = useRef<number>(0);
  const inFlightSymbolsRef = useRef<Set<string>>(new Set());
  const ownership = useAutoTraderOwnership(isAutoTrading, message => addToast('WARNING', 'Auto-trader connection', message));

  const prevReconciliationCleanRef = useRef<boolean | null>(null);

  // Keep the screen awake while AutoTrader is armed (mobile/desktop), and release on
  // stop. Non-blocking and fail-graceful (never affects the trading loop).
  useEffect(() => {
    if (!isAutoTrading) return;
    void requestScreenWakeLock();
    const teardown = setupWakeLockReacquisition(() => isAutoTrading);
    return () => {
      teardown();
      void releaseScreenWakeLock();
    };
  }, [isAutoTrading]);

  // Dispatch pending square-offs when reconciliation becomes clean (reconnect)
  useEffect(() => {
    if (tradingMode === 'LIVE' && reconciliationReport) {
      const currentlyClean = reconciliationReport.isReconciliationClean;
      const wasDirty = prevReconciliationCleanRef.current === false;
      if (currentlyClean && wasDirty) {
        // Reconciliation just became clean — dispatch pending square-offs through
        // the reduce-only EXIT path (never the entry path).
        dispatchPendingSquareOffs(
          handleExitPosition,
          positions.filter((p) => p.status === 'OPEN'),
          addLog,
          addToast
        )
          .then(result => {
            if (result.dispatched > 0 || result.failed > 0) {
              addLog('SYSTEM', `🔄 PENDING SQUARE-OFF RECONNECT: Dispatched ${result.dispatched}, Failed ${result.failed}`);
            }
          })
          .catch(err => {
            addLog('SYSTEM', `🔄 PENDING SQUARE-OFF ERROR: ${err?.message || err}`);
          });
      }
      prevReconciliationCleanRef.current = currentlyClean;
    }
  }, [tradingMode, reconciliationReport, addLog, addToast, handleExitPosition, positions]);

  useStableInterval(() => {
      reportWorker('entry', !navigator.onLine ? 'PAUSED — offline' : !ownership.current ? 'PAUSED — another tab owns automation' : 'Scanning');
      if (!ownership.current || !navigator.onLine) return;

      // Server continuity heartbeat: only the owning, online executor reports, so
      // the server's stall watchdog reflects reality rather than a stale tab.
      if (onCycle) {
        try {
          const newestTickMs = Object.values(quotes || {}).reduce((max: number, q: any) => {
            if (q?.source !== 'ALPACA_LIVE' || !(Number(q?.lastPrice) > 0)) return max;
            return Math.max(max, Number(q?.timestampMs) || 0);
          }, 0);
          onCycle({
            cycleAtMs: Date.now(),
            openPositions: positions.filter((p) => p.status === 'OPEN').length,
            reconciliationClean: reconciliationReport
              ? reconciliationReport.isReconciliationClean && reconciliationReport.tradingAllowed
              : null,
            feedAgeMs: newestTickMs > 0 ? Date.now() - newestTickMs : null
          });
        } catch {
          // never let continuity reporting affect the trading cycle
        }
      }

      // Quota Guard: Auto-pause when target trade count has been fulfilled.
      // Constitution (GG-047) forbids Live from optimizing for a target trade count;
      // only apply a count-based quota when the objective is permitted for this mode.
      const tradeCountObjective = validateTradeCountObjective(tradingMode, targetSessionTrades);
      if (tradeCountObjective.allowed && targetSessionTrades !== null && targetSessionTrades > 0 && sessionTradesCount >= targetSessionTrades) {
        reportWorker('entry', `COMPLETED — session quota of ${targetSessionTrades} trades reached`);
        if (setIsAutoTrading) {
          setIsAutoTrading(false);
        }
        addLog('SYSTEM', `🏁 TARGET TRADE QUOTA REACHED: Auto-Trader completed all ${targetSessionTrades} scheduled trades for this session (${sessionTradesCount}/${targetSessionTrades}). Execution paused.`);
        addToast('INFO', 'Target Trade Quota Reached', `Auto-Trader completed ${targetSessionTrades} trades and paused cleanly.`);
        return;
      }
      // In LIVE real-money mode, require Alpaca connection
      if (tradingMode === 'LIVE' && (!isAlpacaConnected || quoteSource !== 'ALPACA_LIVE')) {
        addLog('SYSTEM', '⛔ AUTO-TRADER PAUSED: Real-Money Live Trading requires active Alpaca connection with Live Feed.');
        return;
      }

      // Reconciliation Gate: Block new automated entries if broker discrepancies exist ONLY in LIVE mode
      if (tradingMode === 'LIVE' && !reconciliationAllowsLive(reconciliationReport)) {
        reportWorker('entry', 'PAUSED — reconciliation missing, stale or mismatched');
        return;
      }

      // Periodic Auto-Scanner Run: Automatically re-scan Golden Funnel universe every 15s to catch emerging breakouts
      const now = Date.now();
      if (now - lastAutoScannerRunRef.current >= 15000) {
        lastAutoScannerRunRef.current = now;
        try {
          const scanRes = scanGoldenFunnelUniverse(quotes, spotIndices, candlesCache, tradingMode === 'SHADOW' ? underQuotaStrategyVersions(getExecutedTodayByStrategy()) : undefined);
          // Read-only attribution diagnostic (data-gap vs strict-rules).
          publishStrategyAttributionSummary(scanRes.strategyAttribution);
          const mergedSignals: LiveTradeSignal[] = scanRes.rankedSignals && scanRes.rankedSignals.length > 0
            ? [...scanRes.rankedSignals]
            : [];
          // CAS_CLOSE_FLOW_V1 — Shadow-only closing-flow research candidates. Research
          // only: merge candidates into the same feed so they flow through the identical
          // executionEligibility / candidatePolicy / rotation path. Never affects LIVE.
          if (tradingMode === 'SHADOW' && mergedSignals.length > 0) {
            try {
              const casResult = evaluateCasClosingFlowPortfolio(
                mergedSignals.map((sig) => ({
                  symbol: sig.symbol,
                  tradingsymbol: sig.zerodhaPayload?.tradingsymbol || sig.symbol,
                  underlyingSymbol: sig.underlyingSymbol || sig.symbol,
                  isOption: isOptionSymbol(sig.zerodhaPayload?.tradingsymbol || sig.symbol),
                  optionStyle: sig.optionStyle,
                  quantity: Number(sig.zerodhaPayload?.quantity) || 1,
                  instrumentToken: sig.instrumentToken,
                  pcr: undefined
                })),
                (symbol) => {
                  const q = lookupLiveQuote(symbol, symbol, quotes) as any;
                  const depth = (q && q.depth && (q.depth.buy?.length || q.depth.sell?.length)) ? q.depth : undefined;
                  return {
                    candles: candlesCache[symbol] as CandleData[] | undefined,
                    levels: (q as any)?.keyMarketLevels,
                    lastPrice: Number((q as any)?.lastPrice) || 0,
                    bid: (q as any)?.depth?.buy?.[0]?.price,
                    ask: (q as any)?.depth?.sell?.[0]?.price,
                    depth,
                    nowMs: now
                  };
                },
                now
              );
              if (casResult.signals.length > 0) {
                mergedSignals.push(...casResult.signals);
              }
            } catch (err: any) {
              console.warn('CAS closing-flow evaluation warning:', err?.message || err);
            }
          }
          if (mergedSignals.length > 0) {
            setLiveSignals(mergedSignals);
          }
        } catch (err: any) {
          console.warn('Auto-trader scanner run warning:', err?.message || err);
        }
      }

      // Selective Auto-Trade Scanning: Configurable max concurrent positions (up to 20 in Shadow mode, strictly 3 in Live mode)
      const currentOpen = positions.filter((p) => p.status === 'OPEN');
      const slotsAvailable = availableAutoSlots(positions, tradingMode, maxConcurrentTrades);
      const maxPositionsAllowed = currentOpen.length + slotsAvailable;

      // GGMD-005: capacity gates execution, NOT observation. Always evaluate and
      // record candidates so a full Shadow book keeps producing candidate evidence;
      // only dispatch execution when a slot is actually available below.
      {
        const exclusions: Record<string, number> = {};
        const blockedReasons: Array<{ reason: string }> = [];
        const highlyConfidentCandidates = liveSignals.filter((sig, idx) => {
          const isAlreadyOpen = currentOpen.some((p) => p.symbol.toUpperCase() === sig.symbol.toUpperCase());
          const isEntryInFlight = inFlightSymbolsRef.current.has(sig.symbol.toUpperCase());
          
          // 5-minute symbol cooldown allows active continuous rotation (increased from prior short guard to prevent rapid counter-trend re-entry)
          const exitInfo = recentlyExitedSymbols[sig.symbol];
          const isRecentlyExited = exitInfo ? (Date.now() - (exitInfo.exitedAtMs || 0)) < 15 * 60 * 1000 : false;

          const netExpectedValueUSD = sig.netExpectedValueUSD ?? sig.likelihoodCalculation?.expectedValueUSD ?? 0;
          const candidateQuote = lookupLiveQuote(sig.symbol, sig.zerodhaPayload?.tradingsymbol, quotes);
          const candidateLotSize = Number((candidateQuote as any)?.lotSize);
          const requestedQuantity = Number(sig.zerodhaPayload?.quantity);
          const candidateQuantity = Number.isInteger(candidateLotSize) && candidateLotSize > 0
            ? (normalizeQuantityToLot(requestedQuantity, candidateLotSize) || candidateLotSize)
            : requestedQuantity;
          const candidateIsOption = sig.optionStyle === 'CALL' || sig.optionStyle === 'PUT' || isOptionSymbol(sig.zerodhaPayload?.tradingsymbol || sig.symbol);
          const executionEligibility = evaluateExecutionQuoteEligibility({
            quote: candidateQuote as any,
            direction: sig.direction,
            quantity: candidateQuantity,
            requireOpenInterest: candidateIsOption,
            tradingMode
          });
          const isTradableSource = executionEligibility.approved;

          const isLiveMode = tradingMode === 'LIVE';

          // Enforce strategy filter when in single-strategy shadow mode
          const isStrategyMatched = tradingMode === 'SHADOW' && shadowStrategyFilter !== 'ALL'
            ? ((resolveStrategyVersion(sig.strategyVersion)) === shadowStrategyFilter)
            : true;

          const candidatePolicy = evaluateAutoTraderCandidatePolicy({
            mode: tradingMode,
            executionQuoteApproved: executionEligibility.approved,
            signalExecutionApproved: sig.executionVerdict === 'EXECUTE_ORDER',
            strategyMatched: isStrategyMatched,
            strategyQualified: sig.isStrategyQualified,
            isMustTakeTrade: sig.isMustTakeTrade,
            isBadTradeWarning: sig.isBadTradeWarning,
            economicallyUnattractive: sig.economicallyUnattractive,
            isCounterTrend: sig.isCounterTrend,
            netExpectedValueUSD,
            delta: sig.greeks?.delta,
            goldenGateScore: sig.goldenGateScore,
            winProbabilityPct: sig.winProbabilityPct
          });

          // MD-EXEC-02: Single-leg vs multi-leg namespace isolation
          // Single-leg AutoTrader must ignore auto-stop on a hedged leg (multi-leg positions)
          const conflictsWithMultiLeg = currentOpen.some((p) => {
            if (p.status !== 'OPEN') return false;
            const hasMultiLegGroup = p.comboGroupId || p.parentGroupId || p.executionStrategyTag === 'DUAL_STRANGLE_COMBO';
            if (!hasMultiLegGroup) return false;
            // If the candidate is the same underlying as a multi-leg group, check if it would conflict
            const candidateUnderlying = sig.underlyingSymbol || sig.symbol.split(' ')[0];
            const positionUnderlying = p.underlyingSymbol || p.symbol.split(' ')[0];
            return candidateUnderlying === positionUnderlying && p.isDualLeg;
          });
          const isStrategyQualified = candidatePolicy.qualified;

          // Register blocked / filtered signals for Opportunity Replay deterministically.
          // Counterfactual/replay is a non-trading side effect: it may observe and record,
          // but a failure here must never block candidate filtering or entry execution.
          if (!isStrategyQualified && sig.entryPrice > 0) {
            const filterReason = `${candidatePolicy.reason || 'Candidate policy rejected the trade'} (${executionEligibility.reason})`;
            emitEvidenceSafely('COUNTERFACTUAL', () => { registerRejectedSignalForReplay(sig, filterReason); return true; });
          }

          const nowMs = Date.now();
          const expMs = sig.expiresAtMs || ((sig.generatedAtMs || (nowMs - 180000)) + (sig.validDurationMins || 15) * 60000);
          const isNotExpired = isAutoTraderSignalLifecycleEligible(tradingMode, sig.status, expMs, nowMs);

          const reason = !isTradableSource ? executionEligibility.reason : !isStrategyQualified ? candidatePolicy.reason || 'Policy' :
            conflictsWithMultiLeg ? 'Multi-leg hedged leg conflict (single-leg auto-trader ignores hedged legs)' :
            isAlreadyOpen ? 'Already open' : isEntryInFlight ? 'Entry pending' : isRecentlyExited ? 'Cooldown' : !isNotExpired ? 'Expired' : '';
          if (reason) {
            exclusions[reason] = (exclusions[reason] || 0) + 1;
            blockedReasons.push({ reason });
          }

          // GGMD-004: append-only candidate-decision evidence (non-trading observer).
          const verdict = !reason ? 'SELECTED' : !isTradableSource ? 'EXECUTION_REJECTED' : !isStrategyQualified ? 'REJECTED' : 'SKIPPED';
          const etMinutes = etMinutesOfDay(nowMs);
          const sessionBucket = etMinutes < 570 ? 'PRE_MARKET' : etMinutes < 960 ? 'REGULAR' : etMinutes < 1200 ? 'POST_MARKET' : 'CLOSED';
          emitEvidenceSafely('COUNTERFACTUAL', () => {
            recordCandidateDecision({
              decisionId: `DEC_${nowMs}_${sig.symbol}_${idx}`,
              symbol: sig.symbol,
              side: sig.direction,
              strategyVersion: resolveStrategyVersion(sig.strategyVersion),
              predictionVersion: (sig as any).entryTimeContext?.predictionVersion,
              rankingIndex: idx + 1,
              marketRegime: normalizeEmpiricalMarketRegime(sig.marketRegime),
              sessionBucket,
              bucket: 'UNKNOWN',
              verdict,
              rejectionReason: reason || undefined,
              timestampMs: nowMs,
              quoteSource: (sig as any).source
            });
            return true;
          });
          return !reason;
        });
        const diagnostics = buildAutoTraderDiagnostics({
          mode: tradingMode,
          blocked: blockedReasons,
          eligibleCount: highlyConfidentCandidates.length,
          executedCount: 0
        });
        publishAutoTraderDiagnostics(diagnostics);
        const diagLine = diagnostics.blockedBy['expired_discarded']
          ? `; expired: ${diagnostics.blockedBy['expired_discarded']}`
          : '';
        reportWorker('entry', `${diagnostics.eligible} eligible / ${diagnostics.observed} observed; ${slotsAvailable} slots.${diagLine} ${Object.entries(exclusions).slice(0, 4).map(([k,v]) => `${k}: ${v}`).join('; ')}`);
        if (diagnostics.observed > 0) {
          addLog('SYSTEM', `🤖 AUTO-TRADER DIAGNOSTICS: observed=${diagnostics.observed} eligible=${diagnostics.eligible} blocked=${diagnostics.blocked} | ${Object.entries(diagnostics.blockedBy).map(([k,v]) => `${k}:${v}`).join(' ')}`, '');
        }

        if (tradingMode === 'LIVE') {
          // S3: the SERVER is the sole autonomous LIVE submitter. The browser only
          // observes AUTO LIVE candidates here; MANUAL LIVE remains available via
          // the signal cards / manual order path.
          reportWorker('entry', `SERVER owns autonomous LIVE entry dispatch (${highlyConfidentCandidates.length} eligible observed).`);
        } else if (serverExecutorActive) {
          // Single-executor guarantee: the server owns AUTO entry dispatch. Keep
          // observing/diagnosing here, but never dispatch a duplicate entry.
          reportWorker('entry', `SERVER_EXECUTOR owns entry dispatch (${highlyConfidentCandidates.length} eligible observed)`);
        } else if (highlyConfidentCandidates.length > 0) {
          if (slotsAvailable <= 0) {
            reportWorker('entry', `CAPACITY_BLOCKED: ${highlyConfidentCandidates.length} eligible observed; ${slotsAvailable} slots.`);
            addLog('SYSTEM', `🤖 AUTO-TRADER: capacity full — ${highlyConfidentCandidates.length} eligible candidate(s) observed, execution blocked (CAPACITY_BLOCKED).`, '');
            emitEvidenceSafely('COUNTERFACTUAL', () => { registerCandidateSelectionSetForReplay([], highlyConfidentCandidates, 'CAPACITY_BLOCKED: Shadow capacity reached'); return true; });
            emitEvidenceSafely('COUNTERFACTUAL', () => {
              highlyConfidentCandidates.forEach((sig) => {
                recordCandidateDecision({
                  decisionId: `DEC_${Date.now()}_${sig.symbol}_CAP`,
                  symbol: sig.symbol,
                  side: sig.direction,
                  strategyVersion: resolveStrategyVersion(sig.strategyVersion),
                  rankingIndex: 0,
                  marketRegime: normalizeEmpiricalMarketRegime(sig.marketRegime),
                  sessionBucket: 'REGULAR',
                  bucket: 'UNKNOWN',
                  verdict: 'CAPACITY_BLOCKED',
                  rejectionReason: 'Capacity full; execution blocked, observation preserved.',
                  timestampMs: Date.now()
                });
              });
              return true;
            });
            return;
          }
          // Bounded batch size respecting available concurrent slots and session trade quota
          const remainingQuota = tradeCountObjective.allowed && targetSessionTrades !== null && targetSessionTrades > 0
            ? Math.max(0, targetSessionTrades - sessionTradesCount)
            : 2;
          const maxBatchCount = Math.min(
            Math.max(0, slotsAvailable - inFlightSymbolsRef.current.size),
            remainingQuota,
            2
          );

          if (maxBatchCount <= 0) return;

          const batchToExecute = rankAutoTraderCandidates(
            highlyConfidentCandidates,
            tradingMode,
            maxBatchCount,
            tradingMode === 'SHADOW' ? { executedTodayByStrategy: getExecutedTodayByStrategy() } : undefined
          );
          if (tradingMode === 'SHADOW' && highlyConfidentCandidates.length > batchToExecute.length) {
            // Non-trading selection-set replay: observe only; a throw here must never
            // block the executions that were just ranked and approved.
            emitEvidenceSafely('COUNTERFACTUAL', () => { registerCandidateSelectionSetForReplay(batchToExecute, highlyConfidentCandidates); return true; });
          }

          publishAutoTraderDiagnostics(buildAutoTraderDiagnostics({
            mode: tradingMode,
            blocked: blockedReasons,
            eligibleCount: highlyConfidentCandidates.length,
            executedCount: batchToExecute.length
          }));

          if (killLatched) {
            // EMERGENCY KILL LATCH: block ALL new automatic entries (browser
            // SHADOW included) until an explicit authorized reset. Scanning and
            // observation continue; position exits are handled by the position
            // manager loop and are never blocked by this latch.
            reportWorker('entry', 'BLOCKED — emergency kill switch latched');
            return;
          }

          batchToExecute.forEach((topSig) => {
            const symbolKey = topSig.symbol.toUpperCase();
            if (inFlightSymbolsRef.current.has(symbolKey)) return;
            if (serverOpenSymbols?.has(symbolKey)) {
              // M2: the server executor already holds this symbol; never double-book it.
              reportWorker('entry', `SKIP ${symbolKey}: already open in the server executor book.`);
              return;
            }
            inFlightSymbolsRef.current.add(symbolKey);
            // GGMD-004: record the execution decision (append-only, links the attempt).
            emitEvidenceSafely('COUNTERFACTUAL', () => {
              recordCandidateDecision({
                decisionId: `DEC_${Date.now()}_${topSig.symbol}_EXEC`,
                symbol: topSig.symbol,
                side: topSig.direction,
                strategyVersion: resolveStrategyVersion(topSig.strategyVersion),
                predictionVersion: (topSig as any).entryTimeContext?.predictionVersion,
                rankingIndex: 0,
                marketRegime: normalizeEmpiricalMarketRegime(topSig.marketRegime),
                sessionBucket: 'REGULAR',
                bucket: 'UNKNOWN',
                verdict: 'EXECUTED',
                executionAttemptId: `EXEC_${Date.now()}_${topSig.symbol}`,
                timestampMs: Date.now(),
                quoteSource: (topSig as any).source
              });
              return true;
            });
            addLog('SIGNAL', `🤖 AUTO-TRADER (ROTATION ENTRY): Executing ${topSig.symbol} (Score: ${topSig.goldenGateScore}/100, Strategy: ${topSig.strategyVersion}, EV: $${topSig.netExpectedValueUSD || topSig.likelihoodCalculation?.expectedValueUSD || 0}) [Active: ${currentOpen.length + 1}/${maxPositionsAllowed}]`, topSig.symbol);
            addToast('INFO', 'Auto-Trader Rotation Entry', `Auto-Trader triggered qualified setup: ${topSig.symbol} (Score: ${topSig.goldenGateScore}/100, ${topSig.strategyVersion}).`);
            const execution = tradingMode === 'SHADOW'
              ? handleExecuteSignalShadow(topSig, 'AUTO')
              : handleExecuteSignal(topSig, 'AUTO');
            void Promise.resolve(execution)
              .then((accepted) => {
                // GGMD-15: count a session trade only on ACCEPTED entry (true),
                // never on an upfront reservation — a rejected execution must not
                // inflate the completed-trade count.
                if (accepted) {
                  if (setSessionTradesCount) setSessionTradesCount(prev => prev + 1);
                  recordStrategyExecution(topSig.strategyVersion);
                }
              })
              .catch((err: any) => {
                console.warn('[AutoTrader] Entry execution failed:', err?.message || err);
              })
              .finally(() => inFlightSymbolsRef.current.delete(symbolKey));
          });
        }
      }
  }, isAutoTrading ? 2500 : null, true);
}
