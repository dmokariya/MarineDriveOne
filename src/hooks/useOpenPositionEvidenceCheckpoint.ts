// src/hooks/useOpenPositionEvidenceCheckpoint.ts
// Durable in-flight open-position evidence checkpoint hook (US/Alpaca-adapted).
//
// On mount, merges the last durable checkpoint back into OPEN positions (and can
// recreate an OPEN SHADOW position lost to a browser-storage wipe). Then checkpoints
// on a throttle + on unload using the EXISTING Firestore durable store. Never throws
// into trading; a failed checkpoint leaves local state as the fallback.

import React, { useEffect, useRef } from 'react';
import type { ActivePosition } from '../types.js';
import {
  buildOpenPositionEvidenceCheckpoint,
  mergeCheckpointIntoPositions,
  restoreShadowPositionsFromCheckpoint,
  CHECKPOINT_INTERVAL_MS
} from '../utils/openPositionEvidenceCheckpoint.js';
import { getQuantTradeJournal } from '../utils/quantMemory.js';
import {
  saveOpenPositionEvidenceCheckpoint,
  loadOpenPositionEvidenceCheckpoint
} from '../services/firestoreDurableStore.js';

export function useOpenPositionEvidenceCheckpoint(args: {
  positions: ActivePosition[];
  setPositions: React.Dispatch<React.SetStateAction<ActivePosition[]>>;
  enabled: boolean;
}): void {
  const { positions, setPositions, enabled } = args;
  const positionsRef = useRef(positions);
  const restoredRef = useRef(false);
  const savingRef = useRef(false);

  useEffect(() => { positionsRef.current = positions; }, [positions]);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || restoredRef.current) return;
    restoredRef.current = true;
    let cancelled = false;
    void (async () => {
      const checkpoint = await loadOpenPositionEvidenceCheckpoint().catch(() => null);
      if (cancelled || !checkpoint) return;
      // A SHADOW position whose entry order already has a canonical closure must
      // never be recreated (no resurrecting a closed trade).
      const closedEntryOrderIds = new Set(
        getQuantTradeJournal().map((r) => String(r.entryOrderId || '')).filter(Boolean)
      );
      setPositions((prev) => {
        const withRestored = restoreShadowPositionsFromCheckpoint(prev, checkpoint, closedEntryOrderIds, Date.now());
        return mergeCheckpointIntoPositions(withRestored, checkpoint);
      });
    })();
    return () => { cancelled = true; };
  }, [enabled, setPositions]);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    const save = () => {
      if (savingRef.current) return;
      if (!positionsRef.current.some((p) => p.status === 'OPEN')) return;
      savingRef.current = true;
      try {
        const checkpoint = buildOpenPositionEvidenceCheckpoint(positionsRef.current);
        void saveOpenPositionEvidenceCheckpoint(checkpoint)
          .catch(() => { /* local state remains the fallback */ })
          .finally(() => { savingRef.current = false; });
      } catch {
        savingRef.current = false;
      }
    };
    const interval = setInterval(save, CHECKPOINT_INTERVAL_MS);
    window.addEventListener('beforeunload', save);
    return () => { clearInterval(interval); window.removeEventListener('beforeunload', save); };
  }, [enabled]);
}
