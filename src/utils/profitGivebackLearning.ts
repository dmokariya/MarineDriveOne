export type ExitQuality = 'PROFIT_GIVEBACK_TIME_STOP' | 'PROFIT_GIVEBACK_STOP_LOSS'
  | 'PROFIT_CAPTURED' | 'NO_FAVORABLE_EXCURSION' | 'UNCLASSIFIED';

export interface ProfitGivebackLearning {
  targetReachability?: ReturnType<typeof import('./targetReachability').measureTargetReachability>;
  version: '1';
  researchOnly: true;
  measurementBasis: 'OBSERVED_GROSS_LTP_PEAK_TO_NET_EXIT';
  exitQuality: ExitQuality;
  peakProfitPct: number | null;
  peakProfitR: number | null;
  exitPnlPct: number | null;
  exitPnlR: number | null;
  /** Percentage points; includes friction, not just market retracement. */
  givebackPct: number | null;
  givebackR: number | null;
  lesson: string;
}
const finite = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;
const round = (value: number | null): number | null => value === null ? null : +value.toFixed(2);

/** Descriptive metadata only; never changes eligibility, ranking or exits. */
export function classifyProfitGiveback(input: {
  exitReason: string;
  peakProfitPct?: number | null;
  peakProfitR?: number | null;
  exitPnlPct?: number | null;
  exitPnlR?: number | null;
}): ProfitGivebackLearning {
  const peak = finite(input.peakProfitPct);
  const peakR = finite(input.peakProfitR);
  const exit = finite(input.exitPnlPct);
  const exitR = finite(input.exitPnlR);
  const reason = typeof input.exitReason === 'string' ? input.exitReason.toUpperCase() : '';
  let exitQuality: ExitQuality = 'UNCLASSIFIED';
  if (peak !== null && peak >= 0 && exit !== null) {
    if (peak > 0 && exit <= 0 && reason.includes('TIME_STOP')) exitQuality = 'PROFIT_GIVEBACK_TIME_STOP';
    else if (peak > 0 && exit <= 0 && reason.includes('STOP')) exitQuality = 'PROFIT_GIVEBACK_STOP_LOSS';
    else if (exit > 0) exitQuality = 'PROFIT_CAPTURED';
    else if (peak === 0) exitQuality = 'NO_FAVORABLE_EXCURSION';
  }
  const lesson = exitQuality.startsWith('PROFIT_GIVEBACK_')
    ? 'Price moved favorably after entry, but the exit retained no net profit. Review profit capture; observed LTP peaks do not prove executable profit or entry quality.'
    : exitQuality === 'PROFIT_CAPTURED' ? 'Trade closed with positive net profit; compare retained profit with the observed peak.'
    : exitQuality === 'NO_FAVORABLE_EXCURSION' ? 'No favorable excursion was recorded before exit.'
    : 'Insufficient evidence or exit context to classify profit capture.';
  return {
    version: '1', researchOnly: true, measurementBasis: 'OBSERVED_GROSS_LTP_PEAK_TO_NET_EXIT',
    exitQuality, peakProfitPct: round(peak !== null && peak >= 0 ? peak : null),
    peakProfitR: round(peakR !== null && peakR >= 0 ? peakR : null),
    exitPnlPct: round(exit), exitPnlR: round(exitR),
    givebackPct: round(peak !== null && peak >= 0 && exit !== null ? Math.max(0, peak - exit) : null),
    givebackR: round(peakR !== null && peakR >= 0 && exitR !== null ? Math.max(0, peakR - exitR) : null),
    lesson
  };
}