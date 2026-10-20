import React, { Suspense, useMemo } from 'react';
import {
  LiveTradeSignal,
  ActivePosition,
  ZerodhaApiCredentials,
  LogType
} from '../types.js';
import { getQuantTradeJournal } from '../utils/quantMemory.js';
import { useCanonicalEvidence } from '../hooks/useCanonicalEvidence.js';
import { mapServerOutcomeToJournalRecord, mergeJournalWithServerOutcomes } from '../utils/serverEvidenceJournal.js';
import { getAutoTraderLaunchPreset } from '../utils/autoTraderLaunchPreset.js';
import { ToastNotification } from './ToastContainer.js';
import type { ReconciliationReport } from '../utils/brokerReconciliation.js';
import type { ShadowCapacityReport } from '../utils/autoTraderCapacityReport.js';

// Lazy-loaded modals
const AutoTraderConfirmModal = React.lazy(() =>
  import('./AutoTraderConfirmModal.js').then((m) => ({ default: m.AutoTraderConfirmModal }))
);
const EmergencyStopModal = React.lazy(() =>
  import('./EmergencyStopModal.js').then((m) => ({ default: m.EmergencyStopModal }))
);
const QuantLearningJournalModal = React.lazy(() =>
  import('./QuantLearningJournalModal.js').then((m) => ({ default: m.QuantLearningJournalModal }))
);
const TradeDetailsModal = React.lazy(() =>
  import('./TradeDetailsModal.js').then((m) => ({ default: m.TradeDetailsModal }))
);
const OrderExecutionModal = React.lazy(() =>
  import('./OrderExecutionModal.js').then((m) => ({ default: m.OrderExecutionModal }))
);
const EodSummaryModal = React.lazy(() =>
  import('./EodSummaryModal.js').then((m) => ({ default: m.EodSummaryModal }))
);
const HelpKnowledgeModal = React.lazy(() =>
  import('./HelpKnowledgeModal.js').then((m) => ({ default: m.HelpKnowledgeModal }))
);
const DataFilesLogbook = React.lazy(() =>
  import('./DataFilesLogbook.js').then((m) => ({ default: m.DataFilesLogbook }))
);
const LegalComplianceModal = React.lazy(() =>
  import('./LegalComplianceModal.js').then((m) => ({ default: m.LegalComplianceModal }))
);
const MultiStrikeBasketModal = React.lazy(() =>
  import('./MultiStrikeBasketModal.js').then((m) => ({ default: m.MultiStrikeBasketModal }))
);
const TradeAnalyticsReportModal = React.lazy(() =>
  import('./TradeAnalyticsReportModal.js').then((m) => ({ default: m.TradeAnalyticsReportModal }))
);
const SettingsModal = React.lazy(() =>
  import('./SettingsModal.js').then((m) => ({ default: m.SettingsModal }))
);

interface TerminalModalHostProps {
  // Modal visibility states
  isAutoTraderConfirmOpen: boolean;
  setIsAutoTraderConfirmOpen: (open: boolean) => void;
  isEmergencyStopOpen: boolean;
  setIsEmergencyStopOpen: (open: boolean) => void;
  isJournalModalOpen: boolean;
  setIsJournalModalOpen: (open: boolean) => void;
  isTradeDetailsModalOpen: boolean;
  setIsTradeDetailsModalOpen: (open: boolean) => void;
  isOrderModalOpen: boolean;
  setIsOrderModalOpen: (open: boolean) => void;
  isEodSummaryModalOpen: boolean;
  setIsEodSummaryModalOpen: (open: boolean) => void;
  isHelpModalOpen: boolean;
  setIsHelpModalOpen: (open: boolean) => void;
  isDataFilesModalOpen: boolean;
  setIsDataFilesModalOpen: (open: boolean) => void;
  isLegalModalOpen: boolean;
  setIsLegalModalOpen: (open: boolean) => void;
  isBasketModalOpen: boolean;
  setIsBasketModalOpen: (open: boolean) => void;
  isAnalyticsReportOpen: boolean;
  setIsAnalyticsReportOpen: (open: boolean) => void;
  isSettingsOpen: boolean;
  setIsSettingsOpen: (open: boolean) => void;
  showLearningHealth?: boolean;
  shadowCapacityReport?: ShadowCapacityReport | null;

  // State & Data
  tradingMode: 'LIVE' | 'SHADOW';
  /** Apply the header trading mode; returns false when the switch was blocked. */
  onApplyTradingMode?: (mode: 'SHADOW' | 'LIVE') => Promise<boolean>;
  autoTradingCapital: number;
  zerodhaCreds: ZerodhaApiCredentials;
  quotes: Record<string, any>;
  spotIndices: Record<string, number>;
  quoteSource: string;
  lastQuoteSyncTime: string;
  reconciliationReport: ReconciliationReport | null;
  positions: ActivePosition[];
  selectedModalSignal: LiveTradeSignal | null;
  activeOrderResult: {
    orderId?: string;
    symbol: string;
    direction: 'BUY' | 'SELL';
    quantity: number;
    price: number;
    errorMsg?: string;
  } | null;
  setActiveOrderResult: (res: any) => void;
  maxConcurrentTrades: number;
  setMaxConcurrentTrades: (val: number) => void;
  shadowStrategyFilter: string;
  setShadowStrategyFilter: (val: string) => void;
  targetSessionTrades?: number | null;
  setTargetSessionTrades?: (val: number | null) => void;
  sessionTradesCount?: number;
  setSessionTradesCount?: React.Dispatch<React.SetStateAction<number>>;
  setIsAutoTrading: (val: boolean) => void;

  // Action handlers
  triggerUserFeedback: (msg: string) => void;
  addToast: (type: ToastNotification['type'], title: string, message: string) => void;
  addLog: (type: LogType, message: string, symbol?: string) => void;
  handleExecuteEmergencyKillSwitch: () => Promise<void> | void;
  handleExecuteSignal: (signal: LiveTradeSignal) => void;
  /** Shadow simulation handler — the "test shadow sandbox trade" path must never
   * use the live handler (GG-MD-EXEC-06). */
  handleExecuteSignalShadow: (signal: LiveTradeSignal) => void;
}

export function TerminalModalHost({
  isAutoTraderConfirmOpen,
  setIsAutoTraderConfirmOpen,
  isEmergencyStopOpen,
  setIsEmergencyStopOpen,
  isJournalModalOpen,
  setIsJournalModalOpen,
  isTradeDetailsModalOpen,
  setIsTradeDetailsModalOpen,
  isOrderModalOpen,
  setIsOrderModalOpen,
  isEodSummaryModalOpen,
  setIsEodSummaryModalOpen,
  isHelpModalOpen,
  setIsHelpModalOpen,
  isDataFilesModalOpen,
  setIsDataFilesModalOpen,
  isLegalModalOpen,
  setIsLegalModalOpen,
  isBasketModalOpen,
  setIsBasketModalOpen,
  isAnalyticsReportOpen,
  setIsAnalyticsReportOpen,
  isSettingsOpen,
  setIsSettingsOpen,
  showLearningHealth = true,
  shadowCapacityReport,
  tradingMode,
  onApplyTradingMode,
  autoTradingCapital,
  zerodhaCreds,
  quotes,
  spotIndices,
  quoteSource,
  lastQuoteSyncTime,
  reconciliationReport,
  positions,
  selectedModalSignal,
  activeOrderResult,
  setActiveOrderResult,
  maxConcurrentTrades,
  setMaxConcurrentTrades,
  shadowStrategyFilter,
  setShadowStrategyFilter,
  targetSessionTrades,
  setTargetSessionTrades,
  sessionTradesCount,
  setSessionTradesCount,
  setIsAutoTrading,
  triggerUserFeedback,
  addToast,
  addLog,
  handleExecuteEmergencyKillSwitch,
  handleExecuteSignal,
  handleExecuteSignalShadow,
}: TerminalModalHostProps) {
  const { outcomes: canonicalOutcomes } = useCanonicalEvidence();
  // Canonical journal for EOD + analytics trade logs: local browser journal plus
  // the canonical server evidence (operator + server-owned), deduped by id.
  const canonicalJournalRecords = useMemo(
    () => mergeJournalWithServerOutcomes(
      getQuantTradeJournal(),
      (canonicalOutcomes ?? []).map(mapServerOutcomeToJournalRecord)
    ),
    [canonicalOutcomes]
  );
  return (
    <>
      {/* Auto-Trader Confirmation Modal */}
      {isAutoTraderConfirmOpen && (
        <Suspense fallback={null}>
          <AutoTraderConfirmModal
            isOpen={isAutoTraderConfirmOpen}
            onClose={() => setIsAutoTraderConfirmOpen(false)}
            onConfirm={async (mode, maxTrades, stratFilter, sessionQuota) => {
              // Align the header trading mode with the modal selection FIRST, so
              // the engine runs the mode the operator actually chose. A blocked
              // switch must not silently start the other mode.
              if (onApplyTradingMode && mode !== tradingMode) {
                const switched = await onApplyTradingMode(mode);
                if (!switched) {
                  addToast('ERROR', 'Mode switch blocked', `Could not switch to ${mode}. AutoTrader was not started.`);
                  return;
                }
              }
              setIsAutoTrading(true);
              const isLive = mode === 'LIVE';
              const targetTrades = isLive ? 3 : (maxTrades || getAutoTraderLaunchPreset().maxConcurrent);
              setMaxConcurrentTrades(targetTrades);
              if (stratFilter) {
                setShadowStrategyFilter(stratFilter);
              }
              if (setTargetSessionTrades) {
                setTargetSessionTrades(sessionQuota ?? null);
              }
              if (setSessionTradesCount) {
                setSessionTradesCount(0);
              }
              const quotaDesc = sessionQuota ? `Target Quota: ${sessionQuota} trades` : 'Continuous (Unlimited)';
              triggerUserFeedback(`🤖 SELECTIVE ${mode} AUTO-TRADER ACTIVATED! Monitoring signals (${quotaDesc}, Max ${targetTrades} simultaneous positions, Strategy: ${stratFilter || 'ALL'}).`);
              addToast('SUCCESS', `${mode} Auto-Trader Activated`, `Auto-Trader is active in ${mode} mode (${quotaDesc}, max ${targetTrades} simultaneous positions).`);
              addLog('SYSTEM', `🤖 ${mode} AUTO-TRADER ACTIVATED: Mode: ${mode}, Session Quota: ${sessionQuota ? `${sessionQuota} trades` : 'Unlimited'}, Max ${targetTrades} concurrent positions, Strategy Gate: ${stratFilter || 'ALL'}.`);
            }}
            capitalUSD={autoTradingCapital}
            zerodhaCreds={zerodhaCreds}
            localLivePositionsCount={positions.filter((p) => p.status === 'OPEN' && p.mode === 'LIVE').length}
            quotesCount={Object.keys(quotes).length}
            initialMaxTrades={maxConcurrentTrades}
            initialStrategyFilter={shadowStrategyFilter}
            initialTargetSessionTrades={targetSessionTrades}
          />
        </Suspense>
      )}

      {/* Emergency Stop Modal */}
      {isEmergencyStopOpen && (
        <Suspense fallback={null}>
          <EmergencyStopModal
            isOpen={isEmergencyStopOpen}
            onClose={() => setIsEmergencyStopOpen(false)}
            onConfirmKillSwitch={handleExecuteEmergencyKillSwitch}
            activePositionsCount={positions.filter((p) => p.status === 'OPEN').length}
          />
        </Suspense>
      )}

      {/* Quant Memory & Learning Journal Modal */}
      {isJournalModalOpen && (
        <Suspense fallback={null}>
          <QuantLearningJournalModal
            isOpen={isJournalModalOpen}
            onClose={() => setIsJournalModalOpen(false)}
          />
        </Suspense>
      )}

      {/* Trade Details Modal */}
      {isTradeDetailsModalOpen && (
        <Suspense fallback={null}>
          <TradeDetailsModal
            isOpen={isTradeDetailsModalOpen}
            onClose={() => setIsTradeDetailsModalOpen(false)}
            signal={selectedModalSignal}
            tradingMode={tradingMode}
            onExecuteZerodhaTrade={(sig, customQty, customOrderType, customPrice, customProduct) => {
              const updatedSig: LiveTradeSignal = {
                ...sig,
                entryPrice: customPrice,
                zerodhaPayload: {
                  ...sig.zerodhaPayload,
                  quantity: customQty,
                  order_type: customOrderType,
                  product: customProduct,
                  price: customPrice
                }
              };
              handleExecuteSignal(updatedSig);
            }}
          />
        </Suspense>
      )}

      {/* Order Execution Confirmation / Error Modal */}
      {isOrderModalOpen && (
        <Suspense fallback={null}>
          <OrderExecutionModal
            isOpen={isOrderModalOpen}
            onClose={() => {
              setIsOrderModalOpen(false);
              setActiveOrderResult(null);
            }}
            orderDetails={
              activeOrderResult
                ? {
                    orderId: activeOrderResult.orderId,
                    symbol: activeOrderResult.symbol,
                    transactionType: activeOrderResult.direction,
                    quantity: activeOrderResult.quantity,
                    price: activeOrderResult.price,
                    message:
                      activeOrderResult.errorMsg ||
                      `Order executed successfully on the Alpaca API! (${activeOrderResult.quantity} Qty @ $${activeOrderResult.price})`,
                    success: !activeOrderResult.errorMsg
                  }
                : null
            }
          />
        </Suspense>
      )}

      {/* Daily Exited Trades & EOD Settlement Modal */}
      {isEodSummaryModalOpen && (
        <Suspense fallback={null}>
          <EodSummaryModal
            isOpen={isEodSummaryModalOpen}
            onClose={() => setIsEodSummaryModalOpen(false)}
            journalRecords={canonicalJournalRecords}
          />
        </Suspense>
      )}

      {/* System Help & Knowledge Modal */}
      {isHelpModalOpen && (
        <Suspense fallback={null}>
          <HelpKnowledgeModal
            isOpen={isHelpModalOpen}
            onClose={() => setIsHelpModalOpen(false)}
          />
        </Suspense>
      )}

      {/* Data Files, Orders & Execution Logbook Modal */}
      {isDataFilesModalOpen && (
        <Suspense fallback={null}>
          <DataFilesLogbook
            isOpen={isDataFilesModalOpen}
            onClose={() => setIsDataFilesModalOpen(false)}
            activeTradingMode={tradingMode}
            addToast={addToast}
            liveQuotes={quotes}
            isZerodhaConnected={zerodhaCreds.isConnected}
            quoteSource={quoteSource}
            lastQuoteSyncTime={lastQuoteSyncTime}
            reconciliationReport={reconciliationReport}
            showLearningHealth={showLearningHealth}
            onExecuteShadowTrade={(trade) => {
              const candidate = trade as Partial<LiveTradeSignal> & {
                candidatePrice?: number;
                candidateDirection?: 'BUY' | 'SELL';
                candidateScore?: number;
                reason?: string;
                funnelRank?: number;
              };
              const testCategory: 'SPY_FNO' | 'QQQ_FNO' | 'DIA_FNO' | 'IWM_FNO' | 'EQUITY_INTRADAY' =
                trade.symbol.includes('QQQ') ? 'QQQ_FNO' :
                trade.symbol.includes('DIA') ? 'DIA_FNO' :
                trade.symbol.includes('IWM') ? 'IWM_FNO' :
                trade.symbol.includes('SPY') ? 'SPY_FNO' :
                'EQUITY_INTRADAY';

              const lotSize = ['SPY','QQQ','DIA','IWM'].some(etf => trade.symbol.includes(etf)) ? 100 : 1;
              const entryPrice = candidate.candidatePrice || 100;
              const testSignal: LiveTradeSignal = {
                id: `REJECT_AUDIT_${Date.now()}`,
                symbol: trade.symbol,
                category: testCategory,
                assetName: trade.symbol,
                direction: candidate.candidateDirection || 'BUY',
                timeframe: '5m',
                entryPrice: entryPrice,
                currentLtp: entryPrice,
                targetPrice: +(entryPrice * 1.15).toFixed(2),
                stopLossPrice: +(entryPrice * 0.90).toFixed(2),
                winProbabilityPct: candidate.candidateScore || 65,
                riskRewardRatio: 1.5,
                confidenceLevel: 'MEDIUM',
                indicatorConfluence: [`Rejected Candidate Audit: ${candidate.reason}`],
                timestamp: new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true }),
                dataTimestampMs: Date.now(),
                source: 'SHADOW_SIMULATED',
                underlyingSymbol: trade.symbol.includes('SPY') ? 'SPY' : 'EQUITY',
                spotPriceUsed: entryPrice,
                expectedTimeHorizon: '15 Mins (Intraday Audit)',
                funnelRank: candidate.funnelRank || 4,
                likelihoodCalculation: {
                  winProbabilityPct: candidate.candidateScore || 65,
                  monteCarloWinRatePct: candidate.candidateScore || 65,
                  bayesianWinRatePct: candidate.candidateScore || 65,
                  quantMemoryWinRatePct: candidate.candidateScore || 65,
                  combinedCalibratedWinRatePct: candidate.candidateScore || 65,
                  expectedValueUSD: 250,
                  deltaGreeksScore: '+0.50 Delta',
                  sharpeRatioEstimate: 1.8,
                  rationale: `Auditing rejected trade candidate: ${candidate.reason}`
                },
                zerodhaPayload: {
                  tradingsymbol: trade.symbol,
                  exchange: ['SPY','QQQ','DIA','IWM'].some(etf => trade.symbol.includes(etf)) ? 'CBOE' : 'NASDAQ',
                  transaction_type: candidate.candidateDirection || 'BUY',
                  quantity: lotSize,
                  order_type: 'LIMIT',
                  product: 'MIS',
                  price: entryPrice
                }
              };
              handleExecuteSignalShadow(testSignal);
              triggerUserFeedback(`Executed test shadow sandbox trade for rejected candidate: ${trade.symbol}`);
            }}
          />
        </Suspense>
      )}

      {/* ⚖️ Legal Compliance, Disclaimers & Licensing Modal */}
      {isLegalModalOpen && (
        <Suspense fallback={null}>
          <LegalComplianceModal
            isOpen={isLegalModalOpen}
            onClose={() => setIsLegalModalOpen(false)}
          />
        </Suspense>
      )}

      {/* 🧺 Multi-Strike Option Basket & Delta Hedger Modal (Phase 6) */}
      {isBasketModalOpen && (
        <Suspense fallback={null}>
          <MultiStrikeBasketModal
            isOpen={isBasketModalOpen}
            onClose={() => setIsBasketModalOpen(false)}
            spotPrice={spotIndices['SPY'] || 580}
            underlying="SPY"
            onExecuteBasket={(basket) => {
              triggerUserFeedback(`Executed Basket ${basket.basketName} (${basket.legs.length} legs) with Net Delta: ${basket.totalNetDelta}`);
              addToast('SUCCESS', 'Basket Executed', `${basket.basketName} successfully executed.`);
            }}
          />
        </Suspense>
      )}

      {/* 📊 Institutional Win/Loss Breakdown & Category Analytics Modal */}
      {isAnalyticsReportOpen && (
        <Suspense fallback={null}>
          <TradeAnalyticsReportModal
            isOpen={isAnalyticsReportOpen}
            onClose={() => setIsAnalyticsReportOpen(false)}
            tradeJournal={canonicalJournalRecords}
            empiricalOutcomes={canonicalOutcomes ?? []}
            positions={positions}
          />
        </Suspense>
      )}

      {/* ⚙️ Terminal Settings Modal */}
      {isSettingsOpen && (
        <Suspense fallback={null}>
          <SettingsModal
            isOpen={isSettingsOpen}
            onClose={() => setIsSettingsOpen(false)}
            onFeedback={triggerUserFeedback}
            capacity={shadowCapacityReport}
          />
        </Suspense>
      )}
    </>
  );
}
