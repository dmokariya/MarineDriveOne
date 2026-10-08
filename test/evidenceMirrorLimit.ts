import test from 'node:test';
import assert from 'node:assert/strict';

import { resolveEvidenceMirrorLimit } from '../server/tradeEvidenceStore.js';

// The local durable evidence mirror is bounded; the cap is configurable via the
// app-prefixed MARINEDRIVE_EVIDENCE_MIRROR_LIMIT and clamped to [1, 50000].

test('evidence mirror limit: default 10000, env-configurable, clamped', () => {
  assert.equal(resolveEvidenceMirrorLimit({} as NodeJS.ProcessEnv), 10000, 'default cap is 10000');
  assert.equal(resolveEvidenceMirrorLimit({ MARINEDRIVE_EVIDENCE_MIRROR_LIMIT: '2500' } as NodeJS.ProcessEnv), 2500, 'env override honored');
  assert.equal(resolveEvidenceMirrorLimit({ MARINEDRIVE_EVIDENCE_MIRROR_LIMIT: '0' } as NodeJS.ProcessEnv), 10000, 'zero falls back to default');
  assert.equal(resolveEvidenceMirrorLimit({ MARINEDRIVE_EVIDENCE_MIRROR_LIMIT: '-5' } as NodeJS.ProcessEnv), 10000, 'negative falls back to default');
  assert.equal(resolveEvidenceMirrorLimit({ MARINEDRIVE_EVIDENCE_MIRROR_LIMIT: 'abc' } as NodeJS.ProcessEnv), 10000, 'non-numeric falls back to default');
  assert.equal(resolveEvidenceMirrorLimit({ MARINEDRIVE_EVIDENCE_MIRROR_LIMIT: '99999' } as NodeJS.ProcessEnv), 50000, 'upper clamp');
  assert.equal(resolveEvidenceMirrorLimit({ MARINEDRIVE_EVIDENCE_MIRROR_LIMIT: '1500.9' } as NodeJS.ProcessEnv), 1500, 'floors to integer');
});

console.log('✓ Evidence mirror retention limit verified.');
