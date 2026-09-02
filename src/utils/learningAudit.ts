import type { QuantTradeRecord } from './quantMemory.js';
import type { EmpiricalTradeOutcome } from './probabilityCalibrator.js';
import { isTrustedLearningOutcome } from './shadowEvidence.js';

export function auditLearning(journal: QuantTradeRecord[], outcomes: EmpiricalTradeOutcome[]) {
  const records = new Map(journal.slice(0, 5000).map(t => [t.id, t]));
  const evidence = new Map(outcomes.slice(0, 5000).map(t => [t.id, t]));
  const trusted = [...evidence.values()].filter(isTrustedLearningOutcome);
  return {
    journal: records.size, outcomes: evidence.size, eligible: trusted.length,
    manual: trusted.filter(t => t.origin === 'MANUAL').length,
    auto: trusted.filter(t => t.origin === 'AUTO').length,
    missingEvidence: [...records.keys()].filter(id => !evidence.has(id)),
    missingJournal: [...evidence.keys()].filter(id => !records.has(id)),
    excluded: evidence.size - trusted.length,
    duplicates: journal.length - records.size + outcomes.length - evidence.size,
    scope: 'Browser retained records (up to 5,000 per dataset); not proof of cloud durability'
  };
}

/** Chronological evaluation only; never changes strategy, size or live promotion. */
export function evaluatePredictionHoldout(journal: QuantTradeRecord[], outcomes: EmpiricalTradeOutcome[]) {
  const byId = new Map(journal.slice(0, 5000).map(t => [t.id, t]));
  const eligible = [...new Map(outcomes.slice(0, 5000).map(t => [t.id, t])).values()]
    .filter(isTrustedLearningOutcome).filter(o => {
      const j = byId.get(o.id);
      return j && Number.isFinite(j.winProbabilityPctAtEntry) && j.winProbabilityPctAtEntry >= 0 && j.winProbabilityPctAtEntry <= 100 &&
        !!j.predictionVersion && Number(j.predictionCapturedAtMs) > 0 && Number(j.predictionCapturedAtMs) < o.timestampMs;
    }).sort((a,b) => a.timestampMs - b.timestampMs);
  const boundary = eligible[Math.floor(eligible.length * 0.7)]?.timestampMs || 0;
  const train = eligible.filter(o => o.timestampMs < boundary);
  // Purge trades opened before the frozen baseline existed (overlapping holds).
  const holdout = eligible.filter(o => Number(byId.get(o.id)?.predictionCapturedAtMs) >= boundary);
  const baseline = train.length ? train.filter(o => o.result === 'WIN').length / train.length : 0.5;
  const rows = holdout.map(o => {
    const p = byId.get(o.id)!.winProbabilityPctAtEntry / 100;
    const y = o.result === 'WIN' ? 1 : 0;
    return { p, y, model: (p-y)**2, baseline: (baseline-y)**2 };
  });
  const mean = (values: number[]) => values.reduce((a,b) => a+b,0) / (values.length || 1);
  const modelBrier = rows.length ? mean(rows.map(r => r.model)) : null;
  const baselineBrier = rows.length ? mean(rows.map(r => r.baseline)) : null;
  const diff = rows.map(r => r.baseline-r.model);
  const improvement = mean(diff);
  const se = diff.length > 1 ? Math.sqrt(diff.reduce((s,d)=>s+(d-improvement)**2,0)/(diff.length-1)/diff.length) : Infinity;
  const versions = new Set(eligible.map(o => byId.get(o.id)!.predictionVersion));
  return { training: train.length, holdout: holdout.length, missingPredictions: outcomes.filter(isTrustedLearningOutcome).length-eligible.length,
    modelBrier, baselineBrier, baseline, boundary,
    calibrationError: rows.length ? Math.abs(mean(rows.map(r=>r.p))-mean(rows.map(r=>r.y))) : null,
    status: train.length < 30 || holdout.length < 30 ? 'INSUFFICIENT HELD-OUT EVIDENCE' :
      versions.size !== 1 ? 'MIXED MODEL VERSIONS — GROUP BEFORE COMPARISON' :
      improvement-1.96*se > 0 ? 'LOWER BRIER IN THIS HOLDOUT — NOT LIVE APPROVAL' : 'NO CLEAR IMPROVEMENT OVER FROZEN BASELINE',
    caution: 'Retrospective chronological check; overlapping market exposures are correlated. Confirm prospectively before claiming an edge.' };
}
