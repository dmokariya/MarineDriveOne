// src/utils/exitReasonCoherence.ts
// Keep the recorded exit reason honest about the realized fill.
//
// A stop/target is evaluated on the price MARK, but the recorded fill is the
// executable SIDE (sell a long at the bid / buy back a short at the ask), so the
// two can disagree: a mark that reached the target can fill slightly BELOW entry
// (a small loss) and a stop can fill slightly above entry (a small gain). Rather
// than relabel the trigger, annotate the reason so the trigger stays truthful and
// the slippage is visible. PURE + observational only — never affects trading,
// risk, or learning eligibility.

export function reconcileExitReasonForFill(reason: string, netPnlUsd: number): string {
  const r = String(reason || '').trim();
  if (!r || !Number.isFinite(netPnlUsd)) return r;
  const isTarget = /TARGET/i.test(r);
  // Only the FIXED stop is a price trigger. A trailing stop legitimately locks in
  // gains, and a TIME_STOP exit is time-based (a profitable time exit is normal),
  // so neither is ever a contradiction.
  const isFixedStop = /STOP_LOSS/i.test(r);
  if (isTarget && netPnlUsd < 0) return `${r}_SLIPPED_PRICE`;
  if (isFixedStop && netPnlUsd > 0) return `${r}_SLIPPED_PRICE`;
  return r;
}
