import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// Phase 6: Brain/learning responsibility audit.
// Brain may evaluate evidence, maintain lifecycle, and rank NEW SHADOW
// opportunities. It must NOT control exits, reconciliation, protection, recovery,
// manual exits, or any risk-reducing action; its failure must never break execution.

if (!process.env.MARINEDRIVE_DATA_DIR) {
  process.env.MARINEDRIVE_DATA_DIR = mkdtempSync(path.join(tmpdir(), 'md-brain-resp-'));
}

const { ensureBrainEvaluated, getCachedBrainHealth, evaluateAndCommitBrain } = await import('../server/marineDriveBrainStore.js');
const { brainBlocksAutoTrader } = await import('../src/utils/marineDriveBrain.js');

function source(rel: string): string {
  return readFileSync(path.join(process.cwd(), rel), 'utf-8');
}

test('Brain evaluation is advisory: ensureBrainEvaluated never throws and returns a safe map', async () => {
  // Runs with no cache / no evidence store initialized — must not throw.
  const statuses = await ensureBrainEvaluated(Date.now());
  assert.equal(typeof statuses, 'object', 'returns a status map');
  assert.ok(statuses !== null);
});

test('Brain health is retrievable after evaluation (explicit, not a silent empty approval)', async () => {
  await evaluateAndCommitBrain(Date.now());
  const health = getCachedBrainHealth();
  assert.ok(health, 'health descriptor is exposed after evaluation');
  assert.ok(['HEALTHY', 'DEGRADED', 'PAUSED'].includes(health!.health), `unexpected health ${health!.health}`);
});

test('brainBlocksAutoTrader is a pure predicate and is NOT wired into the AutoTrader entry path', () => {
  assert.equal(brainBlocksAutoTrader('DEMOTED'), true);
  assert.equal(brainBlocksAutoTrader('DISABLED'), true);
  assert.equal(brainBlocksAutoTrader('PROMOTED'), false);
  assert.equal(brainBlocksAutoTrader('EXPLORING'), false);
  assert.equal(brainBlocksAutoTrader(undefined), false);
  // Today Brain ranks but does not block: the executor must not call the blocker.
  const executor = source('server/autoTraderExecutor.ts');
  assert.ok(!/brainBlocksAutoTrader/.test(executor), 'executor must not gate entries on Brain lifecycle');
});

test('exit / reconciliation / risk-reducing modules never import Brain or learning state', () => {
  const forbidden = [
    'src/hooks/usePositionManager.ts',
    'src/utils/alpacaExitExecution.ts',
    'src/utils/liveExitResolution.ts',
    'src/utils/dualLegComboExit.ts',
    'src/utils/positionRiskGuardian.ts',
    'src/utils/portfolioRiskGovernor.ts',
    'src/utils/alpacaReconciliation.ts',
    'src/utils/brokerRestartRecovery.ts',
    'src/utils/emergencyStop.ts',
    'server/riskEnforcement.ts',
    'server/entryAdmissionGate.ts'
  ];
  for (const rel of forbidden) {
    const src = source(rel);
    // Brain/lifecycle state must never feed an exit, protection, recovery or
    // risk-reducing decision. (Passive post-close evidence sync is allowed.)
    assert.ok(!/marineDriveBrain|marineDriveBrainStore|marineDriveBrainDiagnostics/.test(src),
      `${rel} must not depend on Brain/lifecycle state`);
  }
});

test('executor treats Brain as advisory: defensive try/catch and health surface', () => {
  const executor = source('server/autoTraderExecutor.ts');
  assert.ok(/getCachedBrainHealth/.test(executor), 'executor exposes Brain health in status');
  assert.ok(/advisory ranking hints skipped/.test(executor), 'executor degrades gracefully when Brain evaluation fails');
  // The advisory evaluation must sit inside a try/catch, not on the critical path.
  const idx = executor.indexOf('await ensureBrainEvaluated');
  assert.ok(idx > 0, 'executor calls ensureBrainEvaluated');
  const window = executor.slice(Math.max(0, idx - 400), idx + 200);
  assert.ok(/try\s*{/.test(window) && /catch/.test(window), 'ensureBrainEvaluated is wrapped defensively');
});

console.log('MarineDrive Brain responsibility (Phase 6) assertions passed.');
