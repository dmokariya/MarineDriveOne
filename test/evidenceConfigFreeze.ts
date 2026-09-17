import assert from 'node:assert/strict';
import {
  buildEvidenceConfigSnapshot,
  getOrCreateEvidenceConfigFreeze,
  EVIDENCE_CONFIG_FREEZE_VERSION
} from '../src/utils/evidenceConfigFreeze.js';
import { buildOutcomeProvenanceStamps } from '../src/utils/outcomeProvenance.js';

// GG-EVID-02: evidence-config freeze makes historical evidence attributable to
// the exact config generation that produced it. Read-only; never alters trading.

// 1. Snapshot builder returns the expected version + generation constants.
const snap = buildEvidenceConfigSnapshot(1234);
assert.equal(snap.configVersion, EVIDENCE_CONFIG_FREEZE_VERSION);
assert.equal(snap.frozenAtMs, 1234);
assert.equal(typeof snap.snapshot.tradingPhilosophy, 'string');
assert.equal(typeof snap.snapshot.strategyMandate, 'string');
assert.equal(typeof snap.snapshot.exitPolicy, 'string');
assert.equal(typeof snap.snapshot.allocationModel, 'string');
assert.equal(typeof snap.snapshot.instrumentExpression, 'string');
assert.equal(typeof snap.snapshot.regimeContext, 'string');
assert.equal(snap.snapshot.exitRetentionThresholds, '3,5,8,10,15,20');

// 2. No localStorage (node/server) -> returns a fresh snapshot, never throws.
const fresh = getOrCreateEvidenceConfigFreeze(999);
assert.equal(fresh.configVersion, EVIDENCE_CONFIG_FREEZE_VERSION);
assert.equal(fresh.frozenAtMs, 999);

// 3. With localStorage: malformed value is replaced, valid value is reused.
{
  const store = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (k: string) => (store.has(k) ? store.get(k) : null),
    setItem: (k: string, v: string) => void store.set(k, v)
  };

  // malformed JSON is replaced
  store.set('marinedrive_evidence_config_freeze', '{not json');
  const first = getOrCreateEvidenceConfigFreeze(1000);
  assert.equal(first.configVersion, EVIDENCE_CONFIG_FREEZE_VERSION);
  const stored = store.get('marinedrive_evidence_config_freeze')!;
  assert.ok(stored.includes(EVIDENCE_CONFIG_FREEZE_VERSION));

  // wrong schema version is replaced
  store.set('marinedrive_evidence_config_freeze', JSON.stringify({ configVersion: 'OLD-VERSION', frozenAtMs: 1, snapshot: {} }));
  const second = getOrCreateEvidenceConfigFreeze(2000);
  assert.equal(second.configVersion, EVIDENCE_CONFIG_FREEZE_VERSION);

  // a valid record is returned unchanged (frozenAtMs preserved)
  const valid = { configVersion: EVIDENCE_CONFIG_FREEZE_VERSION, frozenAtMs: 555, snapshot: { tradingPhilosophy: 'X' } };
  store.set('marinedrive_evidence_config_freeze', JSON.stringify(valid));
  const third = getOrCreateEvidenceConfigFreeze(3000);
  assert.equal(third.frozenAtMs, 555);

  delete (globalThis as any).localStorage;
}

// 4. The evidence-config generation is stamped on every outcome at creation time.
const stamps = buildOutcomeProvenanceStamps();
assert.equal(stamps.evidenceConfigVersion, EVIDENCE_CONFIG_FREEZE_VERSION);

console.log('evidenceConfigFreeze: all assertions passed');
