import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.MARINEDRIVE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'marinedrive-eodsched-'));
process.env.GOLDENGATE_DATA_DIR = process.env.MARINEDRIVE_DATA_DIR;

const { eodDue, runEodOnceIfDue, EOD_TRIGGER_ET_MINUTES } = await import('../server/eodScheduler.js');

// Pure trigger rule.
assert.equal(eodDue({ isTradingDay: false, etMinutes: 1000, alreadyRecorded: false }), 'NOT_TRADING_DAY');
assert.equal(eodDue({ isTradingDay: true, etMinutes: 600, alreadyRecorded: false }), 'BEFORE_CLOSE');
assert.equal(eodDue({ isTradingDay: true, etMinutes: EOD_TRIGGER_ET_MINUTES - 1, alreadyRecorded: false }), 'BEFORE_CLOSE');
assert.equal(eodDue({ isTradingDay: true, etMinutes: EOD_TRIGGER_ET_MINUTES, alreadyRecorded: false }), 'DUE');
assert.equal(eodDue({ isTradingDay: true, etMinutes: 1020, alreadyRecorded: true }), 'ALREADY_RECORDED');

// Saturday 2026-10-03 14:00 ET -> not a trading day (no I/O).
const saturdayMs = Date.UTC(2026, 9, 3, 18, 0, 0);
const notTrading = await runEodOnceIfDue(saturdayMs);
assert.equal(notTrading.ran, false);
assert.equal(notTrading.reason, 'NOT_TRADING_DAY');

// Monday 2026-10-05 10:00 ET -> before the close (no I/O).
const mondayMorningMs = Date.UTC(2026, 9, 5, 14, 0, 0);
const before = await runEodOnceIfDue(mondayMorningMs);
assert.equal(before.ran, false);
assert.equal(before.reason, 'BEFORE_CLOSE');

console.log('eodScheduler tests passed');
