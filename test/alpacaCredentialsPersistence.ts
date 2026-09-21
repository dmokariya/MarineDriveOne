import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  resolveAlpacaCredentials,
  maskAlpacaKey,
  saveAlpacaCredentialsFile,
  deleteAlpacaCredentialsFile,
  getAlpacaServerAdapter,
  resetAlpacaServerAdapter,
  normalizeAlpacaBaseUrl,
  ALPACA_PAPER_BASE_URL,
  ALPACA_LIVE_BASE_URL
} from '../server/adapters/alpacaAdapter.js';
import { getMarineDriveDataDir } from '../server/dataDir.js';

test('Alpaca credentials resolution and persistence', async (t) => {
  const credentialsFilePath = path.join(getMarineDriveDataDir(), 'alpaca_credentials.json');

  // Backup any existing credentials file if present
  let existingBackup: string | null = null;
  if (fs.existsSync(credentialsFilePath)) {
    existingBackup = fs.readFileSync(credentialsFilePath, 'utf8');
  }

  t.after(() => {
    // Restore original file or remove test file
    if (existingBackup !== null) {
      fs.writeFileSync(credentialsFilePath, existingBackup, { mode: 0o600 });
    } else if (fs.existsSync(credentialsFilePath)) {
      fs.unlinkSync(credentialsFilePath);
    }
  });

  await t.test('maskAlpacaKey safely masks long and short keys', () => {
    assert.equal(maskAlpacaKey('PK1234567890ABCDEF'), 'PK1***DEF');
    assert.equal(maskAlpacaKey('ABC'), '***');
    assert.equal(maskAlpacaKey(''), 'NOT_CONFIGURED');
  });

  await t.test('resolves from explicit configuration with highest priority', () => {
    const creds = resolveAlpacaCredentials({
      apiKey: 'EXPLICIT_KEY_123',
      apiSecret: 'EXPLICIT_SECRET_456',
      isPaper: true
    });
    assert.equal(creds.source, 'CONFIG');
    assert.equal(creds.apiKey, 'EXPLICIT_KEY_123');
    assert.equal(creds.apiSecret, 'EXPLICIT_SECRET_456');
    assert.equal(creds.isPaper, true);
  });

  await t.test('saveAlpacaCredentialsFile persists and deleteAlpacaCredentialsFile removes cleanly', () => {
    saveAlpacaCredentialsFile({
      apiKey: 'SAVED_TEST_KEY_999',
      apiSecret: 'SAVED_TEST_SECRET_888',
      environment: 'PAPER'
    });

    assert.ok(fs.existsSync(credentialsFilePath));
    const parsed = JSON.parse(fs.readFileSync(credentialsFilePath, 'utf8'));
    assert.equal(parsed.apiKey, 'SAVED_TEST_KEY_999');
    assert.equal(parsed.apiSecret, 'SAVED_TEST_SECRET_888');
    assert.equal(parsed.environment, 'PAPER');

    // Clean up
    deleteAlpacaCredentialsFile();
    assert.ok(!fs.existsSync(credentialsFilePath));
  });

  await t.test('resetAlpacaServerAdapter returns fresh adapter singleton', () => {
    const a1 = getAlpacaServerAdapter();
    const a2 = resetAlpacaServerAdapter();
    const a3 = getAlpacaServerAdapter();
    assert.ok(a1 !== a2, 'reset should produce a new instance');
    assert.equal(a2, a3, 'subsequent calls should return the new singleton');
  });

  await t.test('normalizeAlpacaBaseUrl allow-lists only the two genuine Alpaca hosts', () => {
    assert.equal(normalizeAlpacaBaseUrl('https://paper-api.alpaca.markets'), ALPACA_PAPER_BASE_URL);
    assert.equal(normalizeAlpacaBaseUrl('https://api.alpaca.markets/'), ALPACA_LIVE_BASE_URL);
    assert.equal(normalizeAlpacaBaseUrl('  https://API.ALPACA.MARKETS  '), ALPACA_LIVE_BASE_URL);
    assert.equal(normalizeAlpacaBaseUrl('https://evil.example.com'), null);
    assert.equal(normalizeAlpacaBaseUrl('http://api.alpaca.markets'), null);
    assert.equal(normalizeAlpacaBaseUrl(''), null);
    assert.equal(normalizeAlpacaBaseUrl(undefined), null);
  });

  await t.test('explicit PAPER choice is honored even when ALPACA_ENV=LIVE', () => {
    const prev = process.env.ALPACA_ENV;
    process.env.ALPACA_ENV = 'LIVE';
    try {
      const creds = resolveAlpacaCredentials({
        apiKey: 'PK_PAPER_123',
        apiSecret: 'PAPER_SECRET_123',
        isPaper: true
      });
      assert.equal(creds.isPaper, true);
      assert.equal(creds.baseUrl, ALPACA_PAPER_BASE_URL);
    } finally {
      if (prev === undefined) delete process.env.ALPACA_ENV;
      else process.env.ALPACA_ENV = prev;
    }
  });

  await t.test('a live endpoint forces isPaper=false regardless of the requested environment', () => {
    const creds = resolveAlpacaCredentials({
      apiKey: 'AK_LIVE_123',
      apiSecret: 'LIVE_SECRET_123',
      isPaper: true,
      baseUrlOverride: ALPACA_LIVE_BASE_URL
    });
    assert.equal(creds.isPaper, false);
    assert.equal(creds.baseUrl, ALPACA_LIVE_BASE_URL);
  });

  await t.test('saveAlpacaCredentialsFile persists the endpoint and derives environment from it', () => {
    saveAlpacaCredentialsFile({
      apiKey: 'AK_LIVE_777',
      apiSecret: 'SECRET_777',
      environment: 'PAPER',
      baseUrl: 'https://api.alpaca.markets/'
    });
    const parsed = JSON.parse(fs.readFileSync(credentialsFilePath, 'utf8'));
    assert.equal(parsed.environment, 'LIVE');
    assert.equal(parsed.isPaper, false);
    assert.equal(parsed.baseUrl, ALPACA_LIVE_BASE_URL);
    deleteAlpacaCredentialsFile();
  });

  await t.test('stored endpoint is read back by resolution when no env keys are set', () => {
    const saved: Record<string, string | undefined> = {};
    const envNames = ['ALPACA_API_KEY', 'APCA_API_KEY_ID', 'ALPACA_KEY_ID', 'APCA_API_KEY', 'VITE_ALPACA_API_KEY',
      'ALPACA_API_SECRET', 'APCA_API_SECRET_KEY', 'ALPACA_SECRET_KEY', 'APCA_API_SECRET', 'VITE_ALPACA_API_SECRET', 'ALPACA_ENV'];
    for (const name of envNames) {
      saved[name] = process.env[name];
      delete process.env[name];
    }
    try {
      saveAlpacaCredentialsFile({
        apiKey: 'PK_PAPER_555',
        apiSecret: 'SECRET_555',
        environment: 'PAPER',
        baseUrl: 'https://paper-api.alpaca.markets'
      });
      const resolved = resolveAlpacaCredentials();
      assert.equal(resolved.source, 'FILE');
      assert.equal(resolved.baseUrl, ALPACA_PAPER_BASE_URL);
      assert.equal(resolved.isPaper, true);
    } finally {
      for (const name of envNames) {
        if (saved[name] === undefined) delete process.env[name];
        else process.env[name] = saved[name];
      }
      deleteAlpacaCredentialsFile();
    }
  });

  await t.test('credential save pins ALPACA_ENV in lockstep with the verified environment', () => {
    const source = fs.readFileSync(new URL('../server/routes/alpacaRoutes.ts', import.meta.url), 'utf8');
    assert.ok(
      /process\.env\.ALPACA_ENV\s*=\s*environment/.test(source),
      'the credentials route must set ALPACA_ENV to the resolved environment (PAPER/LIVE) on save'
    );
  });
});
