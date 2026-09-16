/**
 * Option open-interest enrichment proof.
 *
 * Alpaca option snapshots do not carry open interest, so the adapter resolves it
 * from the option-contracts list. This proves:
 *   1. OI is read from the contracts endpoint (string field coerced to number).
 *   2. Results are cached per OCC symbol (no refetch on the second call).
 *   3. Symbols with no resolvable OI are omitted (fail-closed), not zero-filled.
 *
 * Network is mocked; no credentials or live Alpaca session required.
 */
import assert from 'node:assert/strict';
import { AlpacaServerAdapter } from '../server/adapters/alpacaAdapter.js';

let fetchCalls = 0;
const requestedUrls: string[] = [];
const originalFetch = globalThis.fetch;

(globalThis as any).fetch = async (url: string) => {
  fetchCalls += 1;
  requestedUrls.push(String(url));
  const body = {
    option_contracts: [
      { symbol: 'AAPL250620C00100000', open_interest: '237' },
      { symbol: 'AAPL250620C00105000', open_interest: '0' },
      { symbol: 'AAPL250620P00100000', open_interest: 'abc' }
    ],
    next_page_token: null
  };
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
};

try {
  const adapter = new AlpacaServerAdapter({
    apiKey: 'test-key',
    apiSecret: 'test-secret',
    baseUrlOverride: 'https://paper-api.test'
  });

  const first = await adapter.getOpenInterest(['AAPL250620C00100000', 'AAPL250620C00105000', 'AAPL250620P00100000']);
  assert.equal(first['AAPL250620C00100000'], 237, 'open interest string is coerced to a number');
  assert.equal(first['AAPL250620C00105000'], 0, 'zero open interest is preserved (not treated as missing)');
  assert.equal('AAPL250620P00100000' in first, false, 'non-numeric OI is omitted (fail-closed, never zero-filled)');
  assert.equal(fetchCalls, 1, 'one contracts fetch resolves the whole underlying');

  const callsAfterFirst = fetchCalls;
  const second = await adapter.getOpenInterest(['AAPL250620C00100000']);
  assert.equal(second['AAPL250620C00100000'], 237, 'cached OI is returned');
  assert.equal(fetchCalls, callsAfterFirst, 'second lookup is served from cache (no refetch)');
  assert.ok(requestedUrls[0].includes('/v2/options/contracts'), 'OI is read from the option-contracts endpoint');

  const unknown = await adapter.getOpenInterest(['ZZZZ250620C00100000']);
  assert.equal('ZZZZ250620C00100000' in unknown, false, 'unknown symbol resolves to no OI');

  console.log('Alpaca option open interest: assertions passed (contracts-sourced, cached, fail-closed).');
} finally {
  globalThis.fetch = originalFetch;
}
