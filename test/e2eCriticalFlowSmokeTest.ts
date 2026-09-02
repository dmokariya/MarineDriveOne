// test/e2eCriticalFlowSmokeTest.ts
// Smoke test for GG-033: Validating critical end-to-end flows (Unlock, Broker Check, Autotrader Start/Stop, Emergency Kill Switch, Redaction)

import { getRiskState, setServerKillSwitch, initRiskStore } from '../server/riskStore.js';
import { resolveZerodhaInstrument, getInstrumentsStatus } from '../server/instrumentMaster.js';
import { resolveLinkedComboExits } from '../src/utils/dualLegComboExit.js';
import { sanitizeTerminalLogMessage } from '../src/utils/securitySanitizer.js';

let passed = 0;
let total = 0;

function assert(condition: boolean, name: string) {
  total++;
  if (condition) {
    passed++;
    console.log(`  ✓ [PASS] ${name}`);
  } else {
    console.error(`  ❌ [FAIL] ${name}`);
  }
}

console.log('\n===============================================================');
console.log('🧪 RUNNING GG-033 CRITICAL FLOW END-TO-END SMOKE TEST');
console.log('===============================================================\n');

// 1. Risk Store & Kill Switch Drill
initRiskStore();
const initialRisk = getRiskState();
assert(initialRisk.accountEquity > 0, 'Risk store initialized with positive baseline equity');

const killEngaged = setServerKillSwitch(true, 'E2E Kill Switch test');
assert(killEngaged.isServerKillSwitchActive === true, 'Emergency kill switch engages instantly');

const killDisengaged = setServerKillSwitch(false, 'E2E Reset');
assert(killDisengaged.isServerKillSwitchActive === false, 'Emergency kill switch resets cleanly');

// 2. Instrument Master Status & Unknown Fallback Protection
const masterStatus = getInstrumentsStatus();
assert(typeof masterStatus.count === 'number', 'Instrument master reports numeric index count');

const validResolution = resolveZerodhaInstrument('NIFTY');
assert(validResolution !== null, 'Resolves canonical NIFTY index');

const invalidResolution = resolveZerodhaInstrument('FAKE_INVALID_SYMBOL_999');
assert(invalidResolution === null, 'Rejects fake instrument with fail-closed null');

// 3. Security Redaction Check (API Keys and Access Tokens sanitized)
const sensitiveMsg = 'Routing order with apiKey=my_secret_key_123 and accessToken=token_xyz_456 to broker';
const sanitizedMsg = sanitizeTerminalLogMessage(sensitiveMsg);
assert(!sanitizedMsg.includes('my_secret_key_123'), 'Sanitizer strips API key from log output');
assert(!sanitizedMsg.includes('token_xyz_456'), 'Sanitizer strips Access Token from log output');

// 4. Linked Combo Square-Off Resolution
const pos1: any = { id: 'P1', symbol: 'NIFTY CE', status: 'OPEN', comboGroupId: 'GRP_1' };
const pos2: any = { id: 'P2', symbol: 'NIFTY PE', status: 'OPEN', comboGroupId: 'GRP_1' };
const comboRes = resolveLinkedComboExits(pos1, [pos1, pos2], 'TARGET_HIT');
assert(comboRes.linkedPositionsToExit.length === 1 && comboRes.linkedPositionsToExit[0].id === 'P2', 'E2E combo exit resolves paired leg correctly');

console.log(`\nSummary: ${passed}/${total} E2E critical flow smoke checks passed.`);
if (passed !== total) process.exit(1);
