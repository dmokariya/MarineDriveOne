// Display-only filter for the "Verified P&L" views.
// A row is verified when it is broker-confirmed or carries the canonical
// VERIFIED_SHADOW proof. Rows whose regime is UNKNOWN are excluded by default
// because the learning gate rejects them (they are not comparable evidence).
export interface PnlFilterableRow {
  verificationStatus?: string;
  entryTimeContext?: { marketRegime?: string } | null;
}

export function isVerifiedPnlRow(row: PnlFilterableRow | null | undefined): boolean {
  const status = String(row?.verificationStatus || '').toUpperCase();
  return status === 'VERIFIED_SHADOW' || status === 'BROKER_CONFIRMED';
}

export function isUnknownRegimePnlRow(row: PnlFilterableRow | null | undefined): boolean {
  return String(row?.entryTimeContext?.marketRegime || '').toUpperCase() === 'UNKNOWN';
}

export function filterVerifiedPnlRows<T extends PnlFilterableRow>(
  rows: readonly T[],
  opts: { verifiedOnly?: boolean; excludeUnknownRegime?: boolean } = {}
): T[] {
  const verifiedOnly = opts.verifiedOnly !== false;
  if (!verifiedOnly) return [...rows];
  const excludeUnknown = opts.excludeUnknownRegime !== false;
  return rows.filter((row) => isVerifiedPnlRow(row) && !(excludeUnknown && isUnknownRegimePnlRow(row)));
}

export function countExcludedPnlRows<T extends PnlFilterableRow>(rows: readonly T[]): number {
  return rows.filter((row) => !isVerifiedPnlRow(row) || isUnknownRegimePnlRow(row)).length;
}
