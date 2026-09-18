// Feed auto-selection (SIP when entitled) and the equity-only stream subscribe.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AlpacaServerAdapter,
  applyEntitledDataFeed
} from '../server/adapters/alpacaAdapter.js';
import { buildSubscribePayload } from '../server/utils/alpacaStream.js';

function adapter() {
  return new AlpacaServerAdapter({ apiKey: 'PKTEST', apiSecret: 'secret', isPaper: true });
}

test('Alpaca feed selection and equity-only subscribe', async (t) => {
  const prevFeed = process.env.ALPACA_DATA_FEED;
  const prevFetch = globalThis.fetch;
  t.after(() => {
    if (prevFeed === undefined) delete process.env.ALPACA_DATA_FEED; else process.env.ALPACA_DATA_FEED = prevFeed;
    globalThis.fetch = prevFetch;
  });

  await t.test('option symbols are never subscribed on the equity socket', () => {
    const payload = buildSubscribePayload(['spy', 'SPY250919C00580000', 'QQQ', 'SPY'], 30) as { trades: string[] };
    assert.deepEqual(payload.trades, ['SPY', 'QQQ']);
    const onlyOptions = buildSubscribePayload(['SPY250919C00580000'], 30) as { trades: string[] };
    assert.deepEqual(onlyOptions.trades, [], 'all-option set yields an empty subscribe (never sent)');
  });

  await t.test('explicit ALPACA_DATA_FEED is honored without probing', async () => {
    let called = false;
    globalThis.fetch = (async () => { called = true; return { ok: true } as Response; }) as typeof fetch;

    process.env.ALPACA_DATA_FEED = 'IEX';
    assert.equal(await applyEntitledDataFeed(adapter()), 'IEX');
    assert.equal(called, false, 'explicit IEX must not probe');

    process.env.ALPACA_DATA_FEED = 'SIP';
    assert.equal(await applyEntitledDataFeed(adapter()), 'SIP');
  });

  await t.test('unset feed auto-upgrades to SIP when the account is entitled', async () => {
    delete process.env.ALPACA_DATA_FEED;
    globalThis.fetch = (async () => ({ ok: true, status: 200 } as Response)) as typeof fetch;
    const a = adapter();
    assert.equal(a.dataFeed, 'IEX');
    assert.equal(await applyEntitledDataFeed(a), 'SIP');
    assert.equal(a.feedTier, 'SIP_CORE');
    assert.match(a.wsUrl, /\/v2\/sip$/);
  });

  await t.test('unset feed stays IEX when SIP is not entitled (403)', async () => {
    delete process.env.ALPACA_DATA_FEED;
    globalThis.fetch = (async () => ({ ok: false, status: 403 } as Response)) as typeof fetch;
    const a = adapter();
    assert.equal(await applyEntitledDataFeed(a), 'IEX');
    assert.equal(a.feedTier, 'IEX_FREE');
  });

  await t.test('probe failure keeps the current feed (fail-soft)', async () => {
    delete process.env.ALPACA_DATA_FEED;
    globalThis.fetch = (async () => { throw new Error('network'); }) as unknown as typeof fetch;
    assert.equal(await applyEntitledDataFeed(adapter()), 'IEX');
  });

  await t.test('option snapshots request OPRA by default, fall back to indicative on 403', async () => {
    const feeds: string[] = [];
    globalThis.fetch = (async (url: string) => {
      const feed = new URL(String(url)).searchParams.get('feed') || '';
      feeds.push(feed);
      if (feed === 'opra') return { ok: false, status: 403, json: async () => ({}) } as Response;
      return { ok: true, status: 200, json: async () => ({ snapshots: { SPY260116C00600000: { latestQuote: { bp: 1, ap: 1.1 } } } }) } as Response;
    }) as typeof fetch;

    const snap = await adapter().getOptionSnapshot('SPY260116C00600000');
    assert.deepEqual(feeds, ['opra', 'indicative'], 'OPRA must be requested first, then indicative fallback');
    assert.ok(snap, 'fallback returns the snapshot');
  });

  await t.test('historical bars fall back from SIP to IEX on 403', async () => {
    const feeds: string[] = [];
    globalThis.fetch = (async (url: string) => {
      const feed = new URL(String(url)).searchParams.get('feed') || '';
      feeds.push(feed);
      if (feed === 'sip') return { ok: false, status: 403, text: async () => 'not entitled' } as Response;
      return { ok: true, status: 200, json: async () => ({ bars: [{ t: '2026-06-15T04:00:00Z', o: 1, h: 2, l: 0.5, c: 1.5, v: 100 }] }) } as Response;
    }) as typeof fetch;

    const a = adapter();
    a.setDataFeed('SIP');
    const data = await a.getHistoricalBars('SPY', '1Day', 10);
    assert.deepEqual(feeds, ['sip', 'iex'], 'SIP 403 must retry with IEX');
    assert.equal(data.bars.length, 1);
  });
});
