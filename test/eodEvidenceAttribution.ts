import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Isolate the evidence DB so the union/epoch assertions are exact and never
// touch the tracked data/trade_evidence.sqlite.
process.env.MARINEDRIVE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'marinedrive-eod-attr-'));
process.env.GOLDENGATE_DATA_DIR = process.env.MARINEDRIVE_DATA_DIR;
process.env.MARINEDRIVE_LEARNING_EPOCH_MS = '0';

const { initTradeEvidenceStore, recordOutcomeToDb, SERVER_OWNED_USER_ID } =
  await import('../server/tradeEvidenceStore.js');
const { buildEodEvidenceInput } = await import('../server/eodEvidenceReport.js');
const { synthesizeEodLearningDigest } = await import('../server/eodLearningDigest.js');
const { etDateKey } = await import('../src/utils/etClock.js');

await initTradeEvidenceStore();

const base = {
  strategyVersion: 'SHADOW_EXPLORATION_V1',
  symbol: 'SPY261030P00770000',
  category: 'STOCK_FNO',
  marketRegime: 'BULLISH_TREND',
  timeBucket: 'MIDDAY_CONSOLIDATION',
  entryPrice: 10,
  exitPrice: 11,
  quantity: 100,
  grossPnlUSD: 100,
  netPnlUSD: 95,
  rMultiple: 1,
  costsUSD: 5,
  result: 'WIN'
} as const;

// ET session day under test: 2026-10-01.
// 14:00Z = 10:00 ET (same ET day) and 19:30 IST (same IST day).
const etMidday = Date.parse('2026-10-01T14:00:00.000Z');
// 02:00Z = 22:00 ET on 2026-09-30 (PREVIOUS ET day) but 07:30 IST on 2026-10-01.
const priorEtEvening = Date.parse('2026-10-01T02:00:00.000Z');
assert.equal(etDateKey(priorEtEvening), '2026-09-30', 'fixture must straddle the ET/IST date boundary');

assert.equal(recordOutcomeToDb({ ...base, id: 'ATTR-SRV-1', timestampMs: etMidday }).success, true);
assert.equal(recordOutcomeToDb({ ...base, id: 'ATTR-USR-1', userId: 'operator@example.com', timestampMs: etMidday }).success, true);
assert.equal(recordOutcomeToDb({ ...base, id: 'ATTR-SRV-PREV', timestampMs: priorEtEvening }).success, true);

// 1) An operator-scoped report must include server-owned evidence (the executor
// records with no operator context under SERVER_OWNED_USER_ID).
const input = buildEodEvidenceInput({ sessionDate: '2026-10-01', userId: 'operator@example.com' });
const cumulativeIds = new Set(input.cumulativeOutcomes!.map((o) => o.id));
assert.ok(cumulativeIds.has('ATTR-SRV-1'), 'operator report must include server-owned outcomes');
assert.ok(cumulativeIds.has('ATTR-USR-1'), 'operator report must include the operator\'s own outcomes');
assert.ok(cumulativeIds.has('ATTR-SRV-PREV'), 'cumulative includes prior-Et-day rows for lifetime maturity');

// 2) Session metrics must key on the ET day, excluding the prior ET evening.
const sessionIds = new Set(input.outcomes.map((o) => o.id));
assert.ok(sessionIds.has('ATTR-SRV-1') && sessionIds.has('ATTR-USR-1'), 'ET session rows are included');
assert.ok(!sessionIds.has('ATTR-SRV-PREV'), 'prior ET-day row must not leak into this session');

// 3) A report already scoped to the server owner must not duplicate rows.
const serverInput = buildEodEvidenceInput({ sessionDate: '2026-10-01', userId: SERVER_OWNED_USER_ID });
const serverIds = serverInput.cumulativeOutcomes!.map((o) => o.id);
assert.equal(serverIds.filter((id) => id === 'ATTR-SRV-1').length, 1, 'server-scoped report has no duplicate rows');

// 4) The EOD learning digest must use ET, not IST, for its session boundary.
const digest = synthesizeEodLearningDigest('2026-10-01');
assert.equal(digest.sessionDate, '2026-10-01');
assert.equal(digest.totalTrades, 2, 'ET digest counts only the two 2026-10-01 ET outcomes, not the IST-straddling row');

console.log('✓ EOD evidence attribution + ET session boundary tests passed cleanly!');
