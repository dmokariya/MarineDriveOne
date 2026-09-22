import { useCallback, useEffect, useState } from 'react';
import { getTerminalAuthHeaders } from '../utils/authSession.js';
import type { BrainSnapshot } from '../utils/marineDriveBrain.js';

export function useMarineDriveBrain(active = true): {
  snapshot: BrainSnapshot | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
} {
  const [snapshot, setSnapshot] = useState<BrainSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/marinedrive/brain', { headers: { Accept: 'application/json', ...getTerminalAuthHeaders() } });
      const body = await res.json();
      if (!res.ok || !body?.success || !body.snapshot) throw new Error(body?.message || `Brain request failed (${res.status})`);
      setSnapshot(body.snapshot);
    } catch (err: any) {
      setError(err?.message || 'Failed to load Brain snapshot.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!active) return;
    void refresh();
    const id = setInterval(() => { void refresh(); }, 15_000);
    return () => clearInterval(id);
  }, [active, refresh]);

  return { snapshot, loading, error, refresh };
}
