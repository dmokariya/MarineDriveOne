import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countExcludedPnlRows, filterVerifiedPnlRows, isUnknownRegimePnlRow, isVerifiedPnlRow } from '../src/utils/verifiedPnlFilter.js';

const rows = [
  { id: 'ok', verificationStatus: 'VERIFIED_SHADOW', entryTimeContext: { marketRegime: 'BULLISH_TREND' } },
  { id: 'broker', verificationStatus: 'BROKER_CONFIRMED', entryTimeContext: { marketRegime: 'CHOPPY_SIDEWAYS' } },
  { id: 'unknown-regime', verificationStatus: 'VERIFIED_SHADOW', entryTimeContext: { marketRegime: 'UNKNOWN' } },
  { id: 'estimated', verificationStatus: 'ESTIMATED', entryTimeContext: { marketRegime: 'BULLISH_TREND' } }
];

test('verified P&L keeps only verified, known-regime rows by default', () => {
  const kept = filterVerifiedPnlRows(rows);
  assert.deepEqual(kept.map((r) => r.id), ['ok', 'broker']);
  assert.equal(countExcludedPnlRows(rows), 2);
});

test('verified P&L can show all rows on demand', () => {
  const all = filterVerifiedPnlRows(rows, { verifiedOnly: false });
  assert.equal(all.length, 4);
});

test('row classification is case-insensitive and null-safe', () => {
  assert.equal(isVerifiedPnlRow({ verificationStatus: 'verified_shadow' }), true);
  assert.equal(isUnknownRegimePnlRow({ entryTimeContext: { marketRegime: 'unknown' } }), true);
  assert.equal(isVerifiedPnlRow(null), false);
});
