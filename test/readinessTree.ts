import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildReadinessTree,
  flattenReadinessTree,
  rollupReadinessStatus,
  type ReadinessNode
} from '../src/utils/readinessTree';

const verifiedChild: ReadinessNode = {
  id: 'verified',
  title: 'Verified child',
  status: 'VERIFIED',
  owner: 'ENGINEERING',
  evidence: 'test',
  action: 'none',
  verification: 'test'
};
const blockerChild: ReadinessNode = {
  ...verifiedChild,
  id: 'blocker',
  status: 'BLOCKED',
  blocksLive: true
};

assert.equal(rollupReadinessStatus([verifiedChild]), 'VERIFIED');
assert.equal(rollupReadinessStatus([verifiedChild, blockerChild]), 'BLOCKED');

const tree = buildReadinessTree({
  serverHealthy: true,
  instrumentCount: 10,
  riskStateAvailable: true,
  killSwitchActive: false,
  regressionErrorCount: 0,
  isAlpacaConnected: false,
  quoteSource: 'DISCONNECTED',
  lastQuoteSyncTime: '',
  quotesCount: 0,
  priceErrorCount: 0,
  quotaErrorCount: 0,
  shadowOrderCount: 0,
  rejectedTradeCount: 0,
  exportFileCount: 7,
  firestoreDurability: 'UNKNOWN',
  firestoreContinuity: 'UNKNOWN',
  reconciliationReport: null,
  empiricalOutcomes: []
});

assert.deepEqual(tree.map((node) => node.id), ['code', 'market-data', 'learning', 'risk', 'persistence', 'deployment', 'live']);
const flat = flattenReadinessTree(tree);
assert.ok(flat.some((node) => node.owner === 'ENGINEERING'));
assert.ok(flat.some((node) => node.owner === 'PREVIEW'));
assert.ok(flat.some((node) => node.owner === 'USER'));
assert.equal(flat.find((node) => node.id === 'alpaca-auth')?.status, 'BLOCKED');
assert.equal(flat.find((node) => node.id === 'live')?.status, 'BLOCKED');
assert.equal(flat.find((node) => node.id === 'firestore-session')?.status, 'UNCHECKED');
// No India/Zerodha LIVE BLOCKERs may survive in the US/Alpaca fork.
assert.equal(flat.find((node) => node.id === 'kite-auth'), undefined);
assert.equal(flat.find((node) => node.id === 'static-ip'), undefined);
assert.ok(!flat.some((node) => /Zerodha|Kite/i.test(`${node.title} ${node.action} ${node.verification}`)), 'no user-visible Zerodha/Kite text in the readiness tree');

const appSource = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
const logbookSource = readFileSync(new URL('../src/components/DataFilesLogbook.tsx', import.meta.url), 'utf8');

assert.match(appSource, /openPositionsCount=/);
// Nav callbacks are now defined once (stable identities for the memoized nav)
// and spread into <WorkspaceNavBar {...navHandlers} />.
assert.match(appSource, /onOpenEmergencyStop:/);
assert.match(appSource, /onOpenJournalModal:/);
assert.match(appSource, /onOpenDataLogbook:/);
assert.match(appSource, /\.\.\.navHandlers/);
assert.match(logbookSource, /activeTab === 'READINESS_TREE'/);
assert.match(logbookSource, /<SystemReadinessTree/);

console.log('Readiness decision tree: 14 tests passed, 0 failed, 0 skipped.');
