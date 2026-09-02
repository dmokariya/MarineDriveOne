import React from 'react';
import { EvidenceStackSummary, EvidencePillarItem } from '../../types';
import { CheckCircle2, AlertTriangle, Layers } from 'lucide-react';

interface ConfluenceStackTabProps {
  evidenceSummary: EvidenceStackSummary;
}

export const ConfluenceStackTab: React.FC<ConfluenceStackTabProps> = ({
  evidenceSummary
}) => {
  const pillarsList: [string, EvidencePillarItem][] = Object.entries(evidenceSummary.pillars);

  return (
    <div className="space-y-4">
      {/* 8-Pillar Scoring Stack Summary Card */}
      <div className="bg-[#0B0F19] border border-gray-800 rounded p-4 space-y-3">
        <div className="flex items-center justify-between border-b border-gray-800 pb-3 flex-wrap gap-2">
          <div className="flex items-center space-x-2">
            <Layers className="w-5 h-5 text-amber-400" />
            <div>
              <h4 className="font-bold text-sm uppercase tracking-wider text-white">
                Pillar 5: Institutional 8-Pillar Confluence Engine
              </h4>
              <p className="text-[10.5px] text-gray-400">
                Signals require ≥5 passing pillars and a Confluence Score ≥72 (≥80 during opening/chop) to qualify for auto-execution
              </p>
            </div>
          </div>

          <div className="flex items-center space-x-3">
            <div className="text-right">
              <span className="text-[9.5px] text-gray-400 block">TOTAL SCORE</span>
              <span className={`text-lg font-black font-mono ${evidenceSummary.totalConfluenceScore >= 72 ? 'text-emerald-400' : 'text-amber-400'}`}>
                {evidenceSummary.totalConfluenceScore.toFixed(0)}/100
              </span>
            </div>
            <span className={`px-2.5 py-1 rounded text-xs font-black border ${
              evidenceSummary.finalDecision.includes('EXECUTE')
                ? 'bg-emerald-950 text-emerald-300 border-emerald-500/50'
                : 'bg-rose-950 text-rose-300 border-rose-500/50'
            }`}>
              {evidenceSummary.finalDecision.replace(/_/g, ' ')}
            </span>
          </div>
        </div>

        {/* 8 Pillars Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
          {pillarsList.map(([key, pillar]) => (
            <div
              key={key}
              className={`p-3 rounded border transition-all ${
                pillar.passed
                  ? 'bg-emerald-950/20 border-emerald-500/30'
                  : 'bg-gray-900/40 border-gray-800'
              }`}
            >
              <div className="flex items-center justify-between mb-1">
                <span className="font-bold text-xs text-white">{pillar.name}</span>
                {pillar.passed ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-gray-500" />
                )}
              </div>
              <div className="flex items-center justify-between text-[10px] text-gray-400 mb-1.5 font-mono">
                <span>Max: {pillar.maxScore} pts</span>
                <span className={`font-bold ${pillar.score >= pillar.maxScore * 0.7 ? 'text-emerald-400' : 'text-amber-400'}`}>
                  Score: {pillar.score}
                </span>
              </div>
              <div className="text-[9.5px] font-mono text-cyan-300 mb-1">
                Bias: {pillar.bias}
              </div>
              <p className="text-[10px] text-gray-300 line-clamp-2">
                {pillar.note}
              </p>
            </div>
          ))}
        </div>

        {/* Conflict Arbitration Breakdown */}
        <div className="bg-black/40 p-3 rounded border border-gray-800 space-y-1.5 text-[11px]">
          <div className="flex justify-between items-center">
            <span className="text-gray-400 font-bold uppercase">Conflict Resolution Rationale:</span>
            <span className="text-cyan-300 font-mono font-bold">
              {evidenceSummary.passedPillarsCount} of {evidenceSummary.totalPillarsCount} Pillars Concurring
            </span>
          </div>
          <p className="text-gray-300 leading-relaxed">
            {evidenceSummary.decisionRationale}
          </p>
          {evidenceSummary.conflictReasons.length > 0 && (
            <div className="pt-2 border-t border-gray-800 text-[10px] text-rose-300">
              <span className="font-bold text-rose-400 block mb-0.5">Identified Conflicts:</span>
              <ul className="list-disc list-inside space-y-0.5">
                {evidenceSummary.conflictReasons.map((reason, idx) => (
                  <li key={idx}>{reason}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
