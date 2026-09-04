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
