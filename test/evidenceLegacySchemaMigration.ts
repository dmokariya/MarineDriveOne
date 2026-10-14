import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import initSqlJs from 'sql.js';

// GG-MD-L10N-002: the exact pre-rename schema (NOT NULL `*_inr` money columns,
// no `*_usd` columns). The INR→USD rename added `*_usd` with a 0 default but left
// the legacy NOT NULL columns unpopulated, so every insert failed.
const LEGACY_SCHEMA = `CREATE TABLE empirical_trade_outcomes (
  id TEXT PRIMARY KEY,
  user_id TEXT DEFAULT 'default_user',
  trading_mode TEXT DEFAULT 'SHADOW',
  is_execution_verified INTEGER DEFAULT 0,
  quote_source TEXT DEFAULT 'UNVERIFIED',
  depth_available INTEGER DEFAULT 0,
  execution_quality TEXT DEFAULT 'UNVERIFIED_LTP',
  strategy_version TEXT NOT NULL,
  symbol TEXT NOT NULL,
  category TEXT NOT NULL,
  underlying TEXT DEFAULT 'UNKNOWN',
  instrument_type TEXT DEFAULT 'UNKNOWN',
  option_type TEXT DEFAULT 'UNKNOWN',
  position_side TEXT DEFAULT 'UNKNOWN',
  expiry_class TEXT DEFAULT 'UNKNOWN',
  market_regime TEXT NOT NULL,
  time_bucket TEXT NOT NULL,
  entry_price REAL NOT NULL,
  exit_price REAL NOT NULL,
  quantity INTEGER NOT NULL,
  gross_pnl_inr REAL NOT NULL,
  net_pnl_inr REAL NOT NULL,
  r_multiple REAL NOT NULL,
  costs_inr REAL NOT NULL,
  result TEXT NOT NULL,
  timestamp_ms INTEGER NOT NULL,
  broker_order_id TEXT,
  broker_exit_id TEXT,
  evidence_proof TEXT,
  capital_productivity_metrics TEXT,
  created_at TEXT NOT NULL
);`;

test('pre-rename *_inr schema migrates to USD and evidence recording works again', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'md-legacy-db-'));
  process.env.MARINEDRIVE_DATA_DIR = dir;
  process.env.GOLDENGATE_DATA_DIR = dir;

  const SQL = await initSqlJs();
  const legacy = new SQL.Database();
  legacy.run(LEGACY_SCHEMA);
  legacy.run(
    `INSERT INTO empirical_trade_outcomes
      (id, strategy_version, symbol, category, market_regime, time_bucket, entry_price, exit_price,
       quantity, gross_pnl_inr, net_pnl_inr, r_multiple, costs_inr, result, timestamp_ms, created_at)
     VALUES ('LEG1','ORB_BREAKOUT_V1','AAPL','EQUITY_INTRADAY','BULLISH_TREND','MIDDAY_CONSOLIDATION',
       100,101,1,100,90,0.4,10,'WIN',1758000000000,'2026-09-22T00:00:00.000Z');`
  );
  fs.writeFileSync(path.join(dir, 'trade_evidence.sqlite'), Buffer.from(legacy.export()));

  const store = await import('../server/tradeEvidenceStore.js');
  const db = await store.initTradeEvidenceStore();

  // Legacy value survived the rename: INR 100/90/10 backfilled into USD.
  const leg = store.getOutcomesFromDb({ limit: 10 }).find((r) => r.id === 'LEG1');
  assert.ok(leg, 'legacy row preserved through migration');
  assert.equal(leg!.grossPnlUSD, 100);
  assert.equal(leg!.netPnlUSD, 90);
  assert.equal(leg!.costsUSD, 10);

  // New inserts must succeed (previously "NOT NULL constraint failed: gross_pnl_inr").
  const insert = store.recordOutcomeToDb({
    id: 'NEW1',
    strategyVersion: 'ORB_BREAKOUT_V1',
    symbol: 'AAPL',
    category: 'EQUITY_INTRADAY',
    marketRegime: 'BULLISH_TREND',
    timeBucket: 'MIDDAY_CONSOLIDATION',
    entryPrice: 100,
    exitPrice: 101,
    quantity: 1,
    grossPnlUSD: 12,
    netPnlUSD: 10,
    rMultiple: 0.5,
    costsUSD: 2,
    result: 'WIN',
    timestampMs: Date.now(),
    tradingMode: 'SHADOW'
  } as any, { silent: true });
  assert.equal(insert.success, true, insert.error);

  // The legacy NOT NULL columns are gone, so the schema matches a fresh database.
  const cols = (db.exec('PRAGMA table_info(empirical_trade_outcomes);')[0].values as unknown[][])
    .map((r) => String(r[1]).toLowerCase());
  assert.equal(cols.includes('gross_pnl_inr'), false);
  assert.equal(cols.includes('net_pnl_inr'), false);
  assert.equal(cols.includes('costs_inr'), false);
  assert.ok(cols.includes('gross_pnl_usd'));
  assert.ok(cols.includes('net_pnl_usd'));
  assert.ok(cols.includes('costs_usd'));

  // Paper-vs-real provenance is persisted and round-trips (labeling only; it does
  // not change learning eligibility).
  assert.ok(cols.includes('is_paper'), 'is_paper column exists');
  const paperInsert = store.recordOutcomeToDb({
    id: 'PAPER1', strategyVersion: 'ORB_BREAKOUT_V1', symbol: 'AAPL', category: 'EQUITY_INTRADAY',
    marketRegime: 'BULLISH_TREND', timeBucket: 'MIDDAY_CONSOLIDATION', entryPrice: 100, exitPrice: 101,
    quantity: 1, grossPnlUSD: 2, netPnlUSD: 1, rMultiple: 0.2, costsUSD: 1, result: 'WIN',
    timestampMs: Date.now(), tradingMode: 'LIVE', isPaper: true
  } as any, { silent: true });
  assert.equal(paperInsert.success, true, paperInsert.error);
  const paperRow = store.getOutcomesFromDb({ limit: 50 }).find((r) => r.id === 'PAPER1');
  assert.equal(paperRow?.isPaper, true, 'paper provenance round-trips');
});
