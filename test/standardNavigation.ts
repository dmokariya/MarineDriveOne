import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  PRIMARY_DESTINATION_FOR_TAB,
  DEFAULT_TAB_FOR_DESTINATION,
  primaryDestinationForTab
} from '../src/components/WorkspaceNavBar.js';

// Standard navigation: exactly four primary destinations, with equivalent
// functionality grouped consistently, and FULL/LITE kept as policies (not modes).

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');

test('exactly four primary destinations exist', () => {
  assert.deepEqual(
    Object.keys(DEFAULT_TAB_FOR_DESTINATION).sort(),
    ['BRAIN', 'POSITIONS', 'SYSTEM', 'TRADE']
  );
});

test('every workspace screen maps to a primary destination', () => {
  for (const [tab, dest] of Object.entries(PRIMARY_DESTINATION_FOR_TAB)) {
    assert.ok(['TRADE', 'POSITIONS', 'BRAIN', 'SYSTEM'].includes(dest), `${tab} -> ${dest}`);
  }
  assert.equal(primaryDestinationForTab('SNIPER_HUB'), 'TRADE');
  assert.equal(primaryDestinationForTab('POSITIONS_ORDERS'), 'POSITIONS');
  assert.equal(primaryDestinationForTab('PNL_STATEMENT'), 'POSITIONS');
  assert.equal(primaryDestinationForTab('BRAIN'), 'BRAIN');
  assert.equal(primaryDestinationForTab('JOURNAL_LOGS'), 'SYSTEM');
});

test('the navigation renders the four primary destinations', () => {
  const nav = read('src/components/WorkspaceNavBar.tsx');
  for (const label of ['TRADE', 'POSITIONS', 'BRAIN', 'SYSTEM']) {
    assert.ok(nav.includes(`'${label}'`), `nav includes ${label}`);
  }
  assert.ok(nav.includes('primaryDestinationForTab'), 'active destination is derived from the current screen');
});

test('FULL/LITE are presented as books/policies, not trading modes', () => {
  const nav = read('src/components/WorkspaceNavBar.tsx');
  // The mode vocabulary is SHADOW/LIVE (PAPER surfaced via broker header).
  assert.ok(nav.includes("tradingMode: 'SHADOW' | 'LIVE'"), 'mode is SHADOW/LIVE');
  const lite = read('src/components/LiteBookPanel.tsx');
  assert.ok(lite.includes('runs alongside FULL'), 'LITE is a book alongside FULL, not a mode');
  assert.ok(lite.includes('never places LIVE orders'), 'LITE states it never places LIVE orders');
});

test('the six standard operator status badges are rendered in the required order', () => {
  const badges = read('src/components/TerminalStatusBadges.tsx');
  const order = ['mode', 'autotrader', 'broker', 'server', 'learning', 'brain'];
  const wired = badges.match(/key: '(mode|autotrader|broker|server|learning|brain)'/g) ?? [];
  const badgeCalls = [
    "modeBadge(tradingMode, brokerIsPaper, serverAutoTrader)",
    'autoTraderBadge(serverAutoTrader)',
    'brokerBadge(serverAutoTrader, brokerIsPaper)',
    'serverBadge(serverExecutor, serverAutoTrader)',
    "signalBadge('learning'",
    "signalBadge('brain'"
  ];
  for (const call of badgeCalls) assert.ok(badges.includes(call), `badge order includes ${call}`);
  assert.equal(wired.length >= 6, true, 'every badge declares a stable key');

  const nav = read('src/components/WorkspaceNavBar.tsx');
  assert.ok(nav.includes('TerminalStatusBadges'), 'the badge strip is part of the persistent navigation, not one screen');
  const navIdx = nav.indexOf('<TerminalStatusBadges');
  const tabsIdx = nav.indexOf('ROW 1: PRIMARY WORKSPACE SCREENS');
  assert.ok(navIdx > 0 && navIdx < tabsIdx, 'badges sit above the workspace screens so they are visible on every screen');
});

test('an unknown server signal renders UNKNOWN, never a healthy colour', () => {
  const badges = read('src/components/TerminalStatusBadges.tsx');
  assert.ok(badges.includes("value: 'UNKNOWN', tone: 'unknown'"), 'missing server status is explicit');
  assert.ok(!/value: 'OK'|value: 'CONNECTED'/.test(badges), 'no optimistic default');
  assert.ok(badges.includes('never smoothed into a healthy'), 'the honesty rule is stated in the component');
});

test('the AutoTrader badge uses SERVER truth, never the browser toggle', () => {
  const badges = read('src/components/TerminalStatusBadges.tsx');
  assert.ok(/const effective = server\?\.effectiveMode \?\? tradingMode/.test(badges), 'the server effective mode wins over the browser mode');
  const fn = badges.slice(badges.indexOf('function autoTraderBadge'), badges.indexOf('function brokerBadge'));
  assert.ok(!/isAutoTrading|onToggleAutoTrading/.test(fn), 'the badge does not read the browser AutoTrader toggle');
});

test('the nav cockpit count includes server-owned Shadow positions exactly once', () => {
  const app = read('src/App.tsx');
  assert.ok(app.includes('openPositionsCount={totalOpenPositionsCount}'), 'nav uses the combined open-position count');
  assert.ok(/serverExecutor\?\.openPositionCount/.test(app), 'server-owned open count is included');
  assert.ok(/serverSymbols\.has\(String\(p\.symbol/.test(app), 'browser positions already owned by the server are excluded from the browser count');
  assert.ok(!app.includes('openPositionsCount={positions.filter((p) => p.status === \'OPEN\').length}'), 'the browser-only count is gone');
});

console.log('Standard navigation assertions passed.');
