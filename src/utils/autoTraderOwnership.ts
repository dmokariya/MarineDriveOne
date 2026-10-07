/**
 * Single-executor guarantee (lease-aware): the server owns AUTO SHADOW entry
 * dispatch ONLY when it can actually dispatch — desired-running, SHADOW, AND
 * holding the distributed executor lease. A FOLLOWER or UNAVAILABLE lease means
 * the server SKIPS new entries, so the browser must fall back rather than both
 * sides staying silent. An absent ownership field is treated as leader so an
 * older payload cannot flip a healthy server into browser fallback.
 */
export function serverExecutorOwnsShadowDispatch(serverExecutor: {
  active?: boolean;
  effectiveMode?: string;
  ownership?: { role?: 'LEADER' | 'FOLLOWER' | 'UNAVAILABLE' } | null;
} | null | undefined): boolean {
  if (!serverExecutor) return false;
  if (serverExecutor.active !== true) return false;
  if (serverExecutor.effectiveMode !== 'SHADOW') return false;
  const role = serverExecutor.ownership?.role;
  if (role === 'FOLLOWER' || role === 'UNAVAILABLE') return false;
  return true;
}

/** Browser-managed exclusivity; a crashed/closed tab automatically releases its lock. */
export function acquireAutoTraderOwnership(
  locks: Pick<LockManager, 'request'>,
  onChange: (owned: boolean) => void
): () => void {
  let stopped = false;
  let pending = false;
  let release: (() => void) | undefined;
  const attempt = () => {
    if (stopped || pending) return;
    pending = true;
    void locks.request('marinedrive-auto-trader', { ifAvailable: true }, async lock => {
      if (!lock || stopped) return;
      onChange(true);
      await new Promise<void>(resolve => { release = resolve; });
      onChange(false);
    }).catch(() => onChange(false)).finally(() => { pending = false; });
  };
  attempt();
  const timer = setInterval(attempt, 2500);
  return () => {
    stopped = true;
    clearInterval(timer);
    onChange(false);
    release?.();
  };
}
