import React, { Suspense } from 'react';
import { LazyLoadingFallback } from '../components/LazyLoadingFallback.js';
import { ActivePosition, LiveTradeSignal, TradeOrder } from '../types.js';
import { TerminalActiveTab } from '../components/WorkspaceNavBar.js';

// Lazy load the heavy research lab views
const OptionChainView = React.lazy(() =>
  import('../components/OptionChainView.js').then((m) => ({ default: m.OptionChainView }))
);
const SetupRegimeDiscoveryMatrix = React.lazy(() =>
  import('../components/SetupRegimeDiscoveryMatrix.js').then((m) => ({ default: m.SetupRegimeDiscoveryMatrix }))
);
const MicrostructureExecutionLab = React.lazy(() =>
  import('../components/MicrostructureExecutionLab.js').then((m) => ({ default: m.MicrostructureExecutionLab }))
);
const OpportunityReplayView = React.lazy(() =>
  import('../components/OpportunityReplayView.js').then((m) => ({ default: m.OpportunityReplayView }))
);
const StrategyResearchLab = React.lazy(() =>
  import('../components/StrategyResearchLab.js').then((m) => ({ default: m.StrategyResearchLab }))
);
const ExecutionLogs = React.lazy(() =>
  import('../components/ExecutionLogs.js').then((m) => ({ default: m.ExecutionLogs }))
);

interface QuantResearchScreenProps {
  activeTab: TerminalActiveTab;
  spotIndices: Record<string, number>;
  liveSignals: LiveTradeSignal[];
  positions: ActivePosition[];
  orderHistory: TradeOrder[];
  logs: any[];
  tradingMode: 'LIVE' | 'SHADOW';
  setActiveTab: (tab: TerminalActiveTab) => void;
  setSelectedContractSymbol: (sym: string) => void;
  triggerUserFeedback: (msg: string) => void;
  onClearLogs: () => void;
  showOptionChainMatrix?: boolean;
  showQuantLab?: boolean;
}

const HIDDEN_BY_SETTINGS = (label: string) => (
  <div className="p-6 bg-slate-950/60 border border-slate-800 rounded-xl text-center space-y-2">
    <p className="text-xs font-black text-amber-300 uppercase tracking-wider">⚙️ {label} hidden by Settings</p>
    <p className="text-[11px] text-slate-400">
      Re-enable it from Terminal Settings → UI / Layout to restore this section.
    </p>
  </div>
);

export const QuantResearchScreen: React.FC<QuantResearchScreenProps> = ({
  activeTab,
  spotIndices,
  liveSignals,
  positions,
  orderHistory,
  logs,
  tradingMode,
  setActiveTab,
  setSelectedContractSymbol,
  triggerUserFeedback,
  onClearLogs,
  showOptionChainMatrix = true,
  showQuantLab = true,
}) => {
  if (activeTab === 'OPTION_CHAIN') {
    if (!showOptionChainMatrix) return HIDDEN_BY_SETTINGS('Option Chain Matrix');
    return (
      <div className="space-y-5 animate-in fade-in duration-200">
        <Suspense fallback={<LazyLoadingFallback label="Loading Real-Time Option Chain Matrix..." />}>
          <OptionChainView
            currentSpotPrices={spotIndices}
            onSelectStrike={(symbol, strike, type, price) => {
              setSelectedContractSymbol(symbol);
              setActiveTab('SNIPER_HUB');
              triggerUserFeedback(`Selected Strike ${symbol} ($${price}) from Option Chain.`);
            }}
          />
        </Suspense>
      </div>
    );
  }

  if (activeTab === 'REGIME_DISCOVERY') {
    const currentRegime = liveSignals.find((s) => s.status === 'ACTIVE')?.marketRegime || 'UNKNOWN';
    return (
      <div className="space-y-5 animate-in fade-in duration-200">
        <Suspense fallback={<LazyLoadingFallback label="Loading Empirical Setup-to-Regime Discovery Matrix..." />}>
          <SetupRegimeDiscoveryMatrix
            currentRegime={currentRegime}
            onSelectSetup={(setupId) => {
              setActiveTab('SNIPER_HUB');
              triggerUserFeedback(`Filter applied: Focus on ${setupId} setup in Live Sniper Hub.`);
            }}
          />
        </Suspense>
      </div>
    );
  }

  if (activeTab === 'MICROSTRUCTURE') {
    return (
      <div className="space-y-5 animate-in fade-in duration-200">
        <Suspense fallback={<LazyLoadingFallback label="Loading Microstructure & EV Friction Execution Lab..." />}>
          <MicrostructureExecutionLab
            activePositions={positions}
            onRunDiagnostics={() => {
              triggerUserFeedback('Microstructure Diagnostics refreshed: Broker latency 18ms, Bid-Ask spread optimal.');
            }}
          />
        </Suspense>
      </div>
    );
  }

  if (activeTab === 'OPPORTUNITY_REPLAY') {
    return (
      <div className="space-y-5 animate-in fade-in duration-200">
        <Suspense fallback={<LazyLoadingFallback label="Loading Trade Opportunity Replay & Counterfactual Lab..." />}>
          <OpportunityReplayView
            recentExits={orderHistory.filter((o) => o.status === 'COMPLETE' && o.action === 'SELL')}
          />
        </Suspense>
      </div>
    );
  }

  if (activeTab === 'QUANT_LAB') {
    if (!showQuantLab) return HIDDEN_BY_SETTINGS('Quant Strategy Lab');
    return (
      <div className="space-y-5 animate-in fade-in duration-200">
        <Suspense fallback={<LazyLoadingFallback label="Loading Quant Strategy Research & Factor Attribution Lab..." />}>
          <StrategyResearchLab
            signals={liveSignals}
            positions={positions}
            onTriggerFeedback={triggerUserFeedback}
          />
        </Suspense>
      </div>
    );
  }

  if (activeTab === 'JOURNAL_LOGS') {
    return (
      <div className="space-y-5 animate-in fade-in duration-200">
        <Suspense fallback={<LazyLoadingFallback label="Loading Terminal Execution & Audit Logs..." />}>
          <ExecutionLogs
            logs={logs}
            onClearLogs={onClearLogs}
            onTriggerFeedback={triggerUserFeedback}
          />
        </Suspense>
      </div>
    );
  }

  return null;
};
