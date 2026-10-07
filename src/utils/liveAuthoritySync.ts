import type { ActivePosition } from '../types';
import { getTerminalAuthHeaders } from './authSession';
import { isShadowBookPosition } from './positionBook';
import { mergeBrokerSnapshotIntoTracked } from './closureLifecycle';
import { reconcileBrowserWithServerAuthority, type ServerLiveAuthorityView } from './liveAuthorityReconciliation';

export async function readServerLiveAuthority(): Promise<ServerLiveAuthorityView | null> {
  try {
    const response = await fetch('/api/alpaca/live-book', {
      headers: getTerminalAuthHeaders(), signal: AbortSignal.timeout(5000)
    });
    if (!response.ok) return null;
    const data = await response.json();
    return Array.isArray(data?.book?.positions) && Array.isArray(data?.book?.closedByReconciliation)
      ? data.book as ServerLiveAuthorityView : null;
  } catch { return null; }
}

export function mergeAutomaticLiveSnapshot(
  local: ActivePosition[], broker: ActivePosition[], authority: ServerLiveAuthorityView | null
): ActivePosition[] {
  const tracked = new Map(local.filter((p) => !isShadowBookPosition(p)).map((p) => [p.symbol.toUpperCase(), p]));
  const live = broker.map((p) => {
    const previous = tracked.get(p.symbol.toUpperCase());
    return previous ? mergeBrokerSnapshotIntoTracked(previous, p) : p;
  });
  const merged = [...local.filter(isShadowBookPosition), ...live];
  return reconcileBrowserWithServerAuthority(merged, authority).positions;
}
