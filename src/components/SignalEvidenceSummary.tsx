import React, { useMemo } from 'react';
import { useCanonicalEvidence } from '../hooks/useCanonicalEvidence.js';
import { isTrustedLearningOutcome } from '../utils/shadowEvidence.js';
import type { LiveTradeSignal } from '../types.js';
export function SignalEvidenceSummary({ signals }: { signals: LiveTradeSignal[] }) {
  const { outcomes: canonicalOutcomes } = useCanonicalEvidence();
  const evidence = useMemo(() => {
    const versions = new Set(signals.map(s=>s.strategyVersion));
    const rows = (canonicalOutcomes ?? []).filter(o=>versions.has(o.strategyVersion) && isTrustedLearningOutcome(o));
    return { n:rows.length, wins:rows.filter(o=>o.result==='WIN').length, manual:rows.filter(o=>o.origin==='MANUAL').length };
  }, [signals, canonicalOutcomes]);
  return <details className="text-[11px] border border-slate-700 rounded p-2 text-slate-300">
    <summary className="cursor-pointer">Badge evidence: model ranking ≠ proven profitability · eligible N={evidence.n}</summary>
    <p>Top Alpha is a scanner rank, not measured excess return. “75%+ WIN” is a model estimate, not a verified win rate.</p>
    <p>Retained eligible outcomes for displayed strategy versions: {evidence.n}; observed wins {evidence.wins}; MANUAL {evidence.manual}. This pooled sample is not a contract-specific forecast. See the journal’s held-out report before claiming improvement.</p>
  </details>;
}
