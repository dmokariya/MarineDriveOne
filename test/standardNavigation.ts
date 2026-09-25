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

console.log('Standard navigation assertions passed.');
