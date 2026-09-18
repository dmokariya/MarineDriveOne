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
  resetAlpacaServerAdapter
} from '../server/adapters/alpacaAdapter.js';

test('Alpaca credentials resolution and persistence', async (t) => {
  const credentialsFilePath = path.join(process.cwd(), 'data', 'alpaca_credentials.json');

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
});
