import React, { useMemo } from 'react';
import type { QuantTradeRecord } from '../utils/quantMemory.js';
import { useCanonicalEvidence } from '../hooks/useCanonicalEvidence.js';
import { auditLearning, evaluatePredictionHoldout } from '../utils/learningAudit.js';

export function LearningAuditPanel({ journal }: { journal: QuantTradeRecord[] }) {
  const { outcomes: canonicalOutcomes } = useCanonicalEvidence();
  const { audit, report } = useMemo(() => {
    const outcomes = canonicalOutcomes ?? [];
    return { audit: auditLearning(journal, outcomes), report: evaluatePredictionHoldout(journal, outcomes) };
  }, [journal, canonicalOutcomes]);
  return <details className="border border-slate-700 rounded p-3 text-xs" open>
    <summary className="cursor-pointer font-bold">Learning intake & prediction evidence</summary>
    <p className="mt-2">Journal {audit.journal} → outcomes {audit.outcomes} → eligible {audit.eligible} (AUTO {audit.auto}, MANUAL {audit.manual}); excluded {audit.excluded}.</p>
    <p>Missing outcome {audit.missingEvidence.length}; missing journal {audit.missingJournal.length}; duplicate IDs {audit.duplicates}. {audit.scope}.</p>
    <details className="mt-2"><summary>Record IDs requiring reconciliation (first 20)</summary>
      <p className="break-all">Missing outcome: {audit.missingEvidence.slice(0,20).join(', ') || 'None'}</p>
      <p className="break-all">Missing journal: {audit.missingJournal.slice(0,20).join(', ') || 'None'}</p>
    </details>
    <p className="mt-2 text-amber-300">{report.status}</p>
    <p>Training {report.training}; held-out {report.holdout}; missing entry predictions {report.missingPredictions}.</p>
    <p>Brier (lower is better): model {report.modelBrier?.toFixed(3) ?? 'N/A'}, frozen baseline {report.baselineBrier?.toFixed(3) ?? 'N/A'}; calibration gap {report.calibrationError?.toFixed(3) ?? 'N/A'}.</p>
    <p className="text-slate-400">{report.caution}</p>
  </details>;
}
