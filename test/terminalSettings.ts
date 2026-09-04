import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  TERMINAL_SETTINGS,
  SETTINGS_BY_GROUP,
  SETTING_TABS,
  WIRED_UI_SETTING_KEYS,
  TerminalSettingMeta
} from '../src/config/terminalSettings.js';
import {
  readSettings,
  writeSetting,
  getSettingsSnapshot,
  defaultSettingValue,
  readUiFlags
} from '../src/utils/terminalSettingsStore.js';

let passed = 0;

const pass = () => { passed += 1; };

// ---------- Schema invariants ----------
assert.equal(
  TERMINAL_SETTINGS.every((s) => ['GREEN', 'AMBER', 'RED'].includes(s.level)),
  true,
  'Every setting must carry a valid level.'
);
pass();

assert.equal(
  TERMINAL_SETTINGS.every((s) => (s.level === 'RED') === (!s.editable)),
  true,
  'RED settings are exactly the non-editable (constitutional) ones; editable settings are GREEN/AMBER.'
);
pass();

const editableCount = TERMINAL_SETTINGS.filter((s) => s.editable).length;
const redCount = TERMINAL_SETTINGS.filter((s) => s.level === 'RED').length;
assert.equal(
  editableCount + redCount,
  TERMINAL_SETTINGS.length,
  'Every setting is either editable or locked.'
);
pass();

assert.equal(
  WIRED_UI_SETTING_KEYS.every((k) => {
    const meta = TERMINAL_SETTINGS.find((s) => s.key === k);
    return meta && meta.editable && meta.level !== 'RED';
  }),
  true,
  'WIRED settings must be editable non-RED settings (safe display preferences).'
);
pass();

// Every tab has at least one setting (no dead tab).
for (const tab of SETTING_TABS) {
  const items = tab.id === 'storage'
    ? [...(SETTINGS_BY_GROUP['storage'] || []), ...(SETTINGS_BY_GROUP['observability'] || [])]
    : SETTINGS_BY_GROUP[tab.id] || [];
  assert.ok(items.length >= 1, `Tab ${tab.id} must surface at least one setting.`);
  pass();
}

// Every group referenced by a setting maps to a tab that renders it.
for (const s of TERMINAL_SETTINGS) {
  assert.ok(
    SETTING_TABS.some((t) => t.id === s.group),
    `Setting ${s.key} group '${s.group}' must match a tab (or the storage tab handles it).`
  );
}
pass();

// The settings surface must preserve the no-secret-in-storage invariant:
// the store only persists display settings and never reads credential keys.
assert.ok(
  TERMINAL_SETTINGS.some((s) => s.key === 'security.lock.noBrokerSecretLocalStorage' && s.level === 'RED'),
  'The no-broker-secret-in-localStorage rule must be present and locked.'
);
pass();

// ---------- Store: only editable keys persist; locked never written ----------
const memoryStorage = (() => {
  let store: Record<string, string> = {};
  return {
    getItem: (k: string) => (k in store ? store[k] : null),
    setItem: (k: string, v: string) => { store[k] = v; },
    removeItem: (k: string) => { delete store[k]; },
    _reset: () => { store = {}; }
  };
})();
(globalThis as any).window = { localStorage: memoryStorage };

const redKey = TERMINAL_SETTINGS.find((s) => s.level === 'RED')!.key;
assert.equal(writeSetting(redKey, true), false, 'Locked (RED) settings must never be written.');
pass();

memoryStorage._reset();
const editableSample = TERMINAL_SETTINGS.find((s) => s.editable)!.key;
assert.equal(writeSetting(editableSample, true), true, 'Editable setting must persist.');
pass();
assert.deepEqual(readSettings()[editableSample], true);
pass();

// Bounded storage: oversized payload refused.
memoryStorage._reset();
writeSetting('ui.compactMode', true);
const oversized = { 'ui.compactMode': true, 'quote.universe': new Array(2000).fill('X').join('') };
const store = memoryStorage as any;
store.setItem('marinedrive_settings_v1', JSON.stringify(oversized).slice(0, 50));
const sanitized = readSettings();
assert.ok(sanitized['quote.universe'] === undefined, 'Malformed/oversized values are stripped on read.');
pass();

memoryStorage._reset();
(globalThis as any).window = { localStorage: { getItem: () => '{ not json', setItem: () => {}, removeItem: () => {} } };
assert.deepEqual(readSettings(), {}, 'Corrupt stored JSON must fail closed to empty (defaults).');
pass();

// Every editable key has a canonical default.
memoryStorage._reset();
(globalThis as any).window = { localStorage: memoryStorage };
const snapshot = getSettingsSnapshot();
for (const s of TERMINAL_SETTINGS.filter((x) => x.editable)) {
  assert.ok(snapshot.values[s.key] !== undefined, `Default exists for editable ${s.key}`);
}
pass();

// ---------- Store: readUiFlags returns all wired UI flags ----------
const flags = readUiFlags();
for (const key of ['compactMode', 'mobileCompactMode', 'notificationPosition', 'showQuantLab', 'showOptionChainMatrix', 'showLearningHealth', 'showAutoTraderPanel', 'blockedReasonToast']) {
  assert.ok(key in flags, `UiFlags exposes ${key}`);
}
pass();

// ---------- Execution independence: no trading/risk module imports the settings store ----------
const executionModules = [
  'src/hooks/useAutoTraderEngine.ts',
  'src/hooks/usePositionManager.ts',
  'src/utils/autoTraderCandidatePolicy.ts',
  'src/utils/autoTraderCapacity.ts',
  'src/utils/shadowEvidence.ts',
  'src/utils/learningEligibility.ts',
  'src/config/riskPolicy.ts',
  'src/utils/brokerOrderTimeoutRecovery.ts'
];
for (const mod of executionModules) {
  const src = fs.readFileSync(mod, 'utf8');
  assert.equal(
    src.includes('terminalSettingsStore'),
    false,
    `${mod} must not import the settings store (execution independence).`
  );
  assert.equal(
    src.includes('SettingsModal'),
    false,
    `${mod} must not import the Settings modal.`
  );
  pass();
}

// Settings modal and store never read/write secrets.
const modalSrc = fs.readFileSync('src/components/SettingsModal.tsx', 'utf8');
assert.equal(modalSrc.includes('sessionStorage.getItem'), false, 'Settings modal must not read session secrets.');
assert.equal(modalSrc.includes('accessToken'), false, 'Settings modal must not reference broker tokens.');
pass();

// Header now exposes the Settings entry point beside LOCK.
const headerSrc = fs.readFileSync('src/components/TerminalHeader.tsx', 'utf8');
assert.ok(
  headerSrc.includes('SETTINGS') && headerSrc.includes('onOpenSettings'),
  'TerminalHeader must render a Settings button wired to onOpenSettings.'
);
pass();

// No extra trading knobs introduced: the settings schema only ever marks WIRED
// keys that are UI/diagnostic display flags.
const nonDisplayWired = WIRED_UI_SETTING_KEYS.filter((k) => {
  const meta = TERMINAL_SETTINGS.find((s) => s.key === k) as TerminalSettingMeta;
  return meta.appliesTo !== 'UI' && meta.appliesTo !== 'DIAGNOSTICS';
});
assert.equal(nonDisplayWired.length, 0, 'WIRED settings must only affect UI/diagnostics display.');
pass();

console.log(`Terminal settings: ${passed} tests passed, 0 failed, 0 skipped.`);