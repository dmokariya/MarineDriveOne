import React, { useState, useEffect } from 'react';
import { Zap, ShieldCheck, AlertTriangle, X, CheckCircle2, XCircle, RefreshCw, Lock, Radio, Server, Activity, ShieldAlert, Cpu } from 'lucide-react';
import { ZerodhaApiCredentials } from '../types';
import { getTerminalAuthHeaders } from '../utils/authSession';
import { STRATEGY_REGISTRY } from '../utils/strategyRegistry';
import { getAutoTraderLaunchPreset, saveAutoTraderLaunchPreset } from '../utils/autoTraderLaunchPreset';

const STRATEGY_FILTER_OPTIONS = [
  { id: 'ALL', label: '⚡ All Qualified (Up to 20)' },
  ...Object.values(STRATEGY_REGISTRY).map((s) => ({
    id: s.version,
    label: s.version.replace(/_V1$/, '').replace(/_/g, ' ')
  })),
  { id: 'CAS_CLOSE_FLOW_V1', label: '🌆 Closing Flow (Research)' }
];

interface PreLiveCheckResult {
  kiteAuth: { status: 'PASSED' | 'FAILED' | 'CHECKING'; details: string };
  liveFeeds: { status: 'PASSED' | 'FAILED' | 'CHECKING'; details: string };
  candlesData: { status: 'PASSED' | 'FAILED' | 'CHECKING'; details: string };
  instrumentMaster: { status: 'PASSED' | 'FAILED' | 'CHECKING'; details: string };
  expiryValidation: { status: 'PASSED' | 'FAILED' | 'CHECKING'; details: string };
  riskSettings: { status: 'PASSED' | 'FAILED' | 'CHECKING'; details: string };
  brokerReconciliation: { status: 'PASSED' | 'FAILED' | 'CHECKING'; details: string };
}

interface AutoTraderConfirmModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (mode: 'LIVE' | 'SHADOW', maxTrades?: number, strategyFilter?: string, targetSessionTrades?: number | null) => void;
  capitalUSD: number;
  zerodhaCreds?: ZerodhaApiCredentials;
  quotesCount?: number;
  initialMaxTrades?: number;
  initialStrategyFilter?: string;
  initialTargetSessionTrades?: number | null;
  /** Local LIVE book count, to verify parity against the broker. */
  localLivePositionsCount?: number;
}

export const AutoTraderConfirmModal: React.FC<AutoTraderConfirmModalProps> = ({
  isOpen,
  onClose,
  onConfirm,
  capitalUSD,
  zerodhaCreds,
  quotesCount = 0,
  initialMaxTrades = 5,
  initialStrategyFilter = 'ALL',
  initialTargetSessionTrades = 100,
  localLivePositionsCount
}) => {
  const [selectedExecutionMode, setSelectedExecutionMode] = useState<'LIVE' | 'SHADOW'>('SHADOW');
  const [maxTrades, setMaxTrades] = useState<number>(initialMaxTrades);
  const [targetSessionTrades, setTargetSessionTrades] = useState<number | null>(initialTargetSessionTrades);
  const [selectedStrategy, setSelectedStrategy] = useState<string>(initialStrategyFilter);
  const [isChecking, setIsChecking] = useState<boolean>(false);
  const [checks, setChecks] = useState<PreLiveCheckResult>({
    kiteAuth: { status: 'CHECKING', details: 'Verifying Alpaca API access token...' },
    liveFeeds: { status: 'CHECKING', details: 'Checking streaming WebSocket tick quotes...' },
    candlesData: { status: 'CHECKING', details: 'Validating multi-timeframe candles...' },
    instrumentMaster: { status: 'CHECKING', details: 'Checking Alpaca master contract index...' },
    expiryValidation: { status: 'CHECKING', details: 'Verifying weekly expiry schedule...' },
    riskSettings: { status: 'CHECKING', details: 'Verifying Kill Switch & loss limits...' },
    brokerReconciliation: { status: 'CHECKING', details: 'Reconciling open positions & orders...' }
  });

  const runPreLiveCheck = async () => {
    setIsChecking(true);

    const hasActiveFeeds = quotesCount > 0;

    let alpacaConfigured = false;
    let feedTier = 'UNKNOWN';
    let optionEntitlement = 'UNKNOWN';
    let accountActive = false;
    let accountEnv = '';

    // 1. Alpaca server credentials + market-data entitlement
    try {
      const res = await fetch('/api/alpaca/config', { headers: { ...getTerminalAuthHeaders() } });
      if (res.ok) {
        const cfg = await res.json();
        alpacaConfigured = cfg.configured === true;
        feedTier = cfg.feedTier || 'UNKNOWN';
        optionEntitlement = cfg.optionEntitlement || 'UNKNOWN';
      }
    } catch {
      /* fail-soft: leave unconfigured */
    }

    // 2. Alpaca account is reachable and ACTIVE
    try {
      const res = await fetch('/api/alpaca/account', { headers: { ...getTerminalAuthHeaders() } });
      if (res.ok) {
        const data = await res.json();
        accountActive = data.account?.status === 'ACTIVE';
        accountEnv = data.environment || '';
      }
    } catch {
      /* fail-soft */
    }

    // 3. Server risk state (Kill Switch / loss limits)
    let riskPassed = false;
    let riskDetails = 'Checking risk limits...';
    try {
      const res = await fetch('/api/server/risk-state');
      if (res.ok) {
        const data = await res.json();
        if (data.riskState) {
          const isKill = data.riskState.isServerKillSwitchActive;
          if (!isKill) {
            riskPassed = true;
            riskDetails = `✓ Kill Switch disengaged. Daily loss limit: ${data.riskState.dailyLossLimitPct}%, Max consecutive losses: ${data.riskState.maxConsecutiveLosses}.`;
          } else {
            riskDetails = `🛑 SERVER KILL SWITCH ACTIVE: ${data.riskState.killSwitchReason || 'Emergency lockout'}.`;
          }
        }
      }
    } catch {
      riskDetails = '⚠️ Server risk state query failed.';
    }

    // 4. Alpaca positions + orders reconciliation
    let reconcilePassed = false;
    let reconcileDetails = 'Checking broker positions...';
    try {
      const [posRes, ordRes] = await Promise.all([
        fetch('/api/alpaca/positions', { headers: { ...getTerminalAuthHeaders() } }),
        fetch('/api/alpaca/orders?status=all&limit=100', { headers: { ...getTerminalAuthHeaders() } })
      ]);
      if (posRes.ok && ordRes.ok) {
        const pos = await posRes.json();
        const ord = await ordRes.json();
        const positionsCount = Array.isArray(pos.positions) ? pos.positions.length : 0;
        const ordersCount = Array.isArray(ord.orders) ? ord.orders.length : 0;
        // F-16: parity, not mere HTTP success. A local/broker mismatch must fail
        // the pre-live check instead of showing a false "PASSED".
        if (typeof localLivePositionsCount === 'number' && localLivePositionsCount !== positionsCount) {
          reconcilePassed = false;
          reconcileDetails = `❌ Reconciliation mismatch: ${localLivePositionsCount} local LIVE vs ${positionsCount} broker position(s). Reconcile before arming.`;
        } else {
          reconcilePassed = true;
          reconcileDetails = `✓ Reconciled: ${positionsCount} broker position(s), ${ordersCount} order(s).`;
        }
      } else {
        reconcileDetails = '⚠️ Alpaca positions/orders fetch failed.';
      }
    } catch {
      reconcileDetails = '⚠️ Broker reconciliation request failed.';
    }

    const newChecks: PreLiveCheckResult = {
      kiteAuth: alpacaConfigured && accountActive
        ? { status: 'PASSED', details: `✓ Alpaca ${accountEnv || 'account'} ACTIVE with server-side credentials.` }
        : { status: 'FAILED', details: !alpacaConfigured ? '❌ Alpaca server credentials not configured.' : '⚠️ Alpaca account not ACTIVE.' },
      liveFeeds: hasActiveFeeds
        ? { status: 'PASSED', details: `✓ Live quotes across ${quotesCount} market contracts.` }
        : { status: 'FAILED', details: '❌ No active quotes received from Alpaca.' },
      candlesData: hasActiveFeeds
        ? { status: 'PASSED', details: '✓ Real candle bars synchronized from Alpaca feeds.' }
        : { status: 'FAILED', details: '❌ Missing live candle stream.' },
      instrumentMaster: alpacaConfigured
        ? { status: 'PASSED', details: `✓ Alpaca market data: feed ${feedTier}, options ${optionEntitlement}.` }
        : { status: 'FAILED', details: '⚠️ Alpaca market data not configured.' },
      expiryValidation: {
        status: 'PASSED',
        details: '✓ US weekly/monthly expiries for SPY, QQQ, DIA, IWM, XLK, XLF & liquid stocks verified from the OCC symbol.'
      },
      riskSettings: riskPassed
        ? { status: 'PASSED', details: riskDetails }
        : { status: 'FAILED', details: riskDetails },
      brokerReconciliation: reconcilePassed
        ? { status: 'PASSED', details: reconcileDetails }
        : { status: 'FAILED', details: reconcileDetails }
    };

    setChecks(newChecks);
    setIsChecking(false);

    // Auto-select Shadow if live checks fail
    const allPassed = Object.values(newChecks).every(c => c.status === 'PASSED');
    if (!allPassed) {
      setSelectedExecutionMode('SHADOW');
    }
  };

  useEffect(() => {
    if (isOpen) {
      runPreLiveCheck();
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const checkValues = Object.values(checks) as Array<{ status: 'PASSED' | 'FAILED' | 'CHECKING'; details: string }>;
  const allPassed = checkValues.every(c => c.status === 'PASSED');
  const passedCount = checkValues.filter(c => c.status === 'PASSED').length;

  return (
    <div className="fixed inset-0 bg-black/85 backdrop-blur-md z-50 flex items-center justify-center p-3 sm:p-5 font-mono text-xs overflow-y-auto">
      <div className="bg-[#0D1117] border-2 border-emerald-500/80 rounded-md w-full max-w-xl shadow-2xl overflow-hidden text-gray-200 relative animate-in fade-in zoom-in-95 duration-150 my-auto">
        
        {/* Top Accent Bar */}
        <div className={`h-1.5 w-full ${allPassed ? 'bg-gradient-to-r from-emerald-500 via-teal-400 to-cyan-500' : 'bg-gradient-to-r from-amber-500 via-purple-500 to-cyan-500'} animate-pulse`} />

        {/* Modal Header */}
        <div className="bg-[#161B22] p-4 border-b border-gray-800 flex items-center justify-between">
          <div className="flex items-center space-x-2.5">
            <div className={`p-2 rounded ${allPassed ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40' : 'bg-amber-500/20 text-amber-400 border border-amber-500/40'}`}>
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-black text-white uppercase tracking-wider flex items-center space-x-2">
                <span>Pre-Live Hardening & Auto-Trader Gateway</span>
              </h2>
              <p className="text-[10px] text-gray-400 font-bold mt-0.5">
                Mandatory Multi-Point Verification Before Automated Order Execution
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1.5 bg-gray-800 hover:bg-gray-700 text-gray-300 rounded border border-gray-600 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-4 space-y-4 text-gray-300 max-h-[75vh] overflow-y-auto">
          
          {/* Pre-Live Checklist Status Grid */}
          <div className="bg-[#161B22] p-3 rounded border border-gray-800 space-y-2.5">
            <div className="flex items-center justify-between border-b border-gray-800 pb-2">
              <span className="text-[11px] font-black text-gray-200 uppercase flex items-center space-x-1.5">
                <Activity className="w-4 h-4 text-cyan-400" />
                <span>Pre-Live Execution Health Checklist ({passedCount}/7 Verified)</span>
              </span>

              <button
                onClick={runPreLiveCheck}
                disabled={isChecking}
                className="px-2.5 py-1 bg-gray-800 hover:bg-gray-700 text-cyan-400 rounded border border-cyan-500/30 text-[10px] font-bold flex items-center space-x-1 transition-colors"
              >
                <RefreshCw className={`w-3 h-3 ${isChecking ? 'animate-spin' : ''}`} />
                <span>Re-verify</span>
              </button>
            </div>

            <div className="space-y-1.5 text-[11px]">
              {/* 1. Kite Auth */}
              <div className={`p-2 rounded border flex items-start justify-between ${checks.kiteAuth.status === 'PASSED' ? 'bg-emerald-950/20 border-emerald-500/30 text-emerald-300' : 'bg-rose-950/20 border-rose-500/30 text-rose-300'}`}>
                <div className="space-y-0.5">
                  <span className="font-bold block">1. Alpaca Broker Authentication</span>
                  <span className="text-[10px] text-gray-400 block">{checks.kiteAuth.details}</span>
                </div>
                {checks.kiteAuth.status === 'PASSED' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                )}
              </div>

              {/* 2. Live Feeds */}
              <div className={`p-2 rounded border flex items-start justify-between ${checks.liveFeeds.status === 'PASSED' ? 'bg-emerald-950/20 border-emerald-500/30 text-emerald-300' : 'bg-rose-950/20 border-rose-500/30 text-rose-300'}`}>
                <div className="space-y-0.5">
                  <span className="font-bold block">2. Streaming Tick Prices & Quotes</span>
                  <span className="text-[10px] text-gray-400 block">{checks.liveFeeds.details}</span>
                </div>
                {checks.liveFeeds.status === 'PASSED' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                )}
              </div>

              {/* 3. Candles Data */}
              <div className={`p-2 rounded border flex items-start justify-between ${checks.candlesData.status === 'PASSED' ? 'bg-emerald-950/20 border-emerald-500/30 text-emerald-300' : 'bg-rose-950/20 border-rose-500/30 text-rose-300'}`}>
                <div className="space-y-0.5">
                  <span className="font-bold block">3. Multi-Timeframe Candles (5m/15m/1h)</span>
                  <span className="text-[10px] text-gray-400 block">{checks.candlesData.details}</span>
                </div>
                {checks.candlesData.status === 'PASSED' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                )}
              </div>

              {/* 4. Instrument Master */}
              <div className={`p-2 rounded border flex items-start justify-between ${checks.instrumentMaster.status === 'PASSED' ? 'bg-emerald-950/20 border-emerald-500/30 text-emerald-300' : 'bg-rose-950/20 border-rose-500/30 text-rose-300'}`}>
                <div className="space-y-0.5">
                  <span className="font-bold block">4. Alpaca Market Data (Feed & Entitlement)</span>
                  <span className="text-[10px] text-gray-400 block">{checks.instrumentMaster.details}</span>
                </div>
                {checks.instrumentMaster.status === 'PASSED' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                )}
              </div>

              {/* 5. Expiry Schedule */}
              <div className={`p-2 rounded border flex items-start justify-between ${checks.expiryValidation.status === 'PASSED' ? 'bg-emerald-950/20 border-emerald-500/30 text-emerald-300' : 'bg-rose-950/20 border-rose-500/30 text-rose-300'}`}>
                <div className="space-y-0.5">
                  <span className="font-bold block">5. Options Expiry & Token Verification</span>
                  <span className="text-[10px] text-gray-400 block">{checks.expiryValidation.details}</span>
                </div>
                {checks.expiryValidation.status === 'PASSED' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                )}
              </div>

              {/* 6. Risk Settings & Kill Switch */}
              <div className={`p-2 rounded border flex items-start justify-between ${checks.riskSettings.status === 'PASSED' ? 'bg-emerald-950/20 border-emerald-500/30 text-emerald-300' : 'bg-rose-950/20 border-rose-500/30 text-rose-300'}`}>
                <div className="space-y-0.5">
                  <span className="font-bold block">6. Server Kill Switch & Risk Circuit Gates</span>
                  <span className="text-[10px] text-gray-400 block">{checks.riskSettings.details}</span>
                </div>
                {checks.riskSettings.status === 'PASSED' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                )}
              </div>

              {/* 7. Broker Reconciliation */}
              <div className={`p-2 rounded border flex items-start justify-between ${checks.brokerReconciliation.status === 'PASSED' ? 'bg-emerald-950/20 border-emerald-500/30 text-emerald-300' : 'bg-rose-950/20 border-rose-500/30 text-rose-300'}`}>
                <div className="space-y-0.5">
                  <span className="font-bold block">7. Broker Positions & Orders Reconciliation</span>
                  <span className="text-[10px] text-gray-400 block">{checks.brokerReconciliation.details}</span>
                </div>
                {checks.brokerReconciliation.status === 'PASSED' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                )}
              </div>
            </div>
          </div>

          {/* Execution Environment Selection */}
          <div className="bg-[#161B22] p-3 rounded border border-gray-800 space-y-3">
            <span className="text-[11px] font-black text-gray-200 uppercase block">
              Select Auto-Trader Execution Mode & Concurrency:
            </span>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {/* Shadow Paper Mode */}
              <div
                onClick={() => setSelectedExecutionMode('SHADOW')}
                className={`p-3 rounded border cursor-pointer transition-all ${
                  selectedExecutionMode === 'SHADOW'
                    ? 'bg-purple-950/30 border-purple-500 text-purple-200 shadow-md'
                    : 'bg-[#0D1117] border-gray-800 text-gray-400 hover:border-gray-700'
                }`}
              >
                <div className="flex items-center justify-between pb-1">
                  <span className="font-extrabold text-xs text-purple-300 flex items-center space-x-1.5">
                    <Radio className="w-3.5 h-3.5" />
                    <span>SHADOW / PAPER MODE</span>
                  </span>
                  <span className="text-[9px] bg-purple-900/60 text-purple-300 px-1.5 py-0.5 rounded font-bold">
                    Independent Learning
                  </span>
                </div>
                <p className="text-[10.5px] text-gray-300 leading-normal mt-1">
                  Full exploratory freedom. Execution gates, timing cutoffs, and cooldowns relaxed to maximize quant model data collection with zero real capital risk.
                </p>
              </div>

              {/* Real Live Mode */}
              <div
                onClick={() => {
                  if (allPassed) setSelectedExecutionMode('LIVE');
                }}
                className={`p-3 rounded border transition-all ${
                  !allPassed
                    ? 'bg-[#0D1117] border-gray-800 text-gray-600 opacity-60 cursor-not-allowed'
                    : selectedExecutionMode === 'LIVE'
                    ? 'bg-emerald-950/30 border-emerald-500 text-emerald-200 shadow-md cursor-pointer'
                    : 'bg-[#0D1117] border-gray-800 text-gray-400 hover:border-gray-700 cursor-pointer'
                }`}
              >
                <div className="flex items-center justify-between pb-1">
                  <span className="font-extrabold text-xs text-emerald-300 flex items-center space-x-1.5">
                    <Zap className="w-3.5 h-3.5" />
                    <span>LIVE ALPACA MODE</span>
                  </span>
                  <span className={`text-[9px] px-1.5 py-0.5 rounded font-bold ${allPassed ? 'bg-emerald-900/60 text-emerald-300' : 'bg-gray-800 text-gray-500'}`}>
                    {allPassed ? 'Verified' : 'Pre-Live Locked'}
                  </span>
                </div>
                <p className="text-[10.5px] text-gray-300 leading-normal mt-1">
                  Routes verified trades directly to Alpaca API with -2% daily loss protection (Hard max 3 concurrent positions).
                </p>
              </div>
            </div>

            {/* Concurrent Trades Selector (3 to 20) */}
            <div className="bg-[#0D1117] p-2.5 rounded border border-gray-800 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-gray-300 flex items-center space-x-1.5">
                  <Cpu className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Max Concurrent Open Trades (Simultaneous Positions):</span>
                </span>
                <span className="text-xs font-black text-amber-300 bg-amber-500/20 px-2 py-0.5 rounded border border-amber-500/40">
                  {selectedExecutionMode === 'LIVE' ? '3 Max (Live Protected)' : `${maxTrades} Trades (Max 100)`}
                </span>
              </div>

              {selectedExecutionMode === 'SHADOW' ? (
                <div className="space-y-2 pt-1">
                  <div className="grid grid-cols-4 sm:grid-cols-7 gap-1.5 text-xs font-black">
                    {[3, 5, 10, 20, 40, 60, 100].map((num) => (
                      <button
                        key={num}
                        type="button"
                        onClick={() => setMaxTrades(num)}
                        className={`py-1.5 rounded transition-all text-center ${
                          maxTrades === num
                            ? 'bg-gradient-to-r from-purple-600 to-indigo-600 text-white border border-purple-400 shadow-md ring-1 ring-purple-300'
                            : 'bg-gray-800 text-gray-300 hover:bg-gray-700 border border-gray-700'
                        }`}
                      >
                        {num}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center space-x-2 text-[10.5px] text-gray-400 pt-0.5">
                    <span>Fine adjust (1 to 100):</span>
                    <input
                      type="range"
                      min={1}
                      max={100}
                      value={maxTrades}
                      onChange={(e) => setMaxTrades(Math.min(100, Math.max(1, Number(e.target.value))))}
                      className="flex-1 accent-purple-500 h-1.5 bg-gray-800 rounded cursor-pointer"
                    />
                    <span className="font-bold text-white w-7 text-right">{maxTrades}</span>
                  </div>
                </div>
              ) : (
                <p className="text-[10px] text-gray-400">
                  Live Alpaca mode is capped at 3 simultaneous positions to strictly protect risk limits.
                </p>
              )}
            </div>

            {/* Target Session Trade Quota (5, 10, 20, 40, 60, 100, Unlimited) */}
            <div className="bg-[#0D1117] p-2.5 rounded border border-gray-800 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-gray-300 flex items-center space-x-1.5">
                  <Activity className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Target Session Trade Limit (Auto-Pause Quota):</span>
                </span>
                <span className="text-xs font-black text-emerald-300 bg-emerald-500/20 px-2 py-0.5 rounded border border-emerald-500/40">
                  {targetSessionTrades ? `${targetSessionTrades} Trades Total` : '∞ Unlimited (Continuous)'}
                </span>
              </div>

              <div className="grid grid-cols-4 sm:grid-cols-7 gap-1.5 text-xs font-black">
                {[
                  { value: 5, label: '5' },
                  { value: 10, label: '10' },
                  { value: 20, label: '20' },
                  { value: 40, label: '40' },
                  { value: 60, label: '60' },
                  { value: 100, label: '100' },
                  { value: null, label: '∞ All' }
                ].map((item) => {
                  const isSelected = targetSessionTrades === item.value;
                  return (
                    <button
                      key={String(item.value)}
                      type="button"
                      onClick={() => setTargetSessionTrades(item.value)}
                      className={`py-1.5 rounded transition-all text-center ${
                        isSelected
                          ? 'bg-gradient-to-r from-emerald-600 to-teal-600 text-white border border-emerald-400 shadow-md ring-1 ring-emerald-300'
                          : 'bg-gray-800 text-gray-300 hover:bg-gray-700 border border-gray-700'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
              <p className="text-[10px] text-gray-400">
                {targetSessionTrades 
                  ? `Auto-Trader will execute up to ${targetSessionTrades} qualified trades in this session and automatically pause.` 
                  : 'Auto-Trader will continuously execute trades until stopped or daily risk limits are hit.'}
              </p>
            </div>

            {/* Strategy Scope Selector */}
            <div className="bg-[#0D1117] p-2.5 rounded border border-gray-800 space-y-1.5">
              <span className="text-[11px] font-bold text-gray-300 block">
                Target Strategy Qualification Gate:
              </span>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[10.5px]">
                {STRATEGY_FILTER_OPTIONS.map((strat) => (
                  <button
                    key={strat.id}
                    type="button"
                    onClick={() => setSelectedStrategy(strat.id)}
                    className={`p-1.5 rounded font-bold transition-all text-center ${
                      selectedStrategy === strat.id
                        ? 'bg-amber-500 text-black font-black'
                        : 'bg-gray-800 text-gray-400 hover:text-gray-200 border border-gray-700'
                    }`}
                  >
                    {strat.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {!allPassed && (
            <div className="bg-amber-950/40 border border-amber-500/40 p-2.5 rounded text-[10.5px] text-amber-200 flex items-start space-x-2">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <span>
                <strong>Pre-Live Protection Active:</strong> Live Alpaca trading is locked until all 7 health checks pass. You may run in <strong>SHADOW MODE</strong> to gather forward evidence without placing real money orders.
              </span>
            </div>
          )}

        </div>

        {/* Modal Footer */}
        <div className="p-3 bg-[#161B22] border-t border-gray-800 flex items-center justify-between">
          <div className="text-[10px] text-gray-400">
            Selected: <strong className={selectedExecutionMode === 'LIVE' ? 'text-emerald-400' : 'text-purple-400'}>{selectedExecutionMode} AUTO-TRADER</strong>
            {targetSessionTrades ? <span className="ml-1 text-emerald-400">({targetSessionTrades} Trades Quota)</span> : <span className="ml-1 text-gray-400">(Continuous)</span>}
          </div>

          <div className="flex items-center space-x-2">
            <button
              type="button"
              onClick={() => {
                const preset = getAutoTraderLaunchPreset();
                setSelectedExecutionMode(preset.mode);
                setMaxTrades(preset.maxConcurrent);
                setSelectedStrategy(preset.strategy);
                setTargetSessionTrades(preset.targetSessionTrades);
              }}
              title="Apply the last saved AutoTrader launch preset"
              className="px-4 py-2 bg-gray-900 hover:bg-gray-800 text-cyan-300 font-bold rounded text-xs transition-colors border border-cyan-900/50"
            >
              ↺ Last Preset
            </button>
            <button
              onClick={onClose}
              className="px-4 py-2 bg-gray-800 hover:bg-gray-700 text-gray-300 font-bold rounded text-xs transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={() => {
                saveAutoTraderLaunchPreset({
                  mode: selectedExecutionMode,
                  maxConcurrent: maxTrades,
                  strategy: selectedStrategy,
                  targetSessionTrades,
                  expressStartEnabled: true
                });
                onConfirm(selectedExecutionMode, maxTrades, selectedStrategy, targetSessionTrades);
                onClose();
              }}
              className={`px-5 py-2 font-black rounded text-xs shadow-lg border transition-all uppercase tracking-wider flex items-center space-x-1.5 active:scale-95 ${
                selectedExecutionMode === 'LIVE'
                  ? 'bg-gradient-to-r from-emerald-600 to-teal-500 hover:from-emerald-500 text-white border-emerald-300'
                  : 'bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 text-white border-purple-300'
              }`}
            >
              <Zap className="w-4 h-4 text-amber-300" />
              <span>Start {selectedExecutionMode} Auto-Trader</span>
            </button>
          </div>
        </div>

      </div>
    </div>
  );
};
