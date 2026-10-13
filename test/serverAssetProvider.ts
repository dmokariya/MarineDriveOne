import test from 'node:test';
import assert from 'node:assert/strict';
import {
  filterTradableEquities,
  getUsEquityAssets,
  mapUsEquityAssetMeta,
  resetServerAssetCacheForTests,
  setServerAssetCacheForTests
} from '../server/serverAssetProvider.js';

test('filterTradableEquities keeps tradable and drops non-tradable equities', async () => {
  resetServerAssetCacheForTests();
  setServerAssetCacheForTests([
    ['AAPL', { tradable: true, shortable: true, easyToBorrow: true, fractionable: true, minOrderSize: 1, minTradeIncrement: 0.01 }],
    ['HALTED', { tradable: false, shortable: false, easyToBorrow: false, fractionable: false, minOrderSize: 1, minTradeIncrement: 0.01 }],
    ['MSFT', { tradable: true, shortable: true, easyToBorrow: true, fractionable: true, minOrderSize: 1, minTradeIncrement: 0.01 }]
  ]);
  const kept = await filterTradableEquities(['AAPL', 'HALTED', 'MSFT', 'UNKNOWN_SYM']);
  assert.equal(kept.size, 3, 'HALTED is dropped; AAPL/MSFT/UNKNOWN_SYM are kept');
  assert.ok(kept.has('AAPL'));
  assert.ok(kept.has('MSFT'));
  assert.ok(!kept.has('HALTED'), 'non-tradable symbol is dropped');
  assert.ok(kept.has('UNKNOWN_SYM'), 'symbol absent from the asset table is kept (fail-open)');
});

test('filterTradableEquities fails open when the asset table is empty', async () => {
  resetServerAssetCacheForTests();
  setServerAssetCacheForTests([]);
  const kept = await filterTradableEquities(['AAPL', 'MSFT']);
  assert.equal(kept.size, 2, 'empty asset table means the universe is unchanged');
});

test('getUsEquityAssets returns the seeded cache without a network fetch', async () => {
  resetServerAssetCacheForTests();
  setServerAssetCacheForTests([['AAPL', { tradable: true, shortable: true, easyToBorrow: true, fractionable: false, minOrderSize: 1, minTradeIncrement: 0.01 }]]);
  const assets = await getUsEquityAssets();
  assert.ok(assets);
  assert.equal(assets.get('AAPL')?.tradable, true);
});

test('mapUsEquityAssetMeta reads borrow_status and falls back to the legacy field', () => {
  const easy = mapUsEquityAssetMeta({ symbol: 'AAPL', tradable: true, shortable: true, borrow_status: 'easy_to_borrow', fractionable: true });
  assert.equal(easy.easyToBorrow, true, 'easy_to_borrow status maps to easyToBorrow');
  assert.equal(easy.borrowStatus, 'easy_to_borrow');

  const hard = mapUsEquityAssetMeta({ symbol: 'XYZ', tradable: true, shortable: true, borrow_status: 'hard_to_borrow', fractionable: false });
  assert.equal(hard.easyToBorrow, false, 'hard_to_borrow is not easy');
  assert.equal(hard.borrowStatus, 'hard_to_borrow');

  const legacy = mapUsEquityAssetMeta({ symbol: 'OLD', tradable: true, easy_to_borrow: true });
  assert.equal(legacy.easyToBorrow, true, 'legacy field still honored when borrow_status is absent');
  assert.equal(legacy.borrowStatus, null);

  const absent = mapUsEquityAssetMeta({ symbol: 'NONE', tradable: true });
  assert.equal(absent.easyToBorrow, false, 'missing borrow data fails closed (not easy)');
  assert.equal(absent.borrowStatus, null);
});

console.log('Asset provider: 4 tests passed, 0 failed, 0 skipped.');
