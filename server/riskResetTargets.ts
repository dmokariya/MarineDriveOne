// Explicit target selection for the Day-1 risk reset.
// The server executor reads `default_user`; the browser operator has its own uid.
// A reset must therefore state what it clears instead of silently resetting the
// wrong user (the old behavior reset only the operator uid).
export type DayOneResetScope = 'operator' | 'server' | 'both';

export function resolveDayOneResetTargets(
  operatorUserId: string,
  rawScope: unknown,
  serverUserId: string
): { scope: DayOneResetScope; targets: string[] } {
  const scope: DayOneResetScope =
    rawScope === 'operator' || rawScope === 'server' || rawScope === 'both' ? rawScope : 'both';
  const operator = String(operatorUserId || '').trim() || serverUserId;
  const targets = scope === 'operator'
    ? [operator]
    : scope === 'server'
      ? [serverUserId]
      : [operator, serverUserId];
  return { scope, targets: [...new Set(targets.filter(Boolean))] };
}
