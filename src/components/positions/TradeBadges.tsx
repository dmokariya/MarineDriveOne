import React from 'react';
import type { ActivePosition } from '../../types';
import type { QuantTradeRecord } from '../../utils/quantMemory';
import { isEntryVerifiedShadowPosition } from '../../utils/shadowEvidence';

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
  const learningEligible = verifiedShadow && originCanLearn(pos.origin, pos.mode) && Boolean(marketRegime);
  return { verifiedShadow, learningEligible, marketRegime };
}

/** Closed trades: `verificationStatus === 'VERIFIED_SHADOW'` is the full entry+exit proof. */
export function deriveClosedTradeBadges(trade: QuantTradeRecord): TradeBadgeModel {
  const verifiedShadow = trade.tradingMode === 'SHADOW' && trade.verificationStatus === 'VERIFIED_SHADOW';
  const marketRegime = normalizeRegime(trade.entryTimeContext?.marketRegime);
  const learningEligible = verifiedShadow && originCanLearn(trade.origin, trade.tradingMode) && Boolean(marketRegime);
  return { verifiedShadow, learningEligible, marketRegime };
}

interface TradeBadgesProps {
  model: TradeBadgeModel;
  className?: string;
}

export const TradeBadges: React.FC<TradeBadgesProps> = ({ model, className = '' }) => {
  const { learningEligible, marketRegime } = model;
  return (
    <div className={`flex items-center flex-wrap gap-1 ${className}`}>
      {learningEligible ? (
        <span
          className="text-[8px] px-1 py-0.2 rounded font-black bg-indigo-950 text-indigo-300 border border-indigo-500/40"
          title="Verified shadow evidence with a known regime and learning-eligible origin. Final eligibility is confirmed when the verified outcome closes."
        >
          Learning: Eligible
        </span>
      ) : (
        <span
          className="text-[8px] px-1 py-0.2 rounded font-bold bg-slate-900 text-slate-400 border border-slate-600/50"
          title="Not feeding trusted learning: needs verified SHADOW entry/exit evidence, a learning-eligible origin (AUTO or MANUAL-shadow), and a known market regime."
        >
          Learning: No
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
