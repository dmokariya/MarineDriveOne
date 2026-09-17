import assert from 'node:assert/strict';
import { sanitizeForFirestore } from '../src/services/firestoreDurableStore.js';

// GGMD-015: Firestore rejects `undefined` values. Recursive normalization must
// convert undefined->null and omit undefined keys while preserving meaningful
// zero/false/empty-string values.

// 1. Top-level undefined -> null.
assert.equal(sanitizeForFirestore(undefined), null);

// 2. Nested undefined object keys are omitted; null/0/false/'' preserved.
const obj = {
  a: 0,
  b: false,
  c: '',
  d: null,
  e: undefined,
  nested: { x: 1, y: undefined, z: false, deep: { k: undefined, m: 'ok' } }
};
const out = sanitizeForFirestore(obj) as Record<string, any>;
assert.equal(out.a, 0);
assert.equal(out.b, false);
assert.equal(out.c, '');
assert.equal(out.d, null);
assert.equal('e' in out, false, 'undefined top-level key must be omitted');
assert.equal('y' in out.nested, false, 'undefined nested key must be omitted');
assert.equal(out.nested.z, false);
assert.equal('k' in out.nested.deep, false, 'deep undefined key must be omitted');
assert.equal(out.nested.deep.m, 'ok');

// 3. Arrays: undefined elements -> null, and elements are recursed.
const arr = sanitizeForFirestore([1, undefined, { a: undefined, b: 2 }, [undefined]]) as any[];
assert.equal(arr[0], 1);
assert.equal(arr[1], null);
assert.equal('a' in arr[2], false);
assert.equal(arr[2].b, 2);
assert.equal(arr[3][0], null);

// 4. Primitives pass through unchanged.
assert.equal(sanitizeForFirestore(42), 42);
assert.equal(sanitizeForFirestore('text'), 'text');
assert.equal(sanitizeForFirestore(true), true);

// 5. Dates are left untouched (not treated as plain objects).
const d = new Date('2026-09-16T00:00:00Z');
assert.equal(sanitizeForFirestore(d), d);

console.log('firestoreUndefinedSanitization: all assertions passed');
