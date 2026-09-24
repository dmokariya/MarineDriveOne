// src/utils/exitEfficiencyAnalysis.ts
// READ-ONLY exit-quality measurement (Phase 2): how much favourable excursion
// (MFE) survives to realised P&L, and what an idealised trailing exit could have
// captured. Pure and deterministic. Never touches live/shadow exits.
//
// HONESTY: the stored evidence keeps MFE/MAE but NOT the intrabar path order, so
// `trailingUpperBound` is an OPTIMISTIC ceiling (it assumes a perfect trail from
// the peak). Treat it as "money that was available", not "money we would have made".

export interface ExitOutcome {
  netPnlUSD: number;
  grossPnlUSD: number;
  mfeUsd: number | null;
  mfePct: number | null;
  maePct: number | null;
  instrumentType: string;
}

export interface MfeCaptureReport {
  n: number;
  mfePositive: number;
  gaveBack: number;
  kept: number;
  gaveBackPct: number;
  avgCapturePct: number | null;
  totalMfeUSD: number;
  totalRealizedGrossUSD: number;
  totalLeftOnTableUSD: number;
}

export interface PolicyEstimate {
  policy: string;
  totalNetUSD: number;
  deltaVsActualUSD: number;
  avgNetUSD: number;
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

export function mfeCaptureReport(records: readonly ExitOutcome[]): MfeCaptureReport {
  let mfePositive = 0, gaveBack = 0, kept = 0;
  let captureSum = 0, captureN = 0;
  let totalMfe = 0, totalGross = 0, leftOnTable = 0;
  for (const r of records) {
    const net = num(r.netPnlUSD);
    const gross = num(r.grossPnlUSD);
    const mfeUsd = r.mfeUsd !== null ? num(r.mfeUsd) : 0;
    const mfePct = r.mfePct !== null ? num(r.mfePct) : 0;
    totalGross += gross;
    if (mfePct >= 1.0) {
      mfePositive += 1;
      if (net <= 0) gaveBack += 1; else kept += 1;
    }
    if (mfeUsd > 0) {
      totalMfe += mfeUsd;
      leftOnTable += Math.max(0, mfeUsd - gross);
      captureSum += Math.max(0, Math.min(1, gross / mfeUsd));
      captureN += 1;
    }
  }
  return {
    n: records.length,
    mfePositive,
    gaveBack,
    kept,
    gaveBackPct: mfePositive ? +((100 * gaveBack) / mfePositive).toFixed(1) : 0,
    avgCapturePct: captureN ? +((100 * captureSum) / captureN).toFixed(1) : null,
    totalMfeUSD: +totalMfe.toFixed(2),
    totalRealizedGrossUSD: +totalGross.toFixed(2),
    totalLeftOnTableUSD: +leftOnTable.toFixed(2)
  };
}

/**
 * Optimistic upper bound for simple trailing exits: assume each trade that had
 * positive MFE could have exited at `(1 - givebackFraction)` of its peak MFE.
 * Trades without MFE keep their actual net. This is a CEILING, not a forecast.
 */
export function trailingUpperBound(
  records: readonly ExitOutcome[],
  givebackFractions: readonly number[] = [0.25, 0.5]
): PolicyEstimate[] {
  const actualTotal = records.reduce((a, r) => a + num(r.netPnlUSD), 0);
  return givebackFractions.map((g) => {
    const total = records.reduce((a, r) => {
      const mfeUsd = r.mfeUsd !== null ? num(r.mfeUsd) : 0;
      if (mfeUsd > 0) return a + mfeUsd * (1 - g);
      return a + num(r.netPnlUSD);
    }, 0);
    return {
      policy: `TRAIL_AT_${Math.round((1 - g) * 100)}PCT_OF_MFE`,
      totalNetUSD: +total.toFixed(2),
      deltaVsActualUSD: +(total - actualTotal).toFixed(2),
      avgNetUSD: records.length ? +(total / records.length).toFixed(4) : 0
    };
  });
}

export function exitEfficiencyByInstrument(records: readonly ExitOutcome[]): Array<{ instrumentType: string; report: MfeCaptureReport }> {
  const groups = new Map<string, ExitOutcome[]>();
  for (const r of records) {
    const k = r.instrumentType || 'UNKNOWN';
    const list = groups.get(k) ?? [];
    list.push(r);
    groups.set(k, list);
  }
  return [...groups.entries()]
    .map(([instrumentType, list]) => ({ instrumentType, report: mfeCaptureReport(list) }))
    .sort((a, b) => (b.report.gaveBackPct ?? 0) - (a.report.gaveBackPct ?? 0));
}
