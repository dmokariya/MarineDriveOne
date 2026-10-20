import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mergeCanonicalEvidenceRows } from '../src/utils/canonicalEvidence.js';

test('canonical evidence unions operator + server-owned rows, newest first', () => {
  const mine = [{ id: 'operator-1', timestampMs: 30 }];
  const serverOwned = [
    { id: 'server-old', timestampMs: 10 },
    { id: 'server-new', timestampMs: 50 }
  ];

  const merged = mergeCanonicalEvidenceRows(mine, serverOwned, 100);
  assert.deepEqual(merged.map((r) => r.id), ['server-new', 'operator-1', 'server-old']);
});

test('canonical evidence deduplicates by id and applies the bound', () => {
  const mine = [{ id: 'shared', timestampMs: 99, netPnlUSD: -1 }];
  const serverOwned = [
    { id: 'shared', timestampMs: 5, netPnlUSD: -99 },
    { id: 'a', timestampMs: 20 },
    { id: 'b', timestampMs: 40 }
  ];

  const merged = mergeCanonicalEvidenceRows(mine, serverOwned, 2);
  assert.equal(merged.length, 2);
  assert.deepEqual(merged.map((r) => r.id), ['shared', 'b']);
  assert.equal((merged[0] as any).netPnlUSD, -1, 'operator row wins on a duplicate id');
});
