// Durable Alpaca credential store: Secret Manager precedence, environment
// binding, local-file production gating, and boot hydration.
//
// These tests use an injected fake Secret Manager client, so no GCP call is
// made and no real secret is read or written.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeStoredCredential,
  SecretManagerCredentialStore,
  LocalFileCredentialStore,
  NoopCredentialStore,
  isLocalFileStoreAllowed,
  createAlpacaCredentialStore,
  resetAlpacaCredentialStoreCache,
  type StoredAlpacaCredential
} from '../server/credentialStore.js';
import {
  adapterFromStoredCredential,
  hydrateAlpacaAdapterFromStore,
  getAlpacaServerAdapter,
  resetAlpacaServerAdapter,
  ALPACA_PAPER_BASE_URL,
  ALPACA_LIVE_BASE_URL
} from '../server/adapters/alpacaAdapter.js';

function paperRecord(overrides: Partial<StoredAlpacaCredential> = {}): StoredAlpacaCredential {
  return {
    apiKey: 'PKPAPER1234567890',
    apiSecret: 'paper-secret-1234567890',
    environment: 'PAPER',
    baseUrl: ALPACA_PAPER_BASE_URL,
    operatorEmail: 'operator@example.com',
    updatedAt: new Date().toISOString(),
    ...overrides
  };
}

function fakeSecretClient(initial?: unknown) {
  const versions: string[] = [];
  let latest = initial;
  return {
    versions,
    async accessSecretVersion(_req: { name: string }) {
      if (latest === undefined) {
        const err: any = new Error('not found');
        err.code = 5;
        throw err;
      }
      const text = typeof latest === 'string' ? latest : JSON.stringify(latest);
      return [{ payload: { data: Buffer.from(text, 'utf8') } }];
    },
    async addSecretVersion(req: { parent: string; payload: { data: Buffer } }) {
      versions.push(Buffer.from(req.payload.data).toString('utf8'));
      latest = req.payload.data.toString('utf8');
      return [{}];
    }
  };
}

test('durable Alpaca credential store', async (t) => {
  await t.test('normalizeStoredCredential rejects revoked/incomplete records', () => {
    assert.equal(normalizeStoredCredential({ revoked: true }), null);
    assert.equal(normalizeStoredCredential({ apiKey: 'x' }), null);
    assert.equal(normalizeStoredCredential(null), null);
    const ok = normalizeStoredCredential({ apiKey: 'K', apiSecret: 'S', environment: 'LIVE' });
    assert.ok(ok);
    assert.equal(ok!.environment, 'LIVE');
    assert.equal(ok!.baseUrl, ALPACA_LIVE_BASE_URL);
  });

  await t.test('Secret Manager store reads, writes and revokes versions', async () => {
    const client = fakeSecretClient();
    const store = new SecretManagerCredentialStore('proj', 'sec', client as any);
    assert.equal(await store.get(), null, 'missing secret reads as no credential');

    await store.set(paperRecord());
    const loaded = await store.get();
    assert.equal(loaded?.apiKey, 'PKPAPER1234567890');
    assert.equal(loaded?.environment, 'PAPER');

    await store.delete();
    assert.equal(await store.get(), null, 'revocation tombstone supersedes the credential');
    assert.equal(client.versions.length, 2, 'set + revoke each add one version');
  });

  await t.test('environment is bound to the stored record, not to ALPACA_ENV', async () => {
    const prev = process.env.ALPACA_ENV;
    process.env.ALPACA_ENV = 'LIVE';
    try {
      const store = new SecretManagerCredentialStore('proj', 'sec', fakeSecretClient(paperRecord()) as any);
      const loaded = await store.get();
      assert.equal(loaded!.environment, 'PAPER');
      assert.equal(loaded!.baseUrl, ALPACA_PAPER_BASE_URL, 'a saved Paper key must never bind LIVE');
    } finally {
      if (prev === undefined) delete process.env.ALPACA_ENV; else process.env.ALPACA_ENV = prev;
    }
  });

  await t.test('local file store is disabled in production unless explicitly opted in', () => {
    const prevEnv = process.env.NODE_ENV;
    const prevOpt = process.env.ALPACA_ALLOW_LOCAL_FILE;
    try {
      process.env.NODE_ENV = 'production';
      delete process.env.ALPACA_ALLOW_LOCAL_FILE;
      assert.equal(isLocalFileStoreAllowed(), false);
      process.env.ALPACA_ALLOW_LOCAL_FILE = 'true';
      assert.equal(isLocalFileStoreAllowed(), true);
    } finally {
      if (prevEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = prevEnv;
      if (prevOpt === undefined) delete process.env.ALPACA_ALLOW_LOCAL_FILE; else process.env.ALPACA_ALLOW_LOCAL_FILE = prevOpt;
    }
  });

  await t.test('store selection: Secret Manager only when explicitly named', () => {
    const prev = {
      secret: process.env.ALPACA_CREDENTIALS_SECRET,
      project: process.env.GOOGLE_CLOUD_PROJECT,
      firebase: process.env.FIREBASE_PROJECT_ID,
      vaultKey: process.env.MARINEDRIVE_CREDENTIAL_ENCRYPTION_KEY,
      vaultSecret: process.env.MARINEDRIVE_CREDENTIAL_ENCRYPTION_SECRET,
      env: process.env.NODE_ENV
    };
    try {
      delete process.env.ALPACA_CREDENTIALS_SECRET;
      delete process.env.GOOGLE_CLOUD_PROJECT;
      delete process.env.FIREBASE_PROJECT_ID;
      delete process.env.MARINEDRIVE_CREDENTIAL_ENCRYPTION_KEY;
      delete process.env.MARINEDRIVE_CREDENTIAL_ENCRYPTION_SECRET;
      process.env.NODE_ENV = 'production';
      resetAlpacaCredentialStoreCache();
      assert.equal(createAlpacaCredentialStore().kind, 'NONE', 'production with no durable store is NONE, not the ephemeral file');

      process.env.ALPACA_CREDENTIALS_SECRET = 'marinedrive-alpaca-credentials';
      process.env.GOOGLE_CLOUD_PROJECT = 'proj';
      resetAlpacaCredentialStoreCache();
      assert.equal(createAlpacaCredentialStore().kind, 'SECRET_MANAGER');

      process.env.NODE_ENV = 'development';
      delete process.env.ALPACA_CREDENTIALS_SECRET;
      resetAlpacaCredentialStoreCache();
      assert.equal(createAlpacaCredentialStore().kind, 'LOCAL_FILE');
    } finally {
      for (const [k, v] of Object.entries({
        ALPACA_CREDENTIALS_SECRET: prev.secret,
        GOOGLE_CLOUD_PROJECT: prev.project,
        FIREBASE_PROJECT_ID: prev.firebase,
        MARINEDRIVE_CREDENTIAL_ENCRYPTION_KEY: prev.vaultKey,
        MARINEDRIVE_CREDENTIAL_ENCRYPTION_SECRET: prev.vaultSecret,
        NODE_ENV: prev.env
      })) {
        if (v === undefined) delete process.env[k]; else process.env[k] = v;
      }
      resetAlpacaCredentialStoreCache();
    }
  });

  await t.test('adapterFromStoredCredential reports DURABLE and correct binding', () => {
    const adapter = adapterFromStoredCredential(paperRecord());
    assert.equal(adapter.credentialSource, 'DURABLE');
    assert.equal(adapter.isPaper, true);
    assert.equal(adapter.baseUrl, ALPACA_PAPER_BASE_URL);
    assert.equal(adapter.maskedKey, 'PKP***890');
  });

  await t.test('boot hydration restores the durable adapter; reset falls back', async () => {
    const store = new SecretManagerCredentialStore('proj', 'sec', fakeSecretClient(paperRecord()) as any);
    const restored = await hydrateAlpacaAdapterFromStore(store);
    assert.equal(restored, true);
    assert.equal(getAlpacaServerAdapter().credentialSource, 'DURABLE');
    assert.equal(getAlpacaServerAdapter().isPaper, true);

    resetAlpacaServerAdapter();
    assert.notEqual(getAlpacaServerAdapter().credentialSource, 'DURABLE');
  });

  await t.test('restart simulation: saved credential survives a new process/hydration', async () => {
    const client = fakeSecretClient();
    await new SecretManagerCredentialStore('proj', 'sec', client as any)
      .set(paperRecord({ apiKey: 'PKRESTART0000000000', apiSecret: 'restart-secret' }));

    // A fresh process builds a fresh store over the same secret backend.
    const restored = await hydrateAlpacaAdapterFromStore(
      new SecretManagerCredentialStore('proj', 'sec', client as any)
    );
    assert.equal(restored, true, 'boot hydration must restore across a restart');
    assert.equal(getAlpacaServerAdapter().credentialSource, 'DURABLE');
    assert.equal(getAlpacaServerAdapter().apiKey, 'PKRESTART0000000000');
    assert.equal(getAlpacaServerAdapter().isPaper, true);
    resetAlpacaServerAdapter();
  });

  await t.test('noop store never silently pretends to save', async () => {
    const store = new NoopCredentialStore();
    await assert.rejects(() => store.set(paperRecord()), /No durable credential store/);
    assert.equal(await store.get(), null);
  });

  await t.test('local file store round-trips in a temp data dir', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const tmp = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'alpaca-store-'));
    const prevCwd = process.cwd();
    const prevDataDir = process.env.MARINEDRIVE_DATA_DIR;
    const prevGoldDir = process.env.GOLDENGATE_DATA_DIR;
    const dataDir = path.join(tmp, 'data');
    process.chdir(tmp);
    process.env.MARINEDRIVE_DATA_DIR = dataDir;
    delete process.env.GOLDENGATE_DATA_DIR;
    try {
      const store = new LocalFileCredentialStore();
      await store.set(paperRecord());
      const loaded = await store.get();
      assert.equal(loaded?.apiKey, 'PKPAPER1234567890');
      const onDisk = JSON.parse(fs.readFileSync(path.join(dataDir, 'alpaca_credentials.json'), 'utf8'));
      assert.equal(onDisk.environment, 'PAPER');
      await store.delete();
      assert.equal(await store.get(), null);
    } finally {
      process.chdir(prevCwd);
      if (prevDataDir === undefined) delete process.env.MARINEDRIVE_DATA_DIR; else process.env.MARINEDRIVE_DATA_DIR = prevDataDir;
      if (prevGoldDir === undefined) delete process.env.GOLDENGATE_DATA_DIR; else process.env.GOLDENGATE_DATA_DIR = prevGoldDir;
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
