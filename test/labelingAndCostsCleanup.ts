import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';

import { calculateNetPnLUSD, calculateUSFnoTransactionCosts } from '../src/utils/usTransactionCosts.js';
import { mapAlpacaPosition } from '../src/utils/alpacaReconciliation.js';

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');

test('SEC §31 fee falls on the SALE leg for a short (entry), not the cover', () => {
  const entry = 5, exit = 6, qty = 100;
  const long = calculateNetPnLUSD(entry, exit, qty, 'BUY', 'OPTION', 'OPRA');
  const short = calculateNetPnLUSD(entry, exit, qty, 'SELL', 'OPTION', 'OPRA');
  const rate = 0.0000278;
  assert.equal(long.costsUSD.secFeeUSD, +(exit * qty * rate).toFixed(4), 'long SEC fee is on the exit sale');
  assert.equal(short.costsUSD.secFeeUSD, +(entry * qty * rate).toFixed(4), 'short SEC fee is on the entry sale');
  assert.notEqual(long.costsUSD.secFeeUSD, short.costsUSD.secFeeUSD, 'the two legs must differ');
});

test('calculateUSFnoTransactionCosts sells whatever price is passed as the exit leg', () => {
  const c = calculateUSFnoTransactionCosts(5, 6, 100, 'OPTION', 'OPRA');
  assert.equal(c.secFeeUSD, +(6 * 100 * 0.0000278).toFixed(4));
});

test('a broker position with no side uses the signed qty instead of assuming long', () => {
  assert.equal(mapAlpacaPosition({ symbol: 'AAPL', qty: 10 })?.direction, 'BUY', 'positive qty => long');
  assert.equal(mapAlpacaPosition({ symbol: 'AAPL', qty: -10 })?.direction, 'SELL', 'negative qty with no side => short');
  assert.equal(mapAlpacaPosition({ symbol: 'AAPL', qty: 10, side: 'short' })?.direction, 'SELL', 'explicit short wins');
  assert.equal(mapAlpacaPosition({ symbol: 'AAPL', qty: 10, side: 'long' })?.direction, 'BUY', 'explicit long wins');
});

test('server journal does not stamp the evidence-config generation as predictionVersion', () => {
  const src = read('src/utils/serverEvidenceJournal.ts');
  assert.ok(!/predictionVersion:\s*typeof o\.evidenceConfigVersion/.test(src), 'wrong-namespace mapping is gone');
  assert.ok(src.includes('predictionVersion'), 'predictionVersion still populated from the correct field');
});

test('mobile compact mode is scoped to mobile screens', () => {
  const css = read('src/index.css');
  const app = read('src/App.tsx');
  assert.match(css, /@media \(max-width: 1023\.98px\)[\s\S]*\.gg-compact-mobile/, 'compact-mobile applies under the lg breakpoint only');
  assert.match(app, /uiFlags\.mobileCompactMode \? 'gg-compact-mobile'/, 'App applies the mobile-scoped class');
  assert.ok(!/uiFlags\.compactMode \|\| uiFlags\.mobileCompactMode/.test(app), 'mobile no longer reuses the global class');
});

console.log('✓ Labeling / cost cleanup verified.');
