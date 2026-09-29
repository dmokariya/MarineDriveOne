// test/pnlSubviews.tsx
// Section 2: the Verified P&L statement is organized into in-screen subviews so
// an operator reaches any section without one long scroll. These assertions lock
// the contract: both books and every report section stay reachable, and a
// subview never changes WHICH data is reported.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const src = fs.readFileSync(path.join(process.cwd(), 'src/components/UnifiedPnLDashboard.tsx'), 'utf8');

test('the P&L statement exposes Summary and Trades subviews', () => {
  assert.match(src, /useState<'SUMMARY' \| 'TRADES'>\('SUMMARY'\)/, 'subview state defaults to Summary');
  assert.match(src, /role="tablist"/, 'subview control is a tablist');
  assert.match(src, /role="tab"/, 'subview buttons are tabs');
  assert.match(src, /aria-selected=\{activeSubview === s\.key\}/, 'active subview is announced');
  assert.match(src, /activeSubview === 'SUMMARY' &&/, 'Summary subview gate');
  assert.match(src, /activeSubview === 'TRADES' &&/, 'Trades subview gate');
});

test('both books and all report sections remain reachable inside the subviews', () => {
  // The book selector and header stay OUTSIDE both gates, so they are always
  // visible: a subview can never hide the Live/Shadow choice.
  const headerIdx = src.indexOf('TOP HEADER & DUAL-BOOK SELECTOR');
  const summaryGateIdx = src.indexOf("activeSubview === 'SUMMARY' &&");
  const summaryBannerIdx = src.indexOf('DUAL-BOOK SUMMARY COMPARISON BANNER');
  const statCardsIdx = src.indexOf('KEY ZERODHA-STYLE STAT CARDS');
  const filterIdx = src.indexOf('FILTER BAR & SEARCH');
  const tableIdx = src.indexOf('DETAILED TRADES TABLE');
  assert.ok(headerIdx >= 0 && summaryGateIdx > headerIdx, 'book selector renders before the subview gates');
  assert.ok(summaryBannerIdx > summaryGateIdx, 'summary banner is inside the Summary subview');
  assert.ok(statCardsIdx > summaryGateIdx, 'stat cards are inside the Summary subview');
  assert.ok(filterIdx > statCardsIdx, 'filter bar follows the summary sections');
  assert.ok(tableIdx > filterIdx, 'trades table follows the filter bar');
  // LIVE / SHADOW books are never nested in a subview gate that could hide them.
  assert.match(src, /setActiveBook\('LIVE_REAL'\)/);
  assert.match(src, /setActiveBook\('SHADOW_SANDBOX'\)/);
});

test('the subview control states it does not change the reported data', () => {
  assert.match(src, /same data, same filters/i, 'subview is presentation only');
  assert.doesNotMatch(src, /activeSubview === 'SUMMARY' && \(?[\s\S]{0,200}setActiveBook\(/, 'subview never changes the book');
  assert.doesNotMatch(src, /activeSubview === 'TRADES' && \(?[\s\S]{0,200}setTimeframeFilter\(/, 'subview never changes the timeframe');
});

// ─── Trade analytics report modal ────────────────────────────────────────────

const report = fs.readFileSync(path.join(process.cwd(), 'src/components/TradeAnalyticsReportModal.tsx'), 'utf8');

test('the analytics report exposes Overview and Trade Log subviews', () => {
  assert.match(report, /useState<'OVERVIEW' \| 'DETAIL'>\('OVERVIEW'\)/, 'subview state defaults to Overview');
  assert.match(report, /role="tablist"/, 'subview control is a tablist');
  assert.match(report, /aria-selected=\{activeSubview === s\.key\}/, 'active subview is announced');
  assert.match(report, /activeSubview === 'OVERVIEW' &&/, 'Overview subview gate');
  assert.match(report, /activeSubview === 'DETAIL' &&/, 'Trade Log subview gate');
});

test('the analytics report keeps every section reachable in a subview', () => {
  const filtersIdx = report.indexOf('Filters Bar');
  const overviewGateIdx = report.indexOf("activeSubview === 'OVERVIEW' &&");
  const insightsIdx = report.indexOf('Key Executive Insights Banner');
  const metricsIdx = report.indexOf('High-Level Overview Metric Cards');
  const comparisonIdx = report.indexOf('Detailed Category Comparison Table');
  const detailGateIdx = report.indexOf("activeSubview === 'DETAIL' &&");
  const logIdx = report.indexOf('Recent Trade History Log');
  const recsIdx = report.indexOf('Actionable Quant Recommendations');
  assert.ok(filtersIdx >= 0 && overviewGateIdx > filtersIdx, 'filters render before the subview gates and stay visible');
  assert.ok(insightsIdx > overviewGateIdx, 'executive insights are in Overview');
  assert.ok(metricsIdx > insightsIdx, 'metric cards follow the insights banner');
  assert.ok(comparisonIdx > metricsIdx, 'category comparison follows the metrics');
  assert.ok(detailGateIdx > comparisonIdx, 'the Detail gate opens after the Overview sections');
  assert.ok(logIdx > detailGateIdx, 'trade log is in the Trade Log subview');
  assert.ok(recsIdx > logIdx, 'recommendations follow the trade log');
});

test('the analytics subview never changes the time or category filters', () => {
  assert.doesNotMatch(report, /activeSubview === 'OVERVIEW' && \(?[\s\S]{0,200}setTimeFilter\(/, 'subview never changes the time filter');
  assert.doesNotMatch(report, /activeSubview === 'DETAIL' && \(?[\s\S]{0,200}setSelectedCategory\(/, 'subview never changes the category filter');
});

test('the analytics takeaways are derived, never hardcoded performance claims', () => {
  assert.doesNotMatch(report, /\+21% to \+26%/, 'no hardcoded option return range');
  assert.doesNotMatch(report, /32 cash equity trades/, 'no hardcoded trade count');
  assert.doesNotMatch(report, /Convex Options Payoff Dominates/, 'no static narrative claim');
  assert.match(report, /categoryStats\[0\]\.totalNetPnlUSD/, 'top-category takeaway derives from the report data');
  assert.match(report, /Weakest Category by Net P&L/, 'weakest-category takeaway derives from the report data');
  assert.match(report, /overallSummary\.totalCosts/, 'friction takeaway derives from the report data');
  assert.match(report, /No closed trades match the current filter, so no optimization takeaways are claimed\./, 'empty data claims nothing');
});

test('the P&L statement exposes LITE_V1 as an isolated third book (Today / All-Time)', () => {
  assert.match(src, /useState<'LIVE_REAL' \| 'SHADOW_SANDBOX' \| 'LITE_V1'>\('LIVE_REAL'\)/, 'LITE is a first-class book');
  assert.match(src, /setActiveBook\('LITE_V1'\)/, 'LITE has its own selector');
  assert.match(src, /useMarineDriveBrain\(true\)/, 'LITE closed trades come from the read-only Brain snapshot');
  assert.match(src, /brainSnapshot\?\.liteBook\?\.closed/, 'LITE data source is explicit');
  assert.match(src, /liteTodayPnL/, 'LITE today P&L is computed');
  assert.match(src, /liteTotalPnL/, 'LITE lifetime P&L is computed');
  assert.match(src, /: liteTrades;/, 'LITE is its own currentBookTrades branch');
  assert.doesNotMatch(src, /shadowTrades\s*=\s*tradeJournal\.filter\([^)]*LITE/, 'LITE is not merged into the Shadow book');
});

test('mobile ops surfaces the FULL Shadow and LITE books', () => {
  const mobile = fs.readFileSync(path.join(process.cwd(), 'src/components/MobileOperatorDashboard.tsx'), 'utf8');
  assert.match(mobile, /<ShadowBookPanel serverExecutor=\{serverExecutor\}/, 'FULL Shadow panel is rendered on mobile');
  assert.match(mobile, /brainSnapshot\?\.liteBook && <LiteBookPanel/, 'LITE panel is rendered on mobile');
  assert.match(mobile, /data\?\.serverExecutor/, 'mobile reads the server executor book from the status payload');
  assert.match(mobile, /useMarineDriveBrain/, 'mobile obtains the LITE book from the Brain snapshot');
});
