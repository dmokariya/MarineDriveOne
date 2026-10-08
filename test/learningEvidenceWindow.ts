import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.MARINEDRIVE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'marinedrive-evwin-'));
process.env.GOLDENGATE_DATA_DIR = process.env.MARINEDRIVE_DATA_DIR;
process.env.MARINEDRIVE_LEARNING_EPOCH_MS = '0';

const { initTradeEvidenceStore, recordOutcomeToDb, getOutcomesFromDb, getLearningEvidenceWindow } =
  await import('../server/tradeEvidenceStore.js');
const { isTrustedLearningOutcome } = await import('../src/utils/shadowEvidence.js');

await initTradeEvidenceStore();

const proof = (t: number) => ({
  direction: 'BUY', openedAtMs: t, instrumentToken: 'TOK', exitInstrumentToken: 'TOK', lotSizeAtEntry: 1,
  bidPriceAtEntry: 99.9, askPriceAtEntry: 100, executableDepthAtEntry: 10,
  bidPriceAtExit: 101, askPriceAtExit: 101.1, executableDepthAtExit: 10,
  entryQuoteTimestampMs: t - 500, exitQuoteTimestampMs: t
});

function trusted(id: string, ts: number) {
  return {
    id, strategyVersion: 'ORB_BREAKOUT_V1', symbol: 'SPY', category: 'EQUITY_INTRADAY', underlying: 'SPY',
    marketRegime: 'BULLISH_TREND', timeBucket: 'MIDDAY_CONSOLIDATION',
    entryPrice: 100, exitPrice: 101, quantity: 10, grossPnlUSD: 10, netPnlUSD: 9, rMultiple: 1, costsUSD: 1,
    result: 'WIN', timestampMs: ts, tradingMode: 'SHADOW', isExecutionVerified: true,
    quoteSource: 'ALPACA_LIVE', depthAvailable: true, executionQuality: 'VERIFIED_SHADOW', origin: 'AUTO',
    evidenceProof: proof(ts)
  } as any;
}
function unverified(id: string, ts: number) {
  return {
    id, strategyVersion: 'ORB_BREAKOUT_V1', symbol: 'QQQ', category: 'EQUITY_INTRADAY', underlying: 'QQQ',
    marketRegime: 'BULLISH_TREND', timeBucket: 'MIDDAY_CONSOLIDATION',
    entryPrice: 100, exitPrice: 100, quantity: 10, grossPnlUSD: 0, netPnlUSD: 0, rMultiple: 0, costsUSD: 0,
    result: 'BREAKEVEN', timestampMs: ts, tradingMode: 'SHADOW', isExecutionVerified: false,
    quoteSource: 'UNKNOWN', depthAvailable: false, executionQuality: 'UNVERIFIED_LTP', origin: 'AUTO'
  } as any;
}
// Claims verified + complete quality but has NO proof → canonical gate must reject it.
function claimedButUnproven(id: string, ts: number) {
  return {
    id, strategyVersion: 'ORB_BREAKOUT_V1', symbol: 'IWM', category: 'EQUITY_INTRADAY', underlying: 'IWM',
    marketRegime: 'BULLISH_TREND', timeBucket: 'MIDDAY_CONSOLIDATION',
    entryPrice: 100, exitPrice: 101, quantity: 10, grossPnlUSD: 10, netPnlUSD: 9, rMultiple: 1, costsUSD: 1,
    result: 'WIN', timestampMs: ts, tradingMode: 'SHADOW', isExecutionVerified: true,
    quoteSource: 'ALPACA_LIVE', depthAvailable: true, executionQuality: 'VERIFIED_SHADOW', origin: 'AUTO'
  } as any;
}

// Older trusted rows (displaced by newer unverified ones), plus a claimed-but-unproven OLD row.
recordOutcomeToDb(trusted('t-old-1', 1000));
recordOutcomeToDb(trusted('t-old-2', 1001));
recordOutcomeToDb(claimedButUnproven('claim-old', 1002));
recordOutcomeToDb(unverified('u-new-1', 2000));
recordOutcomeToDb(unverified('u-new-2', 2001));

// Sanity: canonical gate agrees on the fixtures.
assert.equal(isTrustedLearningOutcome(trusted('x', 1000)), true);
assert.equal(isTrustedLearningOutcome(claimedButUnproven('x', 1000)), false, 'stored flag alone is not eligibility');

// The default latest-N window (newest 2) displaces the older trusted rows.
const flattened = getOutcomesFromDb({ limit: 2 }).map((o) => o.id);
assert.deepEqual(flattened, ['u-new-2', 'u-new-1'], 'latest window contains only the newest unverified rows');

// The representative window pulls older canonically-trusted rows back in.
const win = getLearningEvidenceWindow({ newestLimit: 2, pageSize: 2, maxOlderTrusted: 2, maxPages: 5 });
const ids = win.rows.map((o) => String(o.id));
assert.equal(win.newestRows, 2, 'newest rows retained');
assert.ok(ids.includes('u-new-1') && ids.includes('u-new-2'), 'newest unverified rows kept');
assert.ok(ids.includes('t-old-1') && ids.includes('t-old-2'), 'older trusted rows restored into the window');
assert.ok(!ids.includes('claim-old'), 'a claimed-but-unproven row is NOT treated as trusted');
assert.equal(win.olderTrustedRows, 2, 'exactly the two genuine older trusted rows added');
assert.ok(win.pagesScanned >= 1 && typeof win.measuredReadMs === 'number', 'bounded scan + measured latency reported');

// Bounded: with maxPages=0 the window never scans older pages.
const bounded = getLearningEvidenceWindow({ newestLimit: 2, pageSize: 2, maxOlderTrusted: 5, maxPages: 0 });
assert.equal(bounded.olderTrustedRows, 0);

// Displacement diagnostic (W8 item 7): reports trusted recovered beyond the
// latest-1000 window. With this small fixture the newest window already contains
// every row, so displacement is 0; the wiring/keys/non-negativity are asserted.
const { readRepresentativeWindowDiagnostics } = await import('../server/evidenceWindowDiagnostics.js');
const diag = readRepresentativeWindowDiagnostics();
assert.equal(typeof diag.latestWindowTrusted, 'number', 'latest-window trusted count reported');
assert.equal(typeof diag.displacedTrustedRecovered, 'number', 'displacement metric reported');
assert.ok(diag.displacedTrustedRecovered >= 0, 'displacement is non-negative');
assert.equal(typeof diag.verificationRatePct, 'number', 'verification-rate observability reported');
assert.ok(diag.verificationRatePct >= 0 && diag.verificationRatePct <= 100, 'verification rate is a percentage');
assert.equal(diag.windowStrategy, 'NEWEST_PLUS_OLDER_TRUSTED');

console.log('✓ W8 representative evidence window verified.');
