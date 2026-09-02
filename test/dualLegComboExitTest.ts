// test/dualLegComboExitTest.ts
// Unit tests for GG-025: Linking dual-leg combo/strangle square-offs

import { resolveLinkedComboExits } from '../src/utils/dualLegComboExit.js';
import { ActivePosition } from '../src/types.js';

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
console.log('🧪 RUNNING GG-025 DUAL-LEG COMBO EXIT LINKING TESTS');
console.log('===============================================================\n');

const callLeg: ActivePosition = {
  id: 'POS_CALL_1',
  orderId: 'ORD_CALL_1',
  symbol: 'NIFTY 24600 CE',
  tradingsymbol: 'NIFTY26AUG24600CE',
  exchange: 'NFO',
  direction: 'BUY',
  quantity: 50,
  entryPrice: 120,
  currentPrice: 150,
  unrealizedPnL: 1500,
  unrealizedPnLPct: 25,
  timestamp: '09:30:00 AM',
  status: 'OPEN',
  mode: 'SHADOW',
  isDualLeg: true,
  comboGroupId: 'COMBO_STRANGLE_101'
};

const putLeg: ActivePosition = {
  id: 'POS_PUT_1',
  orderId: 'ORD_PUT_1',
  symbol: 'NIFTY 24400 PE',
  tradingsymbol: 'NIFTY26AUG24400PE',
  exchange: 'NFO',
  direction: 'BUY',
  quantity: 50,
  entryPrice: 110,
  currentPrice: 70,
  unrealizedPnL: -2000,
  unrealizedPnLPct: -36.3,
  timestamp: '09:30:00 AM',
  status: 'OPEN',
  mode: 'SHADOW',
  isDualLeg: true,
  comboGroupId: 'COMBO_STRANGLE_101'
};

const unrelatedPos: ActivePosition = {
  id: 'POS_RELIANCE_1',
  orderId: 'ORD_REL_1',
  symbol: 'RELIANCE 2900 CE',
  tradingsymbol: 'RELIANCE26AUG2900CE',
  exchange: 'NFO',
  direction: 'BUY',
  quantity: 250,
  entryPrice: 45,
  currentPrice: 50,
  unrealizedPnL: 1250,
  unrealizedPnLPct: 11.1,
  timestamp: '09:45:00 AM',
  status: 'OPEN',
  mode: 'SHADOW'
};

// 1. Exit call leg, expect put leg to be linked
const resCall = resolveLinkedComboExits(callLeg, [callLeg, putLeg, unrelatedPos], 'STOP_LOSS_HIT');
assert(resCall.linkedPositionsToExit.length === 1, 'Links exactly 1 paired combo position');
assert(resCall.linkedPositionsToExit[0].id === 'POS_PUT_1', 'Identifies correct paired put leg by comboGroupId');
assert(resCall.reason.includes('STOP_LOSS_HIT'), 'Exit reason references triggering leg reason');

// 2. Standalone position exit does not trigger other positions
const resUnrelated = resolveLinkedComboExits(unrelatedPos, [callLeg, putLeg, unrelatedPos], 'TARGET_HIT');
assert(resUnrelated.linkedPositionsToExit.length === 0, 'Standalone single-leg trade triggers 0 linked exits');

// 3. Linked hedge ID fallback resolution
const hedgedPos1: ActivePosition = {
  ...callLeg,
  id: 'POS_HEDGE_A',
  comboGroupId: undefined,
  linkedHedgeId: 'POS_HEDGE_B'
};
const hedgedPos2: ActivePosition = {
  ...putLeg,
  id: 'POS_HEDGE_B',
  comboGroupId: undefined,
  linkedHedgeId: 'POS_HEDGE_A'
};

const resHedge = resolveLinkedComboExits(hedgedPos1, [hedgedPos1, hedgedPos2], 'TIME_STOP_EXPIRED');
assert(resHedge.linkedPositionsToExit.length === 1, 'Links hedge partner via linkedHedgeId');
assert(resHedge.linkedPositionsToExit[0].id === 'POS_HEDGE_B', 'Resolves paired hedge partner ID');

console.log(`\nSummary: ${passed}/${total} dual-leg combo tests passed.`);
if (passed !== total) process.exit(1);
