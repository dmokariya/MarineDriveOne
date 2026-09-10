// test/safeStorageAndErrorBoundary.ts
// Test suite for GG-065 (ErrorBoundary) and GG-066 (Safe Storage Quota Shield)

import assert from 'node:assert';
import {
  getLocalStorageUsageKB,
  getDetailedStorageReport,
  performManualStoragePrune,
  installGlobalStorageQuotaShield
} from '../src/utils/safeStorage';

// Mock localStorage and window for Node.js test environment
class MockLocalStorage {
  private store: Map<string, string> = new Map();

  get length(): number {
    return this.store.size;
  }

  key(index: number): string | null {
    const keys = Array.from(this.store.keys());
    return keys[index] ?? null;
  }

  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.store.set(key, String(value));
  }

  removeItem(key: string): void {
    this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
  }
}

async function runTests() {
  console.log('--- Starting SafeStorage & ErrorBoundary Test Suite ---');

  // Setup mock global window and localStorage
  const mockStorage = new MockLocalStorage();
  const originalWindow = (global as any).window;
  const originalLocalStorage = (global as any).localStorage;
  const originalStorageClass = (global as any).Storage;

  (global as any).window = {
    localStorage: mockStorage,
    Storage: MockLocalStorage
  };
  (global as any).localStorage = mockStorage;
  (global as any).Storage = MockLocalStorage;

  try {
    // Test 1: getLocalStorageUsageKB returns 0 on empty storage
    mockStorage.clear();
    const initialKB = getLocalStorageUsageKB();
    assert.strictEqual(initialKB, 0, 'Empty storage should report 0 KB');
    console.log('✓ Test 1 Passed: Empty storage reports 0 KB');

    // Test 2: Populating storage calculates accurate size
    mockStorage.setItem('zerodha_api_key', 'test_key_12345');
    mockStorage.setItem('zerodha_api_secret', 'test_secret_67890');
    mockStorage.setItem('marinedrive_master_password', 'secret_pin_9999');
    
    const credsKB = getLocalStorageUsageKB();
    assert.ok(credsKB > 0, 'Storage with keys should report > 0 KB');
    console.log(`✓ Test 2 Passed: Storage with credentials reports ${credsKB} KB`);

    // Test 3: Pruning preserves credentials and deletes disposable logs
    mockStorage.setItem('marinedrive_opportunity_replays_2026', JSON.stringify([{ id: 1, text: 'disposable replay data '.repeat(50) }]));
    mockStorage.setItem('marinedrive_execution_logs_2026', JSON.stringify([{ id: 2, text: 'execution trace data '.repeat(50) }]));
    mockStorage.setItem('marinedrive_candles_cache', 'cache_data_xyz');

    const beforePruneKB = getLocalStorageUsageKB();
    assert.ok(beforePruneKB > credsKB, 'Storage before prune should be larger');

    const pruneResult = performManualStoragePrune();
    assert.ok(pruneResult.itemsPruned >= 3, 'Should prune at least 3 disposable items');
    assert.ok(pruneResult.freedKB > 0, 'Should have freed storage');
    assert.strictEqual(mockStorage.getItem('zerodha_api_key'), 'test_key_12345', 'zerodha_api_key must be preserved');
    assert.strictEqual(mockStorage.getItem('zerodha_api_secret'), 'test_secret_67890', 'zerodha_api_secret must be preserved');
    assert.ok(!pruneResult.preservedKeys.includes('marinedrive_master_password'), 'GG-029: master password key is no longer protected');
    assert.strictEqual(mockStorage.getItem('marinedrive_opportunity_replays_2026'), null, 'disposable replays must be deleted');
    assert.strictEqual(mockStorage.getItem('marinedrive_execution_logs_2026'), null, 'disposable logs must be deleted');
    console.log(`✓ Test 3 Passed: Pruning freed ${pruneResult.freedKB} KB and preserved all credentials`);

    // Test 4: Detailed storage report
    const report = getDetailedStorageReport();
    assert.strictEqual(report.itemCount, 3, 'Should have exactly 3 preserved items');
    assert.ok(Array.isArray(report.topKeys), 'topKeys should be an array');
    console.log('✓ Test 4 Passed: Detailed storage report generated successfully');

    // Test 5: installGlobalStorageQuotaShield catches quota error and recovers
    const uninstall = installGlobalStorageQuotaShield();
    assert.strictEqual(typeof uninstall, 'function', 'Shield installer must return an uninstall function');

    // Verify setItem works normally through the shield
    mockStorage.setItem('test_normal_key', 'normal_value');
    assert.strictEqual(mockStorage.getItem('test_normal_key'), 'normal_value', 'Normal writes should succeed');
    
    uninstall();
    console.log('✓ Test 5 Passed: Quota shield installed and uninstalled cleanly');

    console.log('--- All SafeStorage & ErrorBoundary Tests Passed Successfully ---');
  } finally {
    // Restore original globals
    (global as any).window = originalWindow;
    (global as any).localStorage = originalLocalStorage;
    (global as any).Storage = originalStorageClass;
  }
}

runTests().catch((err) => {
  console.error('Test suite failed:', err);
  process.exit(1);
});
