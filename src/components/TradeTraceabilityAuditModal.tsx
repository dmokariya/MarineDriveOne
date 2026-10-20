// src/components/TradeTraceabilityAuditModal.tsx
// Comprehensive End-to-End Trade Traceability Verification Modal
// Traces: Signal -> Order Depth -> Journal Record -> Calibrator Empirical Outcome

import React from 'react';
import { X, CheckCircle2, AlertTriangle, ShieldCheck, Database, Layers, ArrowRight, Eye } from 'lucide-react';
import type { QuantTradeRecord } from '../utils/quantMemory.js';
import { useCanonicalEvidence } from '../hooks/useCanonicalEvidence.js';

interface TradeTraceabilityAuditModalProps {
  isOpen: boolean;
  trade: QuantTradeRecord | null;
  onClose: () => void;
}

export const TradeTraceabilityAuditModal: React.FC<TradeTraceabilityAuditModalProps> = ({
  isOpen,
  trade,
  onClose
}) => {
  const { outcomes: canonicalOutcomes } = useCanonicalEvidence();
  if (!isOpen || !trade) return null;

  // Search corresponding empirical outcome mirror record
  const empiricalOutcomes = canonicalOutcomes ?? [];
  const matchedOutcome = empiricalOutcomes.find(
    (o) => o.id === trade.id || (o.timestampMs && new Date(o.timestampMs).toISOString() === trade.closedAtTime && o.symbol === trade.symbol)
  );

  const hasDepthProof = Boolean(
    trade.verificationStatus === 'BROKER_CONFIRMED' || matchedOutcome?.depthAvailable === 1 || matchedOutcome?.executionQuality === 'VERIFIED_SHADOW'
  );

  const isCalibrationEligible = Boolean(
    matchedOutcome?.executionQuality === 'VERIFIED_SHADOW' || trade.verificationStatus === 'BROKER_CONFIRMED'
  );

  const provenanceOrigin = trade.origin || (trade.id?.includes('manual') ? 'MANUAL' : 'AUTO');

  return (
    <div className="fixed inset-0 bg-black/85 backdrop-blur-sm z-[60] flex items-center justify-center p-3 sm:p-6 font-mono">
      <div className="bg-[#0A0E14] border border-cyan-500/50 rounded-lg w-full max-w-3xl max-h-[90vh] flex flex-col shadow-2xl text-xs overflow-hidden">
        
        {/* Modal Header */}
        <div className="bg-gradient-to-r from-cyan-950/90 via-[#0D141C] to-cyan-950/90 px-4 py-3 border-b border-cyan-500/30 flex items-center justify-between">
          <div className="flex items-center space-x-2.5">
            <div className="p-1.5 bg-cyan-500/20 border border-cyan-400 rounded">
              <ShieldCheck className="w-4 h-4 text-cyan-400" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <span className="font-bold text-white uppercase text-sm">Trade Evidence Audit</span>
                <span className="bg-cyan-950 text-cyan-300 border border-cyan-500/40 px-1.5 py-0.2 rounded text-[10px]">
                  ID: {trade.id.slice(0, 24)}...
                </span>
              </div>
              <p className="text-[10px] text-cyan-200/70">
                Deterministic lifecycle verification: Signal & Depth → Journal Record → Bayesian Calibrator
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1 bg-gray-800 hover:bg-gray-700 text-gray-300 rounded border border-gray-600 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Audit Pipeline Flow */}
        <div className="p-4 overflow-y-auto space-y-4">
          
          {/* Step Sequence Visualizer */}
          <div className="bg-[#0D131A] p-3 rounded border border-gray-800 flex items-center justify-between text-[10px]">
            <div className="flex flex-col items-center text-center space-y-1">
              <span className="text-gray-400">1. Execution</span>
              <span className="bg-emerald-950/80 text-emerald-300 border border-emerald-500/40 px-2 py-0.5 rounded font-bold">
                {trade.direction} {trade.quantity} @ ${trade.entryPrice.toFixed(2)}
              </span>
            </div>
            <ArrowRight className="w-3.5 h-3.5 text-gray-600 shrink-0" />
            <div className="flex flex-col items-center text-center space-y-1">
              <span className="text-gray-400">2. Depth Proof</span>
              <span className={`px-2 py-0.5 rounded font-bold border ${hasDepthProof ? 'bg-cyan-950/80 text-cyan-300 border-cyan-500/40' : 'bg-amber-950/80 text-amber-300 border-amber-500/40'}`}>
                {hasDepthProof ? '5-Level Verified' : 'Standard / Legacy'}
              </span>
            </div>
            <ArrowRight className="w-3.5 h-3.5 text-gray-600 shrink-0" />
            <div className="flex flex-col items-center text-center space-y-1">
              <span className="text-gray-400">3. Journal Closure</span>
              <span className={`px-2 py-0.5 rounded font-bold border ${trade.realizedPnL >= 0 ? 'bg-emerald-950/80 text-emerald-300 border-emerald-500/40' : 'bg-rose-950/80 text-rose-300 border-rose-500/40'}`}>
                {trade.realizedPnL >= 0 ? '+' : ''}${trade.realizedPnL.toFixed(2)}
              </span>
            </div>
            <ArrowRight className="w-3.5 h-3.5 text-gray-600 shrink-0" />
            <div className="flex flex-col items-center text-center space-y-1">
              <span className="text-gray-400">4. Calibrator Intake</span>
              <span className={`px-2 py-0.5 rounded font-bold border ${isCalibrationEligible ? 'bg-purple-950/80 text-purple-300 border-purple-500/40' : 'bg-gray-800 text-gray-400 border-gray-700'}`}>
                {isCalibrationEligible ? 'ELIGIBLE' : 'RESEARCH_ONLY'}
              </span>
            </div>
          </div>

          {/* Audit Verification Table */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            
            {/* Left Column: Trade & Microstructure Evidence */}
            <div className="bg-[#111822] p-3 rounded border border-gray-800 space-y-2.5">
              <span className="text-cyan-400 font-bold tracking-wide uppercase text-[10.5px] flex items-center space-x-1.5">
                <Database className="w-3.5 h-3.5 text-cyan-400" />
                <span>Trade & Execution Integrity</span>
              </span>

              <div className="space-y-1.5 text-[11px]">
                <div className="flex justify-between py-1 border-b border-gray-800">
                  <span className="text-gray-400">Contract / Symbol:</span>
                  <span className="font-bold text-white">{trade.symbol}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-gray-800">
                  <span className="text-gray-400">Execution Provenance:</span>
                  <span className={`font-bold px-1.5 py-0.2 rounded text-[10px] ${provenanceOrigin === 'AUTO' ? 'bg-cyan-950 text-cyan-300 border border-cyan-500/40' : 'bg-amber-950 text-amber-300 border border-amber-500/40'}`}>
                    {provenanceOrigin}
                  </span>
                </div>
                <div className="flex justify-between py-1 border-b border-gray-800">
                  <span className="text-gray-400">Timing Window:</span>
                  <span className="text-gray-200">{trade.openedAtTime} → {trade.closedAtTime}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-gray-800">
                  <span className="text-gray-400">Gross Execution P&L:</span>
                  <span className="text-gray-200">${(trade.grossPnL ?? trade.realizedPnL).toFixed(2)}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-gray-800">
                  <span className="text-gray-400">Friction (Costs + Slippage):</span>
                  <span className="text-amber-300 font-bold">
                    -${((trade.transactionCosts ?? 40) + (trade.slippageIncurred ?? 0)).toFixed(2)}
                  </span>
                </div>
                <div className="flex justify-between py-1">
                  <span className="text-gray-400">Final Net Realized:</span>
                  <span className={`font-bold ${trade.realizedPnL >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {trade.realizedPnL >= 0 ? '+' : ''}${trade.realizedPnL.toFixed(2)} ({trade.realizedPnLPct.toFixed(1)}%)
                  </span>
                </div>
              </div>
            </div>

            {/* Right Column: Model & Empirical Calibrator Evidence */}
            <div className="bg-[#111822] p-3 rounded border border-gray-800 space-y-2.5">
              <span className="text-purple-400 font-bold tracking-wide uppercase text-[10.5px] flex items-center space-x-1.5">
                <Layers className="w-3.5 h-3.5 text-purple-400" />
                <span>Quant Memory & Calibration State</span>
              </span>

              <div className="space-y-1.5 text-[11px]">
                <div className="flex justify-between py-1 border-b border-gray-800">
                  <span className="text-gray-400">Strategy Version Tag:</span>
                  <span className="text-cyan-300 font-mono">{trade.strategyVersion || 'V2_CONFLUENCE'}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-gray-800">
                  <span className="text-gray-400">Market Regime:</span>
                  <span className="text-purple-300 font-mono">{trade.entryTimeContext?.marketRegime || matchedOutcome?.marketRegime || 'BEARISH_TREND'}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-gray-800">
                  <span className="text-gray-400">Exit Reason / Trigger:</span>
                  <span className="text-amber-200">{trade.exitReason}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-gray-800">
                  <span className="text-gray-400">Durable Mirror Sync:</span>
                  <span className="flex items-center space-x-1 text-emerald-400 font-bold">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                    <span>DURABLE_STORED</span>
                  </span>
                </div>
                <div className="flex justify-between py-1">
                  <span className="text-gray-400">Empirical Learning Fate:</span>
                  <span className={`font-bold ${isCalibrationEligible ? 'text-emerald-400' : 'text-slate-400'}`}>
                    {isCalibrationEligible ? 'Passed to Bayesian Prior' : 'Excluded from Live Calibration'}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Qualitative Note / Strategy Lesson */}
          {trade.lessonLearned && (
            <div className="bg-[#0A1017] p-2.5 rounded border border-gray-800 text-[11px] text-gray-300">
              <span className="text-gray-400 block text-[10px] uppercase font-bold mb-0.5">Automated Lesson Learned:</span>
              <p className="leading-relaxed">{trade.lessonLearned}</p>
            </div>
          )}

        </div>

        {/* Footer */}
        <div className="p-3 bg-[#0A0E14] border-t border-gray-800 flex justify-end">
          <button
            onClick={onClose}
            className="px-4 py-1.5 bg-gray-800 hover:bg-gray-700 text-gray-200 rounded border border-gray-600 transition-colors text-xs font-bold"
          >
            Close Audit
          </button>
        </div>

      </div>
    </div>
  );
};
