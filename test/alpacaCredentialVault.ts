// Encrypted Alpaca credential vault: AES-256-GCM at rest, no plaintext secret
// on disk, key rotation fails closed, and store selection prefers the vault.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  EncryptedVaultCredentialStore,
  isVaultKeyConfigured,
  resetCredentialKeyCacheForTests,
  MARINEDRIVE_CREDENTIAL_ENCRYPTION_KEY_ENV
} from '../server/credentialVault.js';
import { createAlpacaCredentialStore, resetAlpacaCredentialStoreCache } from '../server/credentialStore.js';

const KEY_A = Buffer.alloc(32, 7).toString('base64');
const KEY_B = Buffer.alloc(32, 9).toString('base64');

function makeRecord(overrides: Record<string, unknown> = {}) {
  return {
    apiKey: 'PKVAULT1234567890',
    apiSecret: 'vault-secret-plaintext-xyz',
    environment: 'PAPER' as const,
    baseUrl: 'https://paper-api.alpaca.markets',
    operatorEmail: 'operator@example.com',
    updatedAt: new Date().toISOString(),
    ...overrides
  };
}

test('encrypted Alpaca credential vault', async (t) => {
  const tmp = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'alpaca-vault-'));
  const prev = {
    dataDir: process.env.MARINEDRIVE_DATA_DIR,
    store: process.env.MARINEDRIVE_DURABLE_STORE,
    key: process.env[MARINEDRIVE_CREDENTIAL_ENCRYPTION_KEY_ENV],
    secret: process.env.MARINEDRIVE_CREDENTIAL_ENCRYPTION_SECRET
  };
  process.env.MARINEDRIVE_DATA_DIR = tmp;
  process.env.MARINEDRIVE_DURABLE_STORE = 'file';
  delete process.env.MARINEDRIVE_CREDENTIAL_ENCRYPTION_SECRET;

  t.after(() => {
    for (const [k, v] of Object.entries({
      MARINEDRIVE_DATA_DIR: prev.dataDir,
      MARINEDRIVE_DURABLE_STORE: prev.store,
      [MARINEDRIVE_CREDENTIAL_ENCRYPTION_KEY_ENV]: prev.key,
      MARINEDRIVE_CREDENTIAL_ENCRYPTION_SECRET: prev.secret
    })) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
    resetCredentialKeyCacheForTests();
    resetAlpacaCredentialStoreCache();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  await t.test('store selection prefers the vault when a key is configured', () => {
    process.env[MARINEDRIVE_CREDENTIAL_ENCRYPTION_KEY_ENV] = KEY_A;
    resetCredentialKeyCacheForTests();
    resetAlpacaCredentialStoreCache();
    assert.equal(isVaultKeyConfigured(), true);
    assert.equal(createAlpacaCredentialStore().kind, 'ENCRYPTED_VAULT');

    delete process.env[MARINEDRIVE_CREDENTIAL_ENCRYPTION_KEY_ENV];
    resetCredentialKeyCacheForTests();
    resetAlpacaCredentialStoreCache();
    assert.equal(isVaultKeyConfigured(), false);
  });

  await t.test('round-trips and writes NO plaintext secret to disk', async () => {
    process.env[MARINEDRIVE_CREDENTIAL_ENCRYPTION_KEY_ENV] = KEY_A;
    resetCredentialKeyCacheForTests();
    const store = new EncryptedVaultCredentialStore();
    await store.set(makeRecord());

    const loaded = await store.get();
    assert.equal(loaded?.apiKey, 'PKVAULT1234567890');
    assert.equal(loaded?.apiSecret, 'vault-secret-plaintext-xyz');
    assert.equal(loaded?.environment, 'PAPER');

    const file = path.join(tmp, 'marinedrive_alpaca_credential.json');
    assert.ok(fs.existsSync(file), 'vault record written');
    const raw = fs.readFileSync(file, 'utf8');
    assert.ok(!raw.includes('vault-secret-plaintext-xyz'), 'secret must never be plaintext on disk');
    assert.ok(!raw.includes('PKVAULT1234567890'), 'api key must never be plaintext on disk');
    assert.ok(raw.includes('payloadCipher'), 'record stores ciphertext');
  });

  await t.test('a wrong/rotated key fails closed (no decrypt, no crash)', async () => {
    process.env[MARINEDRIVE_CREDENTIAL_ENCRYPTION_KEY_ENV] = KEY_A;
    resetCredentialKeyCacheForTests();
    await new EncryptedVaultCredentialStore().set(makeRecord({ apiSecret: 'rotate-me' }));

    process.env[MARINEDRIVE_CREDENTIAL_ENCRYPTION_KEY_ENV] = KEY_B;
    resetCredentialKeyCacheForTests();
    const loaded = await new EncryptedVaultCredentialStore().get();
    assert.equal(loaded, null, 'a different key cannot decrypt the record');
  });

  await t.test('delete removes the durable record', async () => {
    process.env[MARINEDRIVE_CREDENTIAL_ENCRYPTION_KEY_ENV] = KEY_A;
    resetCredentialKeyCacheForTests();
    const store = new EncryptedVaultCredentialStore();
    await store.set(makeRecord());
    await store.delete();
    assert.equal(await store.get(), null);
  });
});
