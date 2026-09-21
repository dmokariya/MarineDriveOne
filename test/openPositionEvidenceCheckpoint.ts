// test/openPositionEvidenceCheckpoint.ts
// GGMD durable in-flight open-position evidence checkpoint (US-adapted).

import assert from 'node:assert/strict';
import {
  buildOpenPositionEvidenceCheckpoint,
  mergeCheckpointIntoPositions,
  restoreShadowPositionsFromCheckpoint,
  MAX_RECOVERABLE_SHADOW_POSITIONS,
  OPEN_POSITION_EVIDENCE_CHECKPOINT_VERSION
} from '../src/utils/openPositionEvidenceCheckpoint.js';
import type { ActivePosition } from '../src/types.js';

function shadowPos(id: string, symbol: string, orderId: string, openedAtMs: number): ActivePosition {
  return {
    id, orderId, symbol, tradingsymbol: symbol, direction: 'BUY',
    entryPrice: 100, currentPrice: 105, quantity: 10,
    status: 'OPEN', mode: 'SHADOW', isPaper: true, openedAtMs,
    mfe: 3, mae: -1, mfePct: 3, maePct: -1
  } as ActivePosition;
}

// 1. Build: only OPEN positions are checkpointed; SHADOW bodies carried, LIVE not.
{
  const positions = [
    shadowPos('P1', 'AAPL', 'SHD_1', 1000),
    { ...shadowPos('P2', 'MSFT', 'SHD_2', 2000), mode: 'LIVE' as const, isPaper: false },
    { ...shadowPos('P3', 'NVDA', 'SHD_3', 3000), status: 'CLOSED' as const }
  ];
  const cp = buildOpenPositionEvidenceCheckpoint(positions, 5000);
  assert.equal(cp.version, OPEN_POSITION_EVIDENCE_CHECKPOINT_VERSION);
  assert.equal(cp.positions.length, 2, 'only OPEN positions are checkpointed');
  const p1 = cp.positions.find((p) => p.id === 'P1');
  const p2 = cp.positions.find((p) => p.id === 'P2');
  assert.ok(p1?.shadowPosition, 'SHADOW body carried for recovery');
  assert.equal(p2?.shadowPosition, undefined, 'LIVE body never carried (broker-recoverable)');
}

// 2. Restore: SHADOW positions missing locally are recreated.
{
  const cp = buildOpenPositionEvidenceCheckpoint([shadowPos('P1', 'AAPL', 'SHD_1', 1000)], 5000);
  const restored = restoreShadowPositionsFromCheckpoint([], cp, new Set());
  assert.equal(restored.length, 1, 'open SHADOW position recreated after wipe');
  assert.equal(restored[0].id, 'P1');
  assert.equal(restored[0].mfe, 3, 'MFE merged back');
}

// 3. Closed-trade guard: a position whose entry order already has a closure is skipped.
{
  const cp = buildOpenPositionEvidenceCheckpoint([shadowPos('P1', 'AAPL', 'SHD_1', 1000)], 5000);
  const restored = restoreShadowPositionsFromCheckpoint([], cp, new Set(['SHD_1']));
  assert.equal(restored.length, 0, 'a closed trade must never resurrect');
}

// 4. Merge: local MFE/MAE updated without duplication; unknown positions untouched.
{
  const cp = buildOpenPositionEvidenceCheckpoint([shadowPos('P1', 'AAPL', 'SHD_1', 1000)], 5000);
  const local = [{ ...shadowPos('P1', 'AAPL', 'SHD_1', 1000), mfe: 5, mae: -3 }];
  const merged = mergeCheckpointIntoPositions(local, cp);
  assert.equal(merged[0].mfe, 5, 'max MFE kept (local wins)');
  assert.equal(merged[0].mae, -3, 'min MAE kept (local wins)');
}

// 5. Bound: recoverable SHADOW bodies capped at MAX_RECOVERABLE_SHADOW_POSITIONS.
{
  const many = Array.from({ length: MAX_RECOVERABLE_SHADOW_POSITIONS + 5 }, (_, i) => shadowPos(`P${i}`, `SYM${i}`, `SHD_${i}`, i));
  const cp = buildOpenPositionEvidenceCheckpoint(many, 5000);
  const carried = cp.positions.filter((p) => p.shadowPosition).length;
  assert.equal(carried, MAX_RECOVERABLE_SHADOW_POSITIONS, 'shadow bodies bounded');
}

// 6. Staleness: a stale checkpoint must not resurrect a phantom OPEN trade.
{
  const cp = buildOpenPositionEvidenceCheckpoint([shadowPos('P1', 'AAPL', 'SHD_1', 1000)], 5000);
  const stale = restoreShadowPositionsFromCheckpoint([], cp, new Set(), 5000 + 3 * 60_000 + 1);
  assert.equal(stale.length, 0, 'stale checkpoint does not resurrect');
  const fresh = restoreShadowPositionsFromCheckpoint([], cp, new Set(), 5000 + 60_000);
  assert.equal(fresh.length, 1, 'fresh checkpoint still recovers');
}

console.log('openPositionEvidenceCheckpoint: all assertions passed');
