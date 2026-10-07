import React from 'react';
import type { ActivePosition } from '../../types';
import type { QuantTradeRecord } from '../../utils/quantMemory';
import { isEntryVerifiedShadowPosition, isTrustedLearningOutcome } from '../../utils/shadowEvidence';
import type { EmpiricalTradeOutcome } from '../../utils/probabilityCalibrator';
import { isAfterLearningEpoch } from '../../utils/learningEpoch';

/**
 * Presentational provenance badges for trade rows. These surface the evidence
 * markers that already exist on the records (verified shadow, learning
 * eligibility, market regime) so the operator can see whether learning is
 * actually being fed. Rendering only; never changes trading, ranking or
 * learning eligibility.
 */
export interface TradeBadgeModel {
  verifiedShadow: boolean;
  learningEligible: boolean;
  learningStatus: 'PENDING' | 'ELIGIBLE' | 'EXCLUDED' | 'UNKNOWN';
  learningReason: string;
  marketRegime?: string;
}

const REGIME_STYLE: Record<string, string> = {
  BULLISH_TREND: 'bg-emerald-950/70 text-emerald-300 border-emerald-500/30',
  BEARISH_TREND: 'bg-rose-950/70 text-rose-300 border-rose-500/30',
  CHOPPY_SIDEWAYS: 'bg-slate-800/70 text-slate-300 border-slate-500/30',
  HIGH_VOLATILITY: 'bg-amber-950/70 text-amber-300 border-amber-500/30'
};

function normalizeRegime(regime?: string | null): string | undefined {
  if (!regime) return undefined;
  const value = String(regime).toUpperCase();
  return value === 'UNKNOWN' || value === '' ? undefined : value;
}

// Mirrors the origin rule in isTrustedLearningOutcome: AUTO, or MANUAL while SHADOW.
function originCanLearn(origin: string | undefined, mode?: string): boolean {
  if (origin === 'AUTO') return true;
  return origin === 'MANUAL' && mode === 'SHADOW';
}

/** Open positions: entry evidence only (exit proof cannot exist until closure). */
export function deriveActivePositionBadges(pos: ActivePosition, nowMs = Date.now()): TradeBadgeModel {
  const verifiedShadow = pos.mode === 'SHADOW' && isEntryVerifiedShadowPosition(pos, nowMs);
  const marketRegime = normalizeRegime(pos.entryTimeContext?.marketRegime);
  const pending = verifiedShadow && originCanLearn(pos.origin, pos.mode) && Boolean(marketRegime);
  return { verifiedShadow, learningEligible: false, marketRegime,
    learningStatus: pending ? 'PENDING' : 'EXCLUDED',
    learningReason: pending ? 'Entry verified — learning pending closure.' : 'Entry evidence, origin, or regime is incomplete.' };
}

/** Closed trades: `verificationStatus === 'VERIFIED_SHADOW'` is the full entry+exit proof. */
export function deriveClosedTradeBadges(trade: QuantTradeRecord, outcome?: EmpiricalTradeOutcome): TradeBadgeModel {
  const verifiedShadow = trade.tradingMode === 'SHADOW' && trade.verificationStatus === 'VERIFIED_SHADOW';
  const marketRegime = normalizeRegime(trade.entryTimeContext?.marketRegime);
  const matched = outcome?.id === trade.id ? outcome : undefined;
  const learningEligible = Boolean(matched && isTrustedLearningOutcome(matched));
  let learningReason = 'Canonical outcome unavailable; eligibility is unknown.';
  if (matched) {
    learningReason = learningEligible ? 'Canonical trusted-outcome gate accepted this record.'
      : !isAfterLearningEpoch(matched.timestampMs) ? 'Pre-epoch evidence is excluded.'
      : (matched as { book?: string }).book === 'LITE' ? 'LITE evidence is research only.'
      : matched.executionQuality?.includes('OFF_HOURS') ? 'Off-hours evidence is excluded.'
      : matched.marketRegime === 'UNKNOWN' ? 'Entry regime is unknown.'
      : !originCanLearn(matched.origin, matched.tradingMode) ? 'Trade origin is excluded.'
      : 'Canonical execution/proof gate rejected this outcome.';
  }
  return { verifiedShadow, learningEligible, marketRegime,
    learningStatus: !matched ? 'UNKNOWN' : learningEligible ? 'ELIGIBLE' : 'EXCLUDED', learningReason };
}

interface TradeBadgesProps {
  model: TradeBadgeModel;
  className?: string;
}

export const TradeBadges: React.FC<TradeBadgesProps> = ({ model, className = '' }) => {
  const { learningEligible, learningStatus, learningReason, marketRegime } = model;
  return (
    <div className={`flex items-center flex-wrap gap-1 ${className}`}>
      {learningEligible ? (
        <span
          className="text-[8px] px-1 py-0.2 rounded font-black bg-indigo-950 text-indigo-300 border border-indigo-500/40"
          title={learningReason}
        >
          Learning: Eligible
        </span>
      ) : (
        <span
          className="text-[8px] px-1 py-0.2 rounded font-bold bg-slate-900 text-slate-400 border border-slate-600/50"
          title={learningReason}
        >
          {learningStatus === 'PENDING' ? 'Entry verified — learning pending closure' : learningStatus === 'UNKNOWN' ? 'Learning: Unknown' : 'Learning: No'}
        </span>
      )}
      {marketRegime && (
        <span
          className={`text-[8px] px-1 py-0.2 rounded font-bold border ${REGIME_STYLE[marketRegime] || 'bg-gray-800 text-gray-300 border-gray-600/40'}`}
          title="Market regime captured at entry"
        >
          {marketRegime}
        </span>
      )}
    </div>
  );
};
