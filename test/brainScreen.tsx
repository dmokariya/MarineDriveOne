import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');

test('the BRAIN tab exists in navigation and is rendered by the research screen', () => {
  const nav = read('src/components/WorkspaceNavBar.tsx');
  assert.ok(nav.includes("| 'BRAIN'"));
  // BRAIN is reachable as a Row-1 sub-tab of the BRAIN destination.
  assert.ok(nav.includes("tab: 'BRAIN'"));
  assert.ok(nav.includes('setActiveTab(tab)'));
  const screen = read('src/screens/QuantResearchScreen.tsx');
  assert.ok(screen.includes('BrainScreen'));
  assert.ok(screen.includes("activeTab === 'BRAIN'"));
});

test('Brain UI reads canonical engine records and does not invent explanations', () => {
  const screen = read('src/screens/BrainScreen.tsx');
  assert.ok(screen.includes('useMarineDriveBrain'));
  assert.ok(screen.includes('explainBrainEvent'));
  assert.ok(screen.includes('USED IN DECISION'));
  assert.ok(screen.includes('RECORDED FOR RESEARCH ONLY') || screen.includes('RECORDED FOR RESEARCH / OPERATOR ONLY'));
  assert.ok(screen.includes('row.next'));
  assert.equal(screen.includes('openai'), false);
  assert.equal(screen.includes('localStorage'), false);
});

test('Brain UI answers the four diagnostic questions from engine diagnostics', () => {
  const screen = read('src/screens/BrainScreen.tsx');
  assert.ok(screen.includes('Are we entering bad trades?'));
  assert.ok(screen.includes('ruining good entries with bad exits'));
  assert.ok(screen.includes('strategy×regime×direction×vol×cost') || screen.includes('certain conditions'));
  assert.ok(screen.includes('filter improve'));
  assert.ok(screen.includes('diagnostics.entries.answer'));
  assert.ok(screen.includes('mayAlterTrading'));
});

test('Brain UI renders the retrospective LITE comparison', () => {
  const screen = read('src/screens/BrainScreen.tsx');
  assert.ok(screen.includes('LiteCompareStrip'));
  assert.ok(screen.includes('LITE_V1 vs FULL'));
  assert.ok(screen.includes('liteComparison'));
  assert.ok(screen.includes('byLiteStrategy'));
  assert.ok(screen.includes('liteBook'));
  assert.ok(screen.includes('LiteBookPanel'));
  assert.ok(screen.includes('retrospective'));
});

test('LITE book panel shows open positions and exits with recorded detail', () => {
  const panel = read('src/components/LiteBookPanel.tsx');
  assert.ok(panel.includes('LITE_V1 — Shadow book (runs alongside FULL)'));
  assert.ok(panel.includes('Open LITE positions'));
  assert.ok(panel.includes('Exited LITE trades'));
  assert.ok(panel.includes('MFE / MAE'));
  assert.ok(panel.includes('rMultiple'));
  assert.ok(panel.includes('quoteSource'));
});

test('Positions Desk surfaces the LITE book next to the FULL Shadow panel', () => {
  const desk = read('src/screens/PositionsDeskScreen.tsx');
  assert.ok(desk.includes('LiteBookPanel'));
  assert.ok(desk.includes('useMarineDriveBrain'));
  assert.ok(desk.includes('brainSnapshot.liteBook'));
});

test('Brain UI shows FULL and LITE book run-state together', () => {
  const screen = read('src/screens/BrainScreen.tsx');
  assert.ok(screen.includes('BooksStrip'), 'the FULL/LITE run-state strip is rendered');
  assert.ok(screen.includes("label=\"FULL\"") && screen.includes("label=\"LITE\""), 'both books are labelled');
  assert.ok(screen.includes("'RUNNING'") && screen.includes("'STOPPED'"), 'running/stopped state is rendered');
  assert.ok(screen.includes('no LIVE orders'), 'the strip states LITE never places LIVE orders');
  const panel = read('src/components/LiteBookPanel.tsx');
  assert.ok(panel.includes('runs alongside FULL'), 'the LITE panel says it runs alongside FULL');
});

test('Brain UI cannot enable LIVE or start trading', () => {
  const screen = read('src/screens/BrainScreen.tsx');
  assert.equal(screen.includes('/api/marinedrive/live-arm'), false);
  assert.equal(screen.includes('placeOrder'), false);
  assert.ok(screen.includes('liveAutonomous'));
});
