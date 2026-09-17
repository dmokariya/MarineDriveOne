import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {
  normalizeEntry,
  appendRotated,
  CRASH_LOG_PATH,
  MAX_CRASH_ENTRIES
} from '../server/routes/diagnosticRoutes.js';

// GGMD-036: bounded, sanitized pre-mount crash recorder.

// 1. normalizeEntry truncates long fields and sanitizes non-conforming values.
const entry = normalizeEntry({
  kind: 'error',
  message: 'x'.repeat(5000),
  stack: 'stack',
  source: 123, // non-string -> ''
  line: 'not-a-number', // non-number -> null
  column: 7,
  url: 'https://example.com',
  userAgent: 'UA'
});
assert.equal(entry.kind, 'error');
assert.equal(entry.message.length, 2000, 'message is truncated to 2000');
assert.equal(entry.stack, 'stack');
assert.equal(entry.source, '');
assert.equal(entry.line, null);
assert.equal(entry.column, 7);

// 2. kind defaults to 'crash' when absent/empty.
assert.equal(normalizeEntry({ message: 'hello' }).kind, 'crash');

// 3. timestamp falls back to an ISO string when absent.
const noTs = normalizeEntry({});
assert.equal(typeof noTs.timestamp, 'string');
assert.ok(noTs.timestamp.length > 0);

// 4. appendRotated writes bounded NDJSON and rotates old entries out.
try { await fs.rm(CRASH_LOG_PATH, { force: true }); } catch {}
for (let i = 0; i < MAX_CRASH_ENTRIES + 10; i++) {
  await appendRotated({ kind: 'crash', timestamp: new Date().toISOString(), message: `m${i}`, stack: '', source: 'test', url: '', userAgent: '' });
}
const raw = await fs.readFile(CRASH_LOG_PATH, 'utf8');
const lines = raw.split('\n').filter((l) => l.trim().length > 0);
assert.equal(lines.length, MAX_CRASH_ENTRIES, 'rotation caps the file at MAX_CRASH_ENTRIES');
// Oldest rotated out: the first surviving entry is m10 (entries 0..9 dropped).
assert.ok(JSON.parse(lines[0]).message === 'm10', 'oldest entries are rotated out');
assert.equal(JSON.parse(lines[lines.length - 1]).message, `m${MAX_CRASH_ENTRIES + 10 - 1}`);
try { await fs.rm(CRASH_LOG_PATH, { force: true }); } catch {}

console.log('diagnosticRoutes: all assertions passed');
