import React from 'react';
import { Activity, HelpCircle, Home, Loader2, Lock, RefreshCw, Scale, Settings } from 'lucide-react';
import { GoogleAuthButton } from './GoogleAuthButton';

interface TerminalHeaderProps {
  tradingMode: 'SHADOW' | 'LIVE';
  /** Connected Alpaca account is PAPER: LIVE-API places paper orders, not real money. */
  brokerIsPaper?: boolean;
  isFetchingQuotes: boolean;
  /** Target mode while a switch is in flight, so the button can show pending feedback. */
  switchingTo?: 'SHADOW' | 'LIVE' | null;
  onChangeTradingMode: (mode: 'SHADOW' | 'LIVE') => void;
  onRefresh: () => void;
  onOpenHelp: () => void;
  onOpenLegal: () => void;
  onOpenSettings: () => void;
  onOpenOperations: () => void;
  onLock: () => void;
  onFeedback?: (msg: string, isError?: boolean) => void;
  onSignOutExplicit?: () => Promise<void> | void;
}

export function TerminalHeader({
  tradingMode,
  brokerIsPaper = false,
  isFetchingQuotes,
  switchingTo = null,
  onChangeTradingMode,
  onRefresh,
  onOpenHelp,
  onOpenLegal,
  onOpenSettings,
  onOpenOperations,
  onLock,
  onFeedback,
  onSignOutExplicit
}: TerminalHeaderProps) {
  // LIVE is available on every viewport: the deliberate two-step ARM LIVE →
  // CONFIRM LIVE flow is the confirmation gate, not the screen size.
  return (
    <header className="bg-[#0B132B] border-b border-[#1E293B] px-3 sm:px-6 py-2.5 sm:py-3 flex flex-wrap items-center justify-between gap-3 shadow-lg">
      <button
        onClick={onRefresh}
        className="flex items-center space-x-2.5 group cursor-pointer text-left focus:outline-none"
        title="Click Logo or Home to Refresh MarineDrive Terminal & Rescan Universe"
      >
        <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-md bg-gradient-to-tr from-cyan-500 via-sky-500 to-emerald-400 flex items-center justify-center text-black font-black text-base shadow-md group-hover:scale-105 transition-transform">
          <Home className="w-5 h-5 text-slate-950" />
        </div>
        <div>
          <h1 className="text-xs sm:text-sm font-black text-white uppercase tracking-wider flex items-center space-x-2 group-hover:text-cyan-300 transition-colors">
            <span>MarineDrive Terminal</span>
            <span className="text-[9px] bg-cyan-500/10 text-cyan-300/80 border border-cyan-500/25 px-1.5 py-0.5 rounded font-black">v1.0 PRO</span>
          </h1>
          <p className="text-[9.5px] text-slate-400 hidden sm:block">US Equities &amp; Options Autonomous Execution • Alpaca Paper &amp; Live API</p>
        </div>
      </button>

      <div className="flex flex-wrap items-center gap-2 sm:gap-3 text-xs">
        <div className="flex items-center bg-[#070D18] p-1 rounded-lg border-2 border-[#1E293B] shadow-inner">
          <button
            type="button"
            onClick={() => onChangeTradingMode('SHADOW')}
            disabled={switchingTo !== null}
            aria-busy={switchingTo === 'SHADOW'}
            className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-md font-black text-xs uppercase tracking-wider transition-all disabled:cursor-not-allowed disabled:opacity-60 ${tradingMode === 'SHADOW' ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/40' : 'text-slate-400 hover:text-slate-200'}`}
            title="Shadow Paper Trading: Real US market quotes, simulated risk-free execution"
          >
            {switchingTo === 'SHADOW'
              ? <Loader2 className="w-3 h-3 shrink-0 animate-spin" />
              : <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />}
            <span>{switchingTo === 'SHADOW' ? 'SWITCHING…' : '🟢 SHADOW (SANDBOX)'}</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeTradingMode('LIVE')}
            disabled={switchingTo !== null}
            aria-busy={switchingTo === 'LIVE'}
            className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-md font-black text-xs uppercase tracking-wider transition-all disabled:cursor-not-allowed disabled:opacity-40 ${tradingMode === 'LIVE' ? 'bg-rose-600 text-white shadow-lg ring-2 ring-rose-400 animate-pulse' : 'text-slate-400 hover:text-slate-200'}`}
            title={brokerIsPaper
              ? 'LIVE-API on a PAPER account: orders route to the Alpaca paper host (no real capital).'
              : 'Live Real Trading: requires ARM LIVE → CONFIRM LIVE, then dispatches real orders to your authenticated Alpaca account'}
          >
            {switchingTo === 'LIVE'
              ? <Loader2 className="w-3 h-3 shrink-0 animate-spin" />
              : <span className="w-2 h-2 rounded-full bg-rose-200 shrink-0" />}
            <span>{switchingTo === 'LIVE' ? 'SWITCHING…' : (brokerIsPaper ? '🟠 LIVE-API (PAPER)' : '🔴 LIVE ALPACA')}</span>
          </button>
        </div>

        <button id="btn-universal-refresh" onClick={onRefresh} disabled={isFetchingQuotes} className="flex items-center space-x-1.5 bg-gradient-to-r from-cyan-600 to-teal-600 hover:from-cyan-500 hover:to-teal-500 disabled:opacity-50 text-white font-bold px-3 py-1.5 rounded text-[10.5px] sm:text-[11px] shadow border border-cyan-400/40 transition-all uppercase tracking-wider active:scale-95 shrink-0" title="Universal Refresh: Synchronize live Alpaca market quotes and rescan the complete quant universe">
          <RefreshCw className={`w-3.5 h-3.5 ${isFetchingQuotes ? 'animate-spin' : ''}`} />
          <span className="hidden sm:inline">UNIVERSAL REFRESH</span><span className="sm:hidden">REFRESH</span>
        </button>

        {/* Home Screen Google Cloud Persistence Sign-In / Account Status */}
        <GoogleAuthButton onFeedback={onFeedback} onSignOutExplicit={onSignOutExplicit} />

        <button onClick={onOpenHelp} className="flex items-center space-x-1.5 bg-slate-800/50 hover:bg-slate-700/60 text-slate-300 font-bold px-2.5 sm:px-3 py-1.5 rounded text-[10.5px] sm:text-[11px] border border-slate-700/60 transition-colors uppercase tracking-wider active:scale-95 shrink-0" title="System Help & Knowledge">
          <HelpCircle className="w-3.5 h-3.5 text-blue-400/80" /><span className="hidden sm:inline">ℹ️ HELP</span>
        </button>
        <button onClick={onOpenLegal} className="flex items-center space-x-1.5 bg-slate-800/50 hover:bg-slate-700/60 text-slate-300 font-bold px-2.5 sm:px-3 py-1.5 rounded text-[10.5px] sm:text-[11px] border border-slate-700/60 transition-colors uppercase tracking-wider active:scale-95 shrink-0" title="Legal Disclaimers, Licensing Terms, SEBI Mandate & Privacy">
          <Scale className="w-3.5 h-3.5 text-slate-400" /><span className="hidden sm:inline">⚖️ LEGAL</span>
        </button>
        <button onClick={onLock} className="flex items-center space-x-1.5 bg-rose-950/40 hover:bg-rose-900/50 text-rose-300 font-bold px-2.5 sm:px-3 py-1.5 rounded text-[10.5px] sm:text-[11px] border border-rose-800/50 transition-colors uppercase tracking-wider active:scale-95 shrink-0" title="Lock Terminal Security Gate">
          <Lock className="w-3.5 h-3.5 text-rose-400" /><span className="hidden sm:inline">LOCK</span>
        </button>
        <button onClick={onOpenOperations} className="flex items-center space-x-1.5 bg-slate-800/50 hover:bg-slate-700/60 text-slate-300 font-bold px-2.5 sm:px-3 py-1.5 rounded text-[10.5px] sm:text-[11px] border border-slate-700/60 transition-colors uppercase tracking-wider active:scale-95 shrink-0" title="Operations Center: AutoTrader continuity, Alpaca connection, feed, learning, alerts and persistence">
          <Activity className="w-3.5 h-3.5 text-cyan-400/80" /><span className="hidden sm:inline">OPS</span>
        </button>
        <button onClick={onOpenSettings} className="flex items-center space-x-1.5 bg-slate-800/50 hover:bg-slate-700/60 text-slate-300 font-bold px-2.5 sm:px-3 py-1.5 rounded text-[10.5px] sm:text-[11px] border border-slate-700/60 transition-colors uppercase tracking-wider active:scale-95 shrink-0" title="Terminal Settings: runtime UI, diagnostics, Shadow, quote, learning and session preferences">
          <Settings className="w-3.5 h-3.5 text-slate-400" /><span className="hidden sm:inline">SETTINGS</span>
        </button>
      </div>
    </header>
  );
}
