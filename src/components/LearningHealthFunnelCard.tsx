import React, { useMemo } from 'react';
import {
  Activity,
  CheckCircle2,
  Filter,
  Eye,
  Play,
  Layers,
  ShieldCheck,
  Ban,
  ArrowRight
} from 'lucide-react';
import { InfoTooltip } from './InfoTooltip';
import { shadowLifecycleTracker, type LearningHealthFunnel } from '../utils/shadowLifecycleTracker';
import { useCanonicalEvidence } from '../hooks/useCanonicalEvidence';
import type { ActivePosition } from '../types';

interface LearningHealthFunnelCardProps {
  openPositions?: ActivePosition[];
  rejectedTradeCount?: number;
  shadowOrderCount?: number;
}

export const LearningHealthFunnelCard: React.FC<LearningHealthFunnelCardProps> = ({
  openPositions = [],
  rejectedTradeCount = 0,
  shadowOrderCount = 0
}) => {
  const { outcomes: canonicalOutcomes } = useCanonicalEvidence();
  const lifecycleSummary = useMemo(() => {
    return shadowLifecycleTracker.evaluateSummary(
      openPositions,
      canonicalOutcomes ?? [],
      rejectedTradeCount,
      shadowOrderCount
    );
  }, [openPositions, rejectedTradeCount, shadowOrderCount, canonicalOutcomes]);

  const funnel: LearningHealthFunnel = lifecycleSummary.funnel;

  const stages = [
    {
      id: 'observed',
      label: '1. Observed',
      count: funnel.observed,
      desc: 'Total candidate signals evaluated',
      color: 'border-slate-700 bg-slate-900/80 text-slate-300',
      badgeColor: 'bg-slate-800 text-slate-200',
      icon: <Eye size={14} className="text-slate-400" />
    },
    {
      id: 'executed',
      label: '2. Executed',
      count: funnel.executed,
      desc: 'Shadow/live order placements registered',
      color: 'border-blue-900/60 bg-blue-950/30 text-blue-300',
      badgeColor: 'bg-blue-900/60 text-blue-200',
      icon: <Play size={14} className="text-blue-400" />
    },
    {
      id: 'open',
      label: '3. Open',
      count: funnel.open,
      desc: 'Active positions monitored intraday',
      color: 'border-amber-900/60 bg-amber-950/30 text-amber-300',
      badgeColor: 'bg-amber-900/60 text-amber-200',
      icon: <Activity size={14} className="text-amber-400" />
    },
    {
      id: 'closed',
      label: '4. Closed',
      count: funnel.closed,
      desc: 'Exited positions with recorded outcome',
      color: 'border-cyan-900/60 bg-cyan-950/30 text-cyan-300',
      badgeColor: 'bg-cyan-900/60 text-cyan-200',
      icon: <Layers size={14} className="text-cyan-400" />
    },
    {
      id: 'verified',
      label: '5. Verified',
      count: funnel.verified,
      desc: 'Closed trades with verified quote & depth proof',
      color: 'border-emerald-900/60 bg-emerald-950/30 text-emerald-300',
      badgeColor: 'bg-emerald-900/60 text-emerald-200',
      icon: <ShieldCheck size={14} className="text-emerald-400" />
    },
    {
      id: 'calibrationEligible',
      label: '6. Eligible',
      count: funnel.calibrationEligible,
      desc: 'Verified AUTO + manual Shadow outcomes entering learning',
      color: 'border-green-800/80 bg-green-950/40 text-green-300',
      badgeColor: 'bg-green-800/60 text-green-200 font-black',
      icon: <CheckCircle2 size={14} className="text-green-400" />
    },
    {
      id: 'excluded',
      label: '7. Excluded',
      count: funnel.excluded,
      desc: 'Filtered for evidence integrity (off-hours/unverified; manual Shadow accepted)',
      color: 'border-rose-900/60 bg-rose-950/30 text-rose-300',
      badgeColor: 'bg-rose-900/60 text-rose-200',
      icon: <Ban size={14} className="text-rose-400" />
    }
  ];

  const exclusionEntries = Object.entries(funnel.exclusionBreakdown).filter(([_, c]) => c > 0);

  return (
    <div className="p-4 bg-slate-950/60 border border-slate-800 rounded-xl space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center space-x-2">
          <Activity size={16} className="text-cyan-400" />
          <h3 className="text-xs font-black text-slate-200 uppercase tracking-wider">
            7-Stage Learning Health Funnel
          </h3>
        </div>
        <div className="flex items-center space-x-2">
          <span className="text-[10px] text-slate-400 font-mono">
            Integrity: {funnel.closed > 0 ? ((funnel.calibrationEligible / funnel.closed) * 100).toFixed(0) : 0}% Eligible
          </span>
          <InfoTooltip
            title="Learning Health Funnel"
            content="Observed → Executed → Open → Closed → Verified → Calibration Eligible → Excluded. Verified manual Shadow and AUTO outcomes contribute to learning with origin preserved. Combined learning is not proof of autonomous performance. Unverified/off-hours outcomes remain excluded."
            actionRecommendation="Allow Shadow autotrader to run during market hours to populate all 7 stages naturally."
          />
        </div>
      </div>

      {/* Funnel Pipeline Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
        {stages.map((stage, idx) => (
          <div
            key={stage.id}
            className={`p-2.5 rounded-lg border flex flex-col justify-between space-y-2 relative ${stage.color}`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-black uppercase tracking-wider">{stage.label}</span>
              {stage.icon}
            </div>
            <div className="text-lg font-black font-mono">
              {stage.count}
            </div>
            <p className="text-[9px] text-slate-400 leading-tight">
              {stage.desc}
            </p>
            {idx < stages.length - 1 && (
              <div className="hidden lg:block absolute -right-2 top-1/2 -translate-y-1/2 z-10 text-slate-600">
                <ArrowRight size={10} />
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Exclusions Breakdown Details */}
      {exclusionEntries.length > 0 && (
        <div className="p-3 bg-slate-900/90 border border-slate-800 rounded-lg space-y-2 text-xs">
          <div className="flex items-center space-x-1.5 text-slate-400 text-[11px] font-semibold">
            <Filter size={12} className="text-amber-400" />
            <span>Active Exclusion Categorization ({funnel.excluded} records held out from autonomous training):</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {exclusionEntries.map(([reason, count]) => (
              <span
                key={reason}
                className="px-2 py-0.5 rounded bg-rose-950/40 text-rose-300 border border-rose-800/40 text-[10px] font-mono font-medium"
              >
                {reason}: <strong className="font-black text-rose-200">{count}</strong>
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
