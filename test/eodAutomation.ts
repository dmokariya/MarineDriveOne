import assert from 'node:assert/strict';
import {
  EOD_COMPLETION_KEY,
  getEtSessionClock,
  isAutomaticEodDue,
  markEodCompletedForSession,
  getEodCompletedSession
} from '../src/hooks/useAutomaticEodSnapshot';
import { generateEodArchiveSnapshot } from '../server/tradeEvidenceStore';

// Mock localStorage for test environment
const mockStorage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => mockStorage.get(k) || null,
  setItem: (k: string, v: string) => mockStorage.set(k, v),
  removeItem: (k: string) => mockStorage.delete(k),
  clear: () => mockStorage.clear()
};

// US regular session closes 16:00 ET (America/New_York). Aug 2026 is EDT (UTC-4).
const fridayBefore = new Date('2026-08-28T19:59:00.000Z'); // 15:59 ET
const fridayAfter = new Date('2026-08-28T20:00:00.000Z'); // 16:00 ET
const fridayLate = new Date('2026-08-28T20:30:00.000Z'); // 16:30 ET
const saturdayAfter = new Date('2026-08-29T20:00:00.000Z');
const sundayAfter = new Date('2026-08-30T20:00:00.000Z');
const mondayAfter = new Date('2026-08-31T20:00:00.000Z');

// 1. Timezone verification for 16:00 ET
assert.equal(getEtSessionClock(fridayAfter).sessionDate, '2026-08-28');
assert.equal(getEtSessionClock(fridayAfter).weekday, 'Fri');
assert.equal(getEtSessionClock(fridayAfter).minutes, 16 * 60);

// 2. Pre-market / Intra-day before 16:00 ET
assert.equal(isAutomaticEodDue(fridayBefore, null), false, 'EOD snapshot must not run before 16:00 ET.');

// 3. Exactly at 16:00 ET on a weekday
assert.equal(isAutomaticEodDue(fridayAfter, null), true, 'EOD snapshot becomes due at 16:00 ET on a weekday.');

// 4. After 16:00 ET on a weekday when not completed
assert.equal(isAutomaticEodDue(fridayLate, null), true, 'EOD snapshot remains due post-market until completed.');

// 5. Idempotent check when already completed for session
assert.equal(isAutomaticEodDue(fridayAfter, '2026-08-28'), false, 'EOD snapshot is idempotent for the completed session.');
assert.equal(isAutomaticEodDue(fridayLate, '2026-08-28'), false, 'EOD snapshot does not repeat later the same day.');

// 6. Weekend guards
assert.equal(isAutomaticEodDue(saturdayAfter, null), false, 'EOD snapshot must not run on Saturdays.');
assert.equal(isAutomaticEodDue(sundayAfter, null), false, 'EOD snapshot must not run on Sundays.');

// 6b. US market holiday guard (GGMD-031)
const laborDayAfter = new Date('2026-09-07T20:00:00.000Z'); // Labor Day (Monday, US holiday)
assert.equal(isAutomaticEodDue(laborDayAfter, null), false, 'EOD snapshot must not run on a US market holiday.');

// 7. Next session turnover
assert.equal(isAutomaticEodDue(mondayAfter, '2026-08-28'), true, 'EOD snapshot becomes due for Monday after previous Friday completion.');

// 8. Storage persistence & helper verification
markEodCompletedForSession('2026-08-28');
assert.equal(getEodCompletedSession(), '2026-08-28');
assert.equal(mockStorage.get(EOD_COMPLETION_KEY), '2026-08-28');

// 9. Server EOD archive generation test
const snapshotResult = generateEodArchiveSnapshot('2026-08-28');
assert.ok(snapshotResult.success, 'EOD archive snapshot generator must return success');
assert.ok(typeof snapshotResult.totalTrades === 'number');
assert.ok(typeof snapshotResult.netPnlINR === 'number');

console.log('EOD automation: 9 tests passed, 0 failed, 0 skipped.');
