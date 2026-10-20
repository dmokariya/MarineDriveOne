import { useEffect, useState } from 'react';
import { fetchCanonicalEvidenceOutcomes } from '../utils/serverEvidenceJournal';

/**
 * Read-only canonical evidence for display surfaces.
 *
 * The server-owned Shadow executor records under `default_user`, so a uid-scoped
 * browser read shows only the operator's own handful of rows. This hook fetches
 * `scope=canonical` (operator + server-owned, deduped) with a shared cache and
 * polls at a bounded cadence. It never writes to localStorage, the learning
 * store, or any calibration input.
 */
export function useCanonicalEvidence(limit = 6000, pollMs = 60_000) {
  const [outcomes, setOutcomes] = useState<any[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const rows = await fetchCanonicalEvidenceOutcomes(limit);
        if (cancelled) return;
        setOutcomes(rows);
        setError(null);
      } catch (err: unknown) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
      }
    };
    void load();
    const timer = setInterval(() => { void load(); }, pollMs);
    return () => { cancelled = true; clearInterval(timer); };
  }, [limit, pollMs]);

  return { outcomes, error, ready: outcomes !== null };
}
