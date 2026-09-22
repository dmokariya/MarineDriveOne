import React, { Suspense, useState } from 'react';
import { LazyLoadingFallback } from '../components/LazyLoadingFallback.js';
import { ActivePosition, LiveTradeSignal } from '../types.js';
import { TerminalActiveTab } from '../components/WorkspaceNavBar.js';

// Lazy load the heavy research lab views
const OptionChainView = React.lazy(() =>
  import('../components/OptionChainView.js').then((m) => ({ default: m.OptionChainView }))
);
const CandleChart = React.lazy(() =>
  import('../components/CandleChart.js').then((m) => ({ default: m.CandleChart }))
);
const EvidenceResearchLab = React.lazy(() =>
  import('../components/research/EvidenceResearchLab.js').then((m) => ({ default: m.EvidenceResearchLab }))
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
const LearningDashboard = React.lazy(() =>
  import('../components/LearningDashboard.js').then((m) => ({ default: m.LearningDashboard }))
);
const ChampionChallengerPanel = React.lazy(() =>
  import('../components/ChampionChallengerPanel.js').then((m) => ({ default: m.ChampionChallengerPanel }))
);
const BrainScreen = React.lazy(() =>
  import('./BrainScreen.js').then((m) => ({ default: m.BrainScreen }))
);
const ExecutionLogs = React.lazy(() =>
  import('../components/ExecutionLogs.js').then((m) => ({ default: m.ExecutionLogs }))
);
const RollingStrangleStation = React.lazy(() =>
  import('../components/signals/RollingStrangleStation.js').then((m) => ({ default: m.RollingStrangleStation }))
);
const DualStrangleStation = React.lazy(() =>
  import('../components/signals/DualStrangleStation.js').then((m) => ({ default: m.DualStrangleStation }))
);
// SWING LAB — isolated research section (never places trades).
const SwingLabPage = React.lazy(() =>
  import('../components/swingLab/SwingLabPage.js').then((m) => ({ default: m.SwingLabPage }))
);

interface QuantResearchScreenProps {
  activeTab: TerminalActiveTab;
  spotIndices: Record<string, number>;
  liveSignals: LiveTradeSignal[];
  positions: ActivePosition[];
  logs: any[];
  tradingMode: 'LIVE' | 'SHADOW';
  setActiveTab: (tab: TerminalActiveTab) => void;
  setSelectedContractSymbol: (sym: string) => void;
  triggerUserFeedback: (msg: string) => void;
  onClearLogs: () => void;
  showOptionChainMatrix?: boolean;
  showQuantLab?: boolean;
  quotes: Record<string, any>;
  addLog: (type: string, message: string, symbol?: string) => void;
  addToast: (type: 'SUCCESS' | 'ERROR' | 'INFO' | 'WARNING', title: string, message: string) => void;
  handleExecuteSignalShadow: (signal: any, origin: 'MANUAL' | 'AUTO') => Promise<boolean>;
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
  logs,
  tradingMode,
  setActiveTab,
  setSelectedContractSymbol,
  triggerUserFeedback,
  onClearLogs,
  showOptionChainMatrix = true,
  showQuantLab = true,
  quotes,
  addLog,
  addToast,
  handleExecuteSignalShadow,
}) => {
  const [chartSymbol, setChartSymbol] = useState('SPY');

  if (activeTab === 'TECHNICAL_CHART') {
    return (
      <div className="space-y-5 animate-in fade-in duration-200">
        <Suspense fallback={<LazyLoadingFallback label="Loading Live Technical Candle Chart..." />}>
          <CandleChart selectedSymbol={chartSymbol} onSelectSymbol={setChartSymbol} />
        </Suspense>
      </div>
    );
  }

  if (activeTab === 'EVIDENCE_LAB') {
    return (
      <div className="space-y-5 animate-in fade-in duration-200">
        <Suspense fallback={<LazyLoadingFallback label="Loading Evidence & Exit Research Lab..." />}>
          <EvidenceResearchLab
            quotes={quotes}
            positions={positions as any}
            tradingMode={tradingMode}
            addToast={addToast}
          />
        </Suspense>
      </div>
    );
  }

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
          <MicrostructureExecutionLab />
        </Suspense>
      </div>
    );
  }

  if (activeTab === 'OPPORTUNITY_REPLAY') {
    return (
      <div className="space-y-5 animate-in fade-in duration-200">
        <Suspense fallback={<LazyLoadingFallback label="Loading Trade Opportunity Replay & Counterfactual Lab..." />}>
          <OpportunityReplayView />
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
            onTriggerFeedback={triggerUserFeedback}
          />
        </Suspense>
      </div>
    );
  }

  if (activeTab === 'QUANT_LEARNING') {
    return (
      <div className="space-y-5 animate-in fade-in duration-200">
        <Suspense fallback={<LazyLoadingFallback label="Loading Learning Dashboard..." />}>
          <LearningDashboard />
        </Suspense>
        <Suspense fallback={<LazyLoadingFallback label="Loading Champion/Challenger Research..." />}>
          <ChampionChallengerPanel />
        </Suspense>
      </div>
    );
  }

  if (activeTab === 'BRAIN') {
    return (
      <div className="space-y-5 animate-in fade-in duration-200">
        <Suspense fallback={<LazyLoadingFallback label="Loading Brain..." />}>
          <BrainScreen />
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
          />
        </Suspense>
      </div>
    );
  }

  if (activeTab === 'ROLLING_STRANGLE') {
    return (
      <div className="space-y-5 animate-in fade-in duration-200">
        <Suspense fallback={<LazyLoadingFallback label="Loading Rolling Strangle Station..." />}>
          <RollingStrangleStation
            quotes={quotes as any}
            spotIndices={spotIndices}
            positions={positions}
            tradingMode={tradingMode}
            addLog={addLog}
            addToast={addToast}
            handleExecuteSignalShadow={handleExecuteSignalShadow}
          />
        </Suspense>
      </div>
    );
  }

  if (activeTab === 'DUAL_STRANGLE') {
    return (
      <div className="space-y-5 animate-in fade-in duration-200">
        <Suspense fallback={<LazyLoadingFallback label="Loading Dual Strangle Station..." />}>
          <DualStrangleStation
            quotes={quotes as any}
            spotIndices={spotIndices}
            positions={positions}
            tradingMode={tradingMode}
            addLog={addLog}
            addToast={addToast}
            handleExecuteSignalShadow={handleExecuteSignalShadow}
          />
        </Suspense>
      </div>
    );
  }

  if (activeTab === 'SWING_LAB') {
    return (
      <div className="space-y-5 animate-in fade-in duration-200">
        <Suspense fallback={<LazyLoadingFallback label="Loading Swing Lab..." />}>
          <SwingLabPage quotes={quotes} />
        </Suspense>
      </div>
    );
  }

  return null;
};
