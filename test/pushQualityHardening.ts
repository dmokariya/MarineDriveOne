import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();

function read(path: string): string {
  return readFileSync(join(root, path), 'utf8');
}

function json(path: string): any {
  return JSON.parse(read(path));
}

function assertNoRuntimeImport(file: string, blockedFragments: string[]): void {
  const source = read(file);
  const runtimeImports = source
    .split('\n')
    .filter((line) => line.includes('import') && !/^\s*import\s+type\b/.test(line));

  for (const fragment of blockedFragments) {
    assert.equal(
      runtimeImports.some((line) => line.includes(fragment)),
      false,
      `${file} must not runtime-import ${fragment}`
    );
  }
}

const packageJson = json('package.json');
const packageLock = json('package-lock.json');
const directDeps = {
  ...(packageJson.dependencies || {}),
  ...(packageJson.devDependencies || {})
};

for (const depName of Object.keys(directDeps)) {
  assert.ok(
    packageLock.packages?.[`node_modules/${depName}`],
    `package-lock.json must include direct dependency ${depName}; run npm install --package-lock-only before push`
  );
}

assert.equal(packageLock.packages?.['']?.engines?.node, packageJson.engines?.node, 'lockfile root Node engine must match package.json');

const executionFiles = [
  'src/hooks/usePositionManager.ts',
  'src/hooks/useAutoTraderEngine.ts',
  'src/utils/riskGate.ts',
  'src/utils/portfolioRiskGovernor.ts',
  'src/utils/brokerOrderTimeoutRecovery.ts',
  'src/utils/brokerRestartRecovery.ts',
  'src/utils/executionEligibility.ts',
  'src/utils/autoTraderCandidatePolicy.ts'
];

const blockedRuntimeCouplings = [
  'terminalSettingsStore',
  'instrumentExpressionEngine',
  'instrumentExpressionResearch',
  'capitalAllocationResearch',
  'learningPipelineOrchestrator'
];

for (const file of executionFiles) {
  assertNoRuntimeImport(file, blockedRuntimeCouplings);
}

const research = read('src/utils/instrumentExpressionResearch.ts');
assert.ok(research.includes('maySwitchInstruments: false'), 'instrument-expression research must remain research-only');
assert.ok(research.includes('switchRequiresExplicitApproval: true'), 'instrument switching must require explicit approval');

const legacySelectorUsages = [
  ...read('src/hooks/usePositionManager.ts').matchAll(/selectBestInstrumentExpression/g),
  ...read('src/hooks/useAutoTraderEngine.ts').matchAll(/selectBestInstrumentExpression/g),
  ...read('server/routes/zerodhaRoutes.ts').matchAll(/selectBestInstrumentExpression/g)
];
assert.equal(legacySelectorUsages.length, 0, 'legacy instrument-expression selector must not be wired to execution routes');

console.log('push quality hardening checks passed.');
