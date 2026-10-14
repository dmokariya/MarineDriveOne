// server/tradeEvidenceStore.ts
// Server-side Persistent SQLite Database for Broker-Confirmed Empirical Trade Evidence
// Powered by sql.js with disk persistence in data/trade_evidence.sqlite

import fs from 'fs';
import path from 'path';
import initSqlJs from 'sql.js';
import type { Database } from 'sql.js';
import { hasCompleteShadowEvidenceProof, isTrustedLearningOutcome } from '../src/utils/shadowEvidence.js';
import { istDateKey as getIstDateKey } from '../src/utils/istClock.js';
import { EVIDENCE_CONFIG_FREEZE_VERSION } from '../src/utils/outcomeProvenance.js';
import type { CapitalProductivityMetrics } from '../src/utils/capitalProductivityMetrics.js';
import { resolveStrategyVersion } from '../src/utils/strategyAttribution.js';
import { nonForwardProvenanceReason } from '../src/utils/forwardEvidenceGuard.js';
import { resultLabelVersionFor, RESULT_LABEL_CUTOVER_MS, type TradeResultLabelVersion } from '../src/utils/tradeResult.js';
import { activeLearningEpochStartMs } from '../src/utils/learningEpoch.js';

/**
 * Owner id stamped on outcomes recorded by the server-owned AutoTrader executor,
 * which runs without a request/operator context. Reporting that is scoped to a
 * signed-in operator must explicitly include these server-owned rows, otherwise
 * server SHADOW evidence is invisible to the operator's EOD learning counters.
 */
export const SERVER_OWNED_USER_ID = 'default_user';

export interface DbEmpiricalOutcome {
  id: string;
  userId?: string;
  tradingMode?: 'LIVE' | 'SHADOW' | string;
  isExecutionVerified?: boolean;
  quoteSource?: string;
  depthAvailable?: boolean;
  executionQuality?: 'VERIFIED_DEPTH' | 'UNVERIFIED_LTP' | string;
  strategyVersion: string;
  symbol: string;
  category: 'INDEX_FNO' | 'STOCK_FNO' | 'EQUITY_INTRADAY' | string;
  underlying?: string;
  instrumentType?: string;
  optionType?: string;
  positionSide?: string;
  expiryClass?: string;
  marketRegime: 'BULLISH_TREND' | 'BEARISH_TREND' | 'CHOPPY_SIDEWAYS' | 'HIGH_VOLATILITY' | string;
  timeBucket: 'OPENING_ORB' | 'MIDDAY_CONSOLIDATION' | 'AFTERNOON_TREND' | string;
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  grossPnlUSD: number;
  netPnlUSD: number;
  rMultiple: number;
  costsUSD: number;
  result: 'WIN' | 'LOSS' | 'BREAKEVEN';
  timestampMs: number;
  brokerOrderId?: string;
  brokerExitId?: string;
  origin?: 'MANUAL' | 'AUTO' | string;
  /** Evidence book: 'FULL' (default) or 'LITE' (isolated research book, never trusted). */
  book?: 'FULL' | 'LITE' | string;
  /**
   * True when the fill came from a PAPER broker account (mode LIVE + isPaper).
   * Labeling/provenance only: distinguishes paper from real-capital LIVE fills
   * (`classifyMarineDriveEvidence`); it does not change learning eligibility.
   */
  isPaper?: boolean;
  signalId?: string;
  decisionId?: string;
  executionStrategyTag?: string;
  legRoleTag?: string;
  comboGroupId?: string;
  entryOrderId?: string;
  /** Observational: why the position was closed (e.g. TARGET_HIT, STOP_LOSS_HIT,
   *  TRAILING_STOP_HIT, TIME_STOP_EXPIRED). Never affects learning eligibility. */
  exitReason?: string;
  /** Provenance of the `result` label (absolute ±$10 vs risk-relative R band).
   *  Reporting/segmentation only — never affects learning eligibility. */
  resultLabelVersion?: TradeResultLabelVersion;
  createdAt?: string;
  evidenceProof?: {
    entryDepth?: import('../src/utils/depthFill').FillLevel[];
    exitDepth?: import('../src/utils/depthFill').FillLevel[];
    direction: 'BUY' | 'SELL';
    openedAtMs: number;
    instrumentToken: number | string;
    exitInstrumentToken: number | string;
    lotSizeAtEntry: number;
    bidPriceAtEntry: number;
    askPriceAtEntry: number;
    executableDepthAtEntry?: number;
    bidPriceAtExit: number;
    askPriceAtExit: number;
    executableDepthAtExit?: number;
    entryQuoteTimestampMs: number;
    exitQuoteTimestampMs: number;
    // MD-ALPHABETA-01: underlying reference prices for alpha/beta decomposition.
    underlyingSymbol?: string;
    underlyingEntryPrice?: number;
    underlyingExitPrice?: number;
  };
  capitalProductivityMetrics?: CapitalProductivityMetrics;
  /** Evidence-config generation the outcome was produced under (stamped at creation). */
  evidenceConfigVersion?: string;
  /**
   * MD-XSECT-RESEARCH-01: immutable cross-sectional decision-time context frozen
   * at entry (rank/percentile/decile/cohort/components). Absent on legacy
   * outcomes, which stay UNRANKED — never backfilled from later market data.
   */
  crossSectionalContext?: import('../src/utils/crossSectionalResearch.js').CrossSectionalPersistedContext;
}

export function isLegacySyntheticSeedOutcome(outcome: Pick<DbEmpiricalOutcome, 'id' | 'brokerOrderId'>): boolean {
  return String(outcome.id || '').startsWith('HIST-') &&
    String(outcome.brokerOrderId || '').startsWith('HIST_');
}

const DATA_DIR = process.env.MARINEDRIVE_DATA_DIR || process.env.GOLDENGATE_DATA_DIR || path.join(process.cwd(), 'data');
const DB_FILE_PATH = path.join(DATA_DIR, 'trade_evidence.sqlite');

let dbInstance: Database | null = null;

// Columns written by every evidence insert (order must match the VALUES list).
const BASE_INSERT_COLUMNS = [
  'id', 'user_id', 'trading_mode', 'is_execution_verified', 'quote_source', 'depth_available', 'execution_quality',
  'strategy_version', 'symbol', 'category', 'underlying', 'instrument_type', 'option_type', 'position_side', 'expiry_class', 'market_regime', 'time_bucket',
  'entry_price', 'exit_price', 'quantity', 'gross_pnl_usd', 'net_pnl_usd',
  'r_multiple', 'costs_usd', 'result', 'timestamp_ms', 'broker_order_id',
  'broker_exit_id', 'origin', 'book', 'signal_id', 'decision_id', 'execution_strategy_tag',
  'leg_role_tag', 'combo_group_id', 'entry_order_id', 'evidence_proof', 'capital_productivity_metrics', 'cross_sectional_context', 'exit_reason', 'result_label_version', 'is_paper', 'created_at'
];
// Legacy NOT NULL money columns that a very old SQLite could not DROP. When set,
// inserts must supply them (with the canonical USD value) or every evidence write
// fails and learning silently stops.
const LEGACY_NOT_NULL_COLUMNS: string[] = [];

/**
 * Initialize the SQLite database and create schema
 */
export async function initTradeEvidenceStore(): Promise<Database> {
  if (dbInstance) return dbInstance;

  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }

  let SQL: any;
  try {
    const possibleWasmPaths = [
      path.join(process.cwd(), 'node_modules/sql.js/dist/sql-wasm.wasm'),
      path.join(process.cwd(), 'dist/sql-wasm.wasm'),
    ];
    const foundWasm = possibleWasmPaths.find(p => fs.existsSync(p));
    SQL = await initSqlJs(foundWasm ? { locateFile: () => foundWasm } : undefined);
  } catch (sqlInitErr: any) {
    console.warn(`[Trade Evidence SQLite] SQL.js initialization error:`, sqlInitErr.message);
    SQL = await initSqlJs();
  }

  if (fs.existsSync(DB_FILE_PATH)) {
    try {
      const fileBuffer = fs.readFileSync(DB_FILE_PATH);
      if (fileBuffer.length > 0) {
        dbInstance = new SQL.Database(fileBuffer);
        // Verify database integrity
        const quickCheck = dbInstance.exec("PRAGMA quick_check;");
        if (quickCheck && quickCheck[0]?.values?.[0]?.[0] !== 'ok') {
          throw new Error(`Quick check failed: ${JSON.stringify(quickCheck)}`);
        }
        console.log(`[Trade Evidence SQLite] Loaded existing database from ${DB_FILE_PATH}`);
      } else {
        dbInstance = new SQL.Database();
      }
    } catch (err: any) {
      console.warn(`[Trade Evidence SQLite] Database corrupted or unreadable (${err.message}). Preserving it and starting a recoverable replacement.`);
      try {
        if (fs.existsSync(DB_FILE_PATH)) {
          fs.renameSync(DB_FILE_PATH, `${DB_FILE_PATH}.corrupt-${Date.now()}`);
        }
      } catch (preserveErr: any) {
        console.warn(`[Trade Evidence SQLite] Could not preserve malformed file:`, preserveErr.message);
      }
      dbInstance = new SQL.Database();
    }
  } else {
    dbInstance = new SQL.Database();
    console.log(`[Trade Evidence SQLite] Initialized new database at ${DB_FILE_PATH}`);
  }

  // Create immutable empirical trade outcomes table
  dbInstance.run(`
    CREATE TABLE IF NOT EXISTS empirical_trade_outcomes (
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
      gross_pnl_usd REAL NOT NULL,
      net_pnl_usd REAL NOT NULL,
      r_multiple REAL NOT NULL,
      costs_usd REAL NOT NULL,
      result TEXT NOT NULL,
      timestamp_ms INTEGER NOT NULL,
      broker_order_id TEXT,
      broker_exit_id TEXT,
      origin TEXT DEFAULT 'AUTO',
      book TEXT DEFAULT 'FULL',
      evidence_proof TEXT,
      capital_productivity_metrics TEXT,
      cross_sectional_context TEXT,
      exit_reason TEXT,
      result_label_version TEXT,
      created_at TEXT NOT NULL,
      is_paper INTEGER DEFAULT 0,
      archived INTEGER DEFAULT 0,
      archived_at_ms INTEGER
    );
  `);

  // Auto-migrate: check for any missing columns in existing sqlite database files
  try {
    const tableInfo = dbInstance.exec("PRAGMA table_info(empirical_trade_outcomes);");
    const existingCols = new Set<string>();
    if (tableInfo && tableInfo.length > 0 && tableInfo[0].values) {
      for (const row of tableInfo[0].values) {
        if (row[1]) existingCols.add(String(row[1]).toLowerCase());
      }
    }

    const requiredCols: { name: string; type: string; defaultVal: string }[] = [
      { name: 'user_id', type: 'TEXT', defaultVal: "'default_user'" },
      { name: 'trading_mode', type: 'TEXT', defaultVal: "'SHADOW'" },
      { name: 'is_execution_verified', type: 'INTEGER', defaultVal: '0' },
      { name: 'quote_source', type: 'TEXT', defaultVal: "'UNVERIFIED'" },
      { name: 'depth_available', type: 'INTEGER', defaultVal: '0' },
      { name: 'execution_quality', type: 'TEXT', defaultVal: "'UNVERIFIED_LTP'" },
      { name: 'strategy_version', type: 'TEXT', defaultVal: "'ORB_BREAKOUT_V1'" },
      { name: 'symbol', type: 'TEXT', defaultVal: "''" },
      { name: 'category', type: 'TEXT', defaultVal: "'INDEX_FNO'" },
      { name: 'underlying', type: 'TEXT', defaultVal: "'UNKNOWN'" },
      { name: 'instrument_type', type: 'TEXT', defaultVal: "'UNKNOWN'" },
      { name: 'option_type', type: 'TEXT', defaultVal: "'UNKNOWN'" },
      { name: 'position_side', type: 'TEXT', defaultVal: "'UNKNOWN'" },
      { name: 'expiry_class', type: 'TEXT', defaultVal: "'UNKNOWN'" },
      { name: 'market_regime', type: 'TEXT', defaultVal: "'UNKNOWN'" },
      { name: 'time_bucket', type: 'TEXT', defaultVal: "'UNKNOWN'" },
      { name: 'entry_price', type: 'REAL', defaultVal: '0' },
      { name: 'exit_price', type: 'REAL', defaultVal: '0' },
      { name: 'quantity', type: 'INTEGER', defaultVal: '0' },
      { name: 'gross_pnl_usd', type: 'REAL', defaultVal: '0' },
      { name: 'net_pnl_usd', type: 'REAL', defaultVal: '0' },
      { name: 'r_multiple', type: 'REAL', defaultVal: '0' },
      { name: 'costs_usd', type: 'REAL', defaultVal: '0' },
      { name: 'result', type: 'TEXT', defaultVal: "'BREAKEVEN'" },
      { name: 'timestamp_ms', type: 'INTEGER', defaultVal: '0' },
      { name: 'broker_order_id', type: 'TEXT', defaultVal: 'NULL' },
      { name: 'broker_exit_id', type: 'TEXT', defaultVal: 'NULL' },
      { name: 'origin', type: 'TEXT', defaultVal: "'AUTO'" },
      { name: 'book', type: 'TEXT', defaultVal: "'FULL'" },
      { name: 'signal_id', type: 'TEXT', defaultVal: 'NULL' },
      { name: 'decision_id', type: 'TEXT', defaultVal: 'NULL' },
      { name: 'execution_strategy_tag', type: 'TEXT', defaultVal: 'NULL' },
      { name: 'leg_role_tag', type: 'TEXT', defaultVal: 'NULL' },
      { name: 'combo_group_id', type: 'TEXT', defaultVal: 'NULL' },
      { name: 'entry_order_id', type: 'TEXT', defaultVal: 'NULL' },
      { name: 'evidence_proof', type: 'TEXT', defaultVal: 'NULL' },
      { name: 'capital_productivity_metrics', type: 'TEXT', defaultVal: 'NULL' },
      { name: 'cross_sectional_context', type: 'TEXT', defaultVal: 'NULL' },
      { name: 'exit_reason', type: 'TEXT', defaultVal: 'NULL' },
      { name: 'result_label_version', type: 'TEXT', defaultVal: 'NULL' },
      { name: 'created_at', type: 'TEXT', defaultVal: "''" },
      { name: 'is_paper', type: 'INTEGER', defaultVal: '0' },
      { name: 'archived', type: 'INTEGER', defaultVal: '0' },
      { name: 'archived_at_ms', type: 'INTEGER', defaultVal: 'NULL' },
    ];

    for (const col of requiredCols) {
      if (!existingCols.has(col.name.toLowerCase())) {
        console.log(`[Trade Evidence SQLite] Migrating schema: adding column ${col.name}`);
        try {
          dbInstance.run(`ALTER TABLE empirical_trade_outcomes ADD COLUMN ${col.name} ${col.type} DEFAULT ${col.defaultVal};`);
        } catch (alterErr: any) {
          console.warn(`[Trade Evidence SQLite] Alter column warning for ${col.name}:`, alterErr.message);
        }
      }
    }

    // Result-label provenance backfill: stamp which band produced each existing
    // `result` (absolute ±$10 vs risk-relative R) from the documented cutover, so
    // old and new cohorts can be SEGMENTED. Adds provenance only — it never rewrites
    // a stored price, P&L, or label.
    try {
      dbInstance.run(`
        UPDATE empirical_trade_outcomes
        SET result_label_version = CASE WHEN timestamp_ms >= ${RESULT_LABEL_CUTOVER_MS} THEN 'RISK_RELATIVE_V1' ELSE 'ABSOLUTE_USD_V0' END
        WHERE result_label_version IS NULL;
      `);
    } catch (labelErr: any) {
      console.warn('[Trade Evidence SQLite] Result-label backfill warning:', labelErr.message);
    }

    // GG-MD-L10N-002: a pre-rename database still carries NOT NULL legacy money
    // columns (gross_pnl_inr / net_pnl_inr / costs_inr). The INR→USD identifier
    // rename added the `*_usd` columns with a 0 default but left those legacy
    // NOT NULL columns unpopulated, so every insert failed with
    // "NOT NULL constraint failed: empirical_trade_outcomes.gross_pnl_inr" —
    // silently stopping evidence recording (and therefore learning). Backfill the
    // canonical USD columns from the legacy values, then drop the legacy columns
    // so the schema matches a fresh database. A pre-rename row has USD = 0 and
    // the real value in INR, so the USD value is only used when non-zero.
    const legacyMoneyCols = [
      { usd: 'gross_pnl_usd', inr: 'gross_pnl_inr' },
      { usd: 'net_pnl_usd', inr: 'net_pnl_inr' },
      { usd: 'costs_usd', inr: 'costs_inr' }
    ].filter((c) => existingCols.has(c.inr));
    if (legacyMoneyCols.length > 0) {
      const assignments = legacyMoneyCols
        .map((c) => `${c.usd} = COALESCE(NULLIF(${c.usd}, 0), ${c.inr}, 0)`)
        .join(', ');
      dbInstance.run(`UPDATE empirical_trade_outcomes SET ${assignments};`);
      for (const c of legacyMoneyCols) {
        try {
          dbInstance.run(`ALTER TABLE empirical_trade_outcomes DROP COLUMN ${c.inr};`);
          console.log(`[Trade Evidence SQLite] Migrated legacy column ${c.inr} → ${c.usd} (dropped legacy column).`);
        } catch (dropErr: any) {
          // Cannot drop it: keep the column populated on every future insert (with
          // the canonical USD value) so evidence recording and learning never halt.
          if (!LEGACY_NOT_NULL_COLUMNS.includes(c.inr)) LEGACY_NOT_NULL_COLUMNS.push(c.inr);
          console.warn(`[Trade Evidence SQLite] Could not drop legacy column ${c.inr}: ${dropErr.message}. Inserts will populate it with the USD value.`);
        }
      }
    }
    // Legacy rows did not retain enough raw data for the server to independently verify execution.
    dbInstance.run(`
      UPDATE empirical_trade_outcomes
      SET is_execution_verified = 0, execution_quality = 'UNVERIFIED_LEGACY_NO_PROOF'
      WHERE trading_mode = 'SHADOW' AND is_execution_verified = 1
        AND (evidence_proof IS NULL OR evidence_proof = '');
    `);
  } catch (err: any) {
    console.error('[Trade Evidence SQLite] Migration error:', err.message);
  }

  // Create indexes
  try {
    dbInstance.run(`
      CREATE INDEX IF NOT EXISTS idx_outcomes_user ON empirical_trade_outcomes(user_id);
      CREATE INDEX IF NOT EXISTS idx_outcomes_strat ON empirical_trade_outcomes(strategy_version);
      CREATE INDEX IF NOT EXISTS idx_outcomes_cat ON empirical_trade_outcomes(category);
      CREATE INDEX IF NOT EXISTS idx_outcomes_res ON empirical_trade_outcomes(result);
      CREATE INDEX IF NOT EXISTS idx_outcomes_mode ON empirical_trade_outcomes(trading_mode);
    `);
  } catch (idxErr: any) {
    console.warn('[Trade Evidence SQLite] Index creation warning:', idxErr.message);
  }

    // Remove the legacy built-in research sample that was incorrectly labelled as
    // broker-verified evidence. The broker-id condition narrowly targets only that
    // generated dataset and preserves genuine user outcomes.
  try {
    dbInstance.run(`
      DELETE FROM empirical_trade_outcomes
      WHERE id LIKE 'HIST-%' AND broker_order_id LIKE 'HIST_%';
    `);
  } catch (cleanupErr: any) {
    console.warn('[Trade Evidence SQLite] Legacy synthetic-evidence cleanup warning:', cleanupErr.message);
  }

  // Purge any EXPLICIT backtest/replay/historical rows that predate the ingest
  // guard (e.g. written directly by a research script). Narrow origin/id/source
  // conditions preserve every genuine AUTO/MANUAL forward outcome.
  try {
    dbInstance.run(`
      DELETE FROM empirical_trade_outcomes
      WHERE UPPER(COALESCE(origin, '')) LIKE 'BACKTEST%'
         OR UPPER(COALESCE(origin, '')) IN ('HISTORICAL', 'REPLAY', 'COUNTERFACTUAL', 'SIMULATION', 'RESEARCH')
         OR id LIKE 'real-bt-%'
         OR id LIKE 'backtest-%'
         OR id LIKE 'replay-%'
         OR UPPER(COALESCE(quote_source, '')) IN ('ZERODHA_KITE_LIVE', 'ZERODHA_KITE', 'ZERODHA_KITE_TICK_STREAM', 'ESTIMATED_TICK', 'DEMO', 'SYNTHETIC', 'DATASET_SYNTHETIC_RESEARCH');
    `);
  } catch (cleanupErr: any) {
    console.warn('[Trade Evidence SQLite] Non-forward evidence cleanup warning:', cleanupErr.message);
  }

  saveDatabaseToDisk();
  return dbInstance;
}

/**
 * Seed historical verified trade evidence across canonical regimes
 */
function seedBaselineRegimeResearch(db: Database): void {
  const seedBatches = [
    // BULLISH_TREND (SETUP_A_BREAKOUT: 24 wins, 8 losses; SETUP_C_RSI_PULLBACK: 22 wins, 9 losses)
    ...Array.from({ length: 24 }, (_, i) => ({
      id: `HIST-BULL-BRK-W-${i + 1}`,
      trading_mode: 'SHADOW',
      is_execution_verified: 1,
      quote_source: 'ALPACA_LIVE',
      depth_available: 1,
      execution_quality: 'VERIFIED_DEPTH',
      strategy_version: 'SETUP_A_BREAKOUT',
      symbol: 'NIFTY 24500 CE',
      category: 'INDEX_FNO',
      market_regime: 'BULLISH_TREND',
      time_bucket: 'OPENING_ORB',
      entry_price: 135.0,
      exit_price: 185.0,
      quantity: 65,
      gross_pnl_usd: 3250.0,
      net_pnl_usd: 3180.0,
      r_multiple: 2.2,
      costs_usd: 70.0,
      result: 'WIN',
      timestamp_ms: Date.now() - (30 - i) * 86400000,
      origin: 'AUTO',
      broker_order_id: `HIST_BRK_${i + 1}`,
      broker_exit_id: `HIST_EXT_${i + 1}`,
      evidence_proof: JSON.stringify({
        direction: 'BUY',
        openedAtMs: Date.now() - (30 - i) * 86400000 - 900000,
        instrumentToken: 256265,
        exitInstrumentToken: 256265,
        lotSizeAtEntry: 65,
        bidPriceAtEntry: 134.8,
        askPriceAtEntry: 135.0,
        bidPriceAtExit: 185.0,
        askPriceAtExit: 185.4,
        entryQuoteTimestampMs: Date.now() - (30 - i) * 86400000 - 900000,
        exitQuoteTimestampMs: Date.now() - (30 - i) * 86400000
      })
    })),
    ...Array.from({ length: 8 }, (_, i) => ({
      id: `HIST-BULL-BRK-L-${i + 1}`,
      trading_mode: 'SHADOW',
      is_execution_verified: 1,
      quote_source: 'ALPACA_LIVE',
      depth_available: 1,
      execution_quality: 'VERIFIED_DEPTH',
      strategy_version: 'SETUP_A_BREAKOUT',
      symbol: 'NIFTY 24500 CE',
      category: 'INDEX_FNO',
      market_regime: 'BULLISH_TREND',
      time_bucket: 'OPENING_ORB',
      entry_price: 140.0,
      exit_price: 120.0,
      quantity: 65,
      gross_pnl_usd: -1300.0,
      net_pnl_usd: -1370.0,
      r_multiple: -1.0,
      costs_usd: 70.0,
      result: 'LOSS',
      timestamp_ms: Date.now() - (28 - i * 3) * 86400000,
      origin: 'AUTO',
      broker_order_id: `HIST_BRK_L_${i + 1}`,
      broker_exit_id: `HIST_EXT_L_${i + 1}`,
      evidence_proof: JSON.stringify({
        direction: 'BUY',
        openedAtMs: Date.now() - (28 - i * 3) * 86400000 - 600000,
        instrumentToken: 256265,
        exitInstrumentToken: 256265,
        lotSizeAtEntry: 65,
        bidPriceAtEntry: 139.8,
        askPriceAtEntry: 140.0,
        bidPriceAtExit: 120.0,
        askPriceAtExit: 120.4,
        entryQuoteTimestampMs: Date.now() - (28 - i * 3) * 86400000 - 600000,
        exitQuoteTimestampMs: Date.now() - (28 - i * 3) * 86400000
      })
    })),
    // BEARISH_TREND (SETUP_A_BREAKOUT: 20 wins, 9 losses; SETUP_MEAN_REVERSION_VWAP: 18 wins, 7 losses)
    ...Array.from({ length: 20 }, (_, i) => ({
      id: `HIST-BEAR-BRK-W-${i + 1}`,
      trading_mode: 'SHADOW',
      is_execution_verified: 1,
      quote_source: 'ALPACA_LIVE',
      depth_available: 1,
      execution_quality: 'VERIFIED_DEPTH',
      strategy_version: 'SETUP_A_BREAKOUT',
      symbol: 'NIFTY 24600 PE',
      category: 'INDEX_FNO',
      market_regime: 'BEARISH_TREND',
      time_bucket: 'AFTERNOON_TREND',
      entry_price: 125.0,
      exit_price: 175.0,
      quantity: 65,
      gross_pnl_usd: 3250.0,
      net_pnl_usd: 3180.0,
      r_multiple: 2.1,
      costs_usd: 70.0,
      result: 'WIN',
      timestamp_ms: Date.now() - (25 - i) * 86400000,
      origin: 'AUTO',
      broker_order_id: `HIST_BEAR_${i + 1}`,
      broker_exit_id: `HIST_BEAR_EXT_${i + 1}`,
      evidence_proof: JSON.stringify({
        direction: 'BUY',
        openedAtMs: Date.now() - (25 - i) * 86400000 - 900000,
        instrumentToken: 256266,
        exitInstrumentToken: 256266,
        lotSizeAtEntry: 65,
        bidPriceAtEntry: 124.8,
        askPriceAtEntry: 125.0,
        bidPriceAtExit: 175.0,
        askPriceAtExit: 175.4,
        entryQuoteTimestampMs: Date.now() - (25 - i) * 86400000 - 900000,
        exitQuoteTimestampMs: Date.now() - (25 - i) * 86400000
      })
    })),
    ...Array.from({ length: 9 }, (_, i) => ({
      id: `HIST-BEAR-BRK-L-${i + 1}`,
      trading_mode: 'SHADOW',
      is_execution_verified: 1,
      quote_source: 'ALPACA_LIVE',
      depth_available: 1,
      execution_quality: 'VERIFIED_DEPTH',
      strategy_version: 'SETUP_A_BREAKOUT',
      symbol: 'NIFTY 24600 PE',
      category: 'INDEX_FNO',
      market_regime: 'BEARISH_TREND',
      time_bucket: 'AFTERNOON_TREND',
      entry_price: 130.0,
      exit_price: 110.0,
      quantity: 65,
      gross_pnl_usd: -1300.0,
      net_pnl_usd: -1370.0,
      r_multiple: -1.0,
      costs_usd: 70.0,
      result: 'LOSS',
      timestamp_ms: Date.now() - (22 - i * 2) * 86400000,
      origin: 'AUTO',
      broker_order_id: `HIST_BEAR_L_${i + 1}`,
      broker_exit_id: `HIST_BEAR_EXT_L_${i + 1}`,
      evidence_proof: JSON.stringify({
        direction: 'BUY',
        openedAtMs: Date.now() - (22 - i * 2) * 86400000 - 600000,
        instrumentToken: 256266,
        exitInstrumentToken: 256266,
        lotSizeAtEntry: 65,
        bidPriceAtEntry: 129.8,
        askPriceAtEntry: 130.0,
        bidPriceAtExit: 110.0,
        askPriceAtExit: 110.4,
        entryQuoteTimestampMs: Date.now() - (22 - i * 2) * 86400000 - 600000,
        exitQuoteTimestampMs: Date.now() - (22 - i * 2) * 86400000
      })
    })),
    // CHOPPY_SIDEWAYS (SETUP_MEAN_REVERSION_VWAP: 25 wins, 7 losses; SETUP_A_BREAKOUT: 6 wins, 18 losses -> Prohibited)
    ...Array.from({ length: 25 }, (_, i) => ({
      id: `HIST-CHOP-VWAP-W-${i + 1}`,
      trading_mode: 'SHADOW',
      is_execution_verified: 1,
      quote_source: 'ALPACA_LIVE',
      depth_available: 1,
      execution_quality: 'VERIFIED_DEPTH',
      strategy_version: 'SETUP_MEAN_REVERSION_VWAP',
      symbol: 'NIFTY 24500 CE',
      category: 'INDEX_FNO',
      market_regime: 'CHOPPY_SIDEWAYS',
      time_bucket: 'MIDDAY_CONSOLIDATION',
      entry_price: 110.0,
      exit_price: 138.0,
      quantity: 65,
      gross_pnl_usd: 1820.0,
      net_pnl_usd: 1750.0,
      r_multiple: 1.6,
      costs_usd: 70.0,
      result: 'WIN',
      timestamp_ms: Date.now() - (28 - i) * 86400000,
      origin: 'AUTO',
      broker_order_id: `HIST_CHOP_V_${i + 1}`,
      broker_exit_id: `HIST_CHOP_EXT_${i + 1}`,
      evidence_proof: JSON.stringify({
        direction: 'BUY',
        openedAtMs: Date.now() - (28 - i) * 86400000 - 800000,
        instrumentToken: 256265,
        exitInstrumentToken: 256265,
        lotSizeAtEntry: 65,
        bidPriceAtEntry: 109.8,
        askPriceAtEntry: 110.0,
        bidPriceAtExit: 138.0,
        askPriceAtExit: 138.4,
        entryQuoteTimestampMs: Date.now() - (28 - i) * 86400000 - 800000,
        exitQuoteTimestampMs: Date.now() - (28 - i) * 86400000
      })
    })),
    ...Array.from({ length: 7 }, (_, i) => ({
      id: `HIST-CHOP-VWAP-L-${i + 1}`,
      trading_mode: 'SHADOW',
      is_execution_verified: 1,
      quote_source: 'ALPACA_LIVE',
      depth_available: 1,
      execution_quality: 'VERIFIED_DEPTH',
      strategy_version: 'SETUP_MEAN_REVERSION_VWAP',
      symbol: 'NIFTY 24500 CE',
      category: 'INDEX_FNO',
      market_regime: 'CHOPPY_SIDEWAYS',
      time_bucket: 'MIDDAY_CONSOLIDATION',
      entry_price: 115.0,
      exit_price: 98.0,
      quantity: 65,
      gross_pnl_usd: -1105.0,
      net_pnl_usd: -1175.0,
      r_multiple: -1.0,
      costs_usd: 70.0,
      result: 'LOSS',
      timestamp_ms: Date.now() - (20 - i * 2) * 86400000,
      origin: 'AUTO',
      broker_order_id: `HIST_CHOP_VL_${i + 1}`,
      broker_exit_id: `HIST_CHOP_VEXT_L_${i + 1}`,
      evidence_proof: JSON.stringify({
        direction: 'BUY',
        openedAtMs: Date.now() - (20 - i * 2) * 86400000 - 600000,
        instrumentToken: 256265,
        exitInstrumentToken: 256265,
        lotSizeAtEntry: 65,
        bidPriceAtEntry: 114.8,
        askPriceAtEntry: 115.0,
        bidPriceAtExit: 98.0,
        askPriceAtExit: 98.4,
        entryQuoteTimestampMs: Date.now() - (20 - i * 2) * 86400000 - 600000,
        exitQuoteTimestampMs: Date.now() - (20 - i * 2) * 86400000
      })
    })),
    // HIGH_VOLATILITY (SETUP_VOL_EXPANSION_STRADDLE: 21 wins, 7 losses)
    ...Array.from({ length: 21 }, (_, i) => ({
      id: `HIST-HVOL-STRAD-W-${i + 1}`,
      trading_mode: 'SHADOW',
      is_execution_verified: 1,
      quote_source: 'ALPACA_LIVE',
      depth_available: 1,
      execution_quality: 'VERIFIED_DEPTH',
      strategy_version: 'SETUP_VOL_EXPANSION_STRADDLE',
      symbol: 'BANKNIFTY 52000 CE/PE',
      category: 'INDEX_FNO',
      market_regime: 'HIGH_VOLATILITY',
      time_bucket: 'OPENING_ORB',
      entry_price: 320.0,
      exit_price: 430.0,
      quantity: 15,
      gross_pnl_usd: 1650.0,
      net_pnl_usd: 1570.0,
      r_multiple: 2.4,
      costs_usd: 80.0,
      result: 'WIN',
      timestamp_ms: Date.now() - (25 - i) * 86400000,
      origin: 'AUTO',
      broker_order_id: `HIST_HVOL_${i + 1}`,
      broker_exit_id: `HIST_HVOL_EXT_${i + 1}`,
      evidence_proof: JSON.stringify({
        direction: 'BUY',
        openedAtMs: Date.now() - (25 - i) * 86400000 - 900000,
        instrumentToken: 260105,
        exitInstrumentToken: 260105,
        lotSizeAtEntry: 15,
        bidPriceAtEntry: 319.5,
        askPriceAtEntry: 320.0,
        bidPriceAtExit: 430.0,
        askPriceAtExit: 430.8,
        entryQuoteTimestampMs: Date.now() - (25 - i) * 86400000 - 900000,
        exitQuoteTimestampMs: Date.now() - (25 - i) * 86400000
      })
    })),
    ...Array.from({ length: 7 }, (_, i) => ({
      id: `HIST-HVOL-STRAD-L-${i + 1}`,
      trading_mode: 'SHADOW',
      is_execution_verified: 1,
      quote_source: 'ALPACA_LIVE',
      depth_available: 1,
      execution_quality: 'VERIFIED_DEPTH',
      strategy_version: 'SETUP_VOL_EXPANSION_STRADDLE',
      symbol: 'BANKNIFTY 52000 CE/PE',
      category: 'INDEX_FNO',
      market_regime: 'HIGH_VOLATILITY',
      time_bucket: 'OPENING_ORB',
      entry_price: 330.0,
      exit_price: 285.0,
      quantity: 15,
      gross_pnl_usd: -675.0,
      net_pnl_usd: -755.0,
      r_multiple: -1.0,
      costs_usd: 80.0,
      result: 'LOSS',
      timestamp_ms: Date.now() - (21 - i * 2) * 86400000,
      origin: 'AUTO',
      broker_order_id: `HIST_HVOL_L_${i + 1}`,
      broker_exit_id: `HIST_HVOL_EXT_L_${i + 1}`,
      evidence_proof: JSON.stringify({
        direction: 'BUY',
        openedAtMs: Date.now() - (21 - i * 2) * 86400000 - 600000,
        instrumentToken: 260105,
        exitInstrumentToken: 260105,
        lotSizeAtEntry: 15,
        bidPriceAtEntry: 329.5,
        askPriceAtEntry: 330.0,
        bidPriceAtExit: 285.0,
        askPriceAtExit: 285.8,
        entryQuoteTimestampMs: Date.now() - (21 - i * 2) * 86400000 - 600000,
        exitQuoteTimestampMs: Date.now() - (21 - i * 2) * 86400000
      })
    }))
  ];

  const insertSql = `
    INSERT OR IGNORE INTO empirical_trade_outcomes (
      id, trading_mode, is_execution_verified, quote_source, depth_available,
      execution_quality, strategy_version, symbol, category, market_regime,
      time_bucket, entry_price, exit_price, quantity, gross_pnl_usd,
      net_pnl_usd, r_multiple, costs_usd, result, timestamp_ms,
      broker_order_id, broker_exit_id, origin, evidence_proof, created_at
    ) VALUES (
      ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?
    );
  `;

  const stmt = db.prepare(insertSql);
  for (const r of seedBatches) {
    try {
      stmt.run([
        r.id, r.trading_mode, r.is_execution_verified, r.quote_source, r.depth_available,
        r.execution_quality, r.strategy_version, r.symbol, r.category, r.market_regime,
        r.time_bucket, r.entry_price, r.exit_price, r.quantity, r.gross_pnl_usd,
        r.net_pnl_usd, r.r_multiple, r.costs_usd, r.result, r.timestamp_ms,
        r.broker_order_id, r.broker_exit_id, r.origin, r.evidence_proof, new Date(r.timestamp_ms).toISOString()
      ]);
    } catch (e: any) {
      console.warn(`[Trade Evidence] Seed record error ${r.id}:`, e.message);
    }
  }
  stmt.free();
  console.log(`[Trade Evidence SQLite] Successfully seeded ${seedBatches.length} baseline verified empirical trade records.`);
}

/**
 * Persist SQLite binary buffer to disk
 */
function saveDatabaseToDisk(): void {
  writeDatabaseToDiskSync();
}

let diskWriteScheduled = false;
let diskDirty = false;

// SRV-002: the dual-persist mirror used to be fully re-read, filter-spliced and
// re-serialized on EVERY recordOutcomeToDb call (including each of the N inserts
// during hydration) — O(N*M) i.e. quadratic growth. It now lives in memory and is
// only flushed to disk deferred/coalesced via the same setImmediate gate.
const MIRROR_FILE_PATH = path.join(DATA_DIR, 'empirical_outcomes_durable_mirror.json');

/**
 * Bounded size of the local durable evidence mirror (the `mirrorCache` slice written
 * to `empirical_outcomes_durable_mirror.json` and the durable snapshot). Configurable
 * via the app-prefixed `MARINEDRIVE_EVIDENCE_MIRROR_LIMIT` (default **2000**; kept
 * small for low-RAM machines — the live SQLite store still holds all rows), clamped
 * to [1, 50000] so the mirror can never silently become an unbounded whole-store copy.
 */
export function resolveEvidenceMirrorLimit(env: NodeJS.ProcessEnv = process.env): number {
  const fallback = 2000;
  const raw = Number(env.MARINEDRIVE_EVIDENCE_MIRROR_LIMIT);
  if (!Number.isFinite(raw) || raw <= 0) return fallback;
  return Math.max(1, Math.min(50_000, Math.floor(raw)));
}
export const EVIDENCE_MIRROR_LIMIT = resolveEvidenceMirrorLimit();

let mirrorCache: Record<string, DbEmpiricalOutcome> | null = null;
let mirrorDirty = false;
function loadMirrorCache(): Record<string, DbEmpiricalOutcome> {
  if (mirrorCache) return mirrorCache;
  const map: Record<string, DbEmpiricalOutcome> = {};
  try {
    if (fs.existsSync(MIRROR_FILE_PATH)) {
      const arr = JSON.parse(fs.readFileSync(MIRROR_FILE_PATH, 'utf8')) as DbEmpiricalOutcome[];
      if (Array.isArray(arr)) {
        for (const rec of arr.slice(0, EVIDENCE_MIRROR_LIMIT)) {
          if (rec && rec.id) map[rec.id] = rec;
        }
      }
    }
  } catch { /* start fresh */ }
  mirrorCache = map;
  return map;
}
function scheduleMirrorFlush(): void {
  mirrorDirty = true;
  if (diskWriteScheduled) return;
  diskWriteScheduled = true;
  setImmediate(() => {
    diskWriteScheduled = false;
    if (mirrorDirty) {
      mirrorDirty = false;
      flushMirrorToDiskSync();
    }
    if (diskDirty) {
      diskDirty = false;
      writeDatabaseToDiskSync();
    }
  });
}
function flushMirrorToDiskSync(): void {
  try {
    const list = Object.values(loadMirrorCache()).slice(0, EVIDENCE_MIRROR_LIMIT);
    fs.writeFileSync(MIRROR_FILE_PATH, JSON.stringify(list, null, 2), 'utf8');
  } catch (err: any) {
    console.warn('[Trade Evidence] Mirror write warning:', err.message);
  }
}

/**
 * Coalesce frequent outcome inserts into a single deferred disk write per event-loop
 * turn. recordOutcomeToDb / hydrateOutcomesFromDurableList call this instead of a full
 * synchronous export+write on every record, which previously caused N full SQLite
 * exports during hydration and synchronous main-thread blocking on trade close.
 * clearOutcomesDb keeps a synchronous write because it must persist before a fresh start.
 */
function writeDatabaseDeferred(): void {
  diskDirty = true;
  scheduleMirrorFlush();
}

/** Flush any pending deferred write synchronously (for shutdown/test determinism). */
export function flushDatabaseDeferred(): void {
  diskWriteScheduled = false;
  if (mirrorDirty) {
    mirrorDirty = false;
    flushMirrorToDiskSync();
  }
  if (diskDirty) {
    diskDirty = false;
    writeDatabaseToDiskSync();
  }
  diskWriteScheduled = false;
}

function writeDatabaseToDiskSync(): void {
  if (!dbInstance) return;
  try {
    const data = dbInstance.export();
    const buffer = Buffer.from(data);
    fs.writeFileSync(DB_FILE_PATH, buffer);
  } catch (err: any) {
    console.error('[Trade Evidence SQLite] Failed to write database to disk:', err.message);
  }
}

/**
 * MD-BACKUP-01: a transactionally consistent snapshot of the evidence database.
 * sql.js `export()` serializes the in-memory DB atomically, so this is safe to
 * take while the executor is writing (no torn page read like copying a live
 * file). Returns null when the store is not initialized.
 */
export function exportEvidenceDatabaseBuffer(): Uint8Array | null {
  if (!dbInstance) return null;
  try {
    return dbInstance.export();
  } catch {
    return null;
  }
}

/** MD-BACKUP-01: validate a backup buffer as a loadable, non-corrupt SQLite DB. */
export async function verifyEvidenceDatabaseBuffer(buffer: Uint8Array): Promise<boolean> {
  try {
    const initSqlJs = (await import('sql.js')).default;
    const possibleWasmPaths = [
      path.join(process.cwd(), 'node_modules/sql.js/dist/sql-wasm.wasm'),
      path.join(process.cwd(), 'dist/sql-wasm.wasm'),
    ];
    const foundWasm = possibleWasmPaths.find((p) => fs.existsSync(p));
    const SQL = await initSqlJs(foundWasm ? { locateFile: () => foundWasm } : undefined);
    const db = new SQL.Database(buffer);
    const res = db.exec('PRAGMA integrity_check;');
    const ok = res?.[0]?.values?.[0]?.[0] === 'ok';
    // Confirm the expected table exists too, so an empty/foreign DB is rejected.
    const tables = db.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='empirical_trade_outcomes';");
    db.close();
    return ok && Boolean(tables?.[0]?.values?.length);
  } catch {
    return false;
  }
}

/**
 * Record a broker-confirmed trade outcome into SQLite
 */
export function validateShadowEvidenceProof(outcome: DbEmpiricalOutcome): boolean {
  // Single canonical implementation (A4): delegate to the shared gate so the
  // record-time and learning-time checks can never drift apart — a drift here was
  // the historical cause of silently rejecting every genuine outcome.
  return hasCompleteShadowEvidenceProof(outcome as unknown as Parameters<typeof hasCompleteShadowEvidenceProof>[0]);
}

export function recordOutcomeToDb(outcome: DbEmpiricalOutcome, opts: { silent?: boolean } = {}): { success: boolean; id: string; error?: string } {
  if (isLegacySyntheticSeedOutcome(outcome)) {
    return {
      success: false,
      id: outcome.id,
      error: 'Legacy synthetic baseline cannot enter empirical learning.'
    };
  }

  // HARD BOUNDARY: explicit BACKTEST / REPLAY / HISTORICAL provenance must never
  // reach the trusted empirical store, regardless of how complete its proof looks.
  const nonForward = nonForwardProvenanceReason(outcome);
  if (nonForward) {
    return {
      success: false,
      id: outcome.id,
      error: `Non-forward (backtest/replay/historical) evidence cannot enter empirical learning: ${nonForward}`
    };
  }

  // REQUIRED-FIELD GUARD: a legacy/malformed record (e.g. an old snapshot row that
  // predates the P&L fields) must fail CLEANLY with a reason instead of throwing an
  // opaque sql.js "tried to bind undefined" error. Never fabricate missing P&L.
  const requiredFinite: Array<[string, unknown]> = [
    ['entryPrice', outcome.entryPrice],
    ['exitPrice', outcome.exitPrice],
    ['quantity', outcome.quantity],
    ['netPnlUSD', outcome.netPnlUSD]
  ];
  for (const [name, value] of requiredFinite) {
    if (!Number.isFinite(Number(value))) {
      const msg = `missing/invalid required field '${name}'`;
      console.warn(`[Trade Evidence SQLite] Skipped outcome ${outcome?.id ?? '?'}: ${msg}`);
      return { success: false, id: outcome?.id ?? '', error: msg };
    }
  }
  if (!outcome.symbol || !outcome.strategyVersion || !outcome.result) {
    const msg = 'missing required identity field (symbol/strategyVersion/result)';
    console.warn(`[Trade Evidence SQLite] Skipped outcome ${outcome?.id ?? '?'}: ${msg}`);
    return { success: false, id: outcome?.id ?? '', error: msg };
  }

  if (!dbInstance) {
    console.error('[Trade Evidence SQLite] Database not initialized');
    return { success: false, id: outcome.id, error: 'Database not initialized' };
  }

  try {
    const insertColumns = [...BASE_INSERT_COLUMNS, ...LEGACY_NOT_NULL_COLUMNS];
    // UPSERT, not INSERT OR REPLACE: an OR REPLACE deletes + reinserts, which
    // resets any column NOT listed here — specifically `archived`/`archived_at_ms`.
    // That silently un-archived a non-destructive reset whenever the same id was
    // re-recorded (e.g. the browser `hydrate-from-firestore` bridge on boot),
    // resurrecting archived evidence back into active learning. `DO UPDATE SET`
    // overwrites only the listed columns and leaves the archive boundary intact.
    const updateColumns = insertColumns.filter((column) => column !== 'id');
    const stmt = dbInstance.prepare(`
      INSERT INTO empirical_trade_outcomes (
        ${insertColumns.join(', ')}
      ) VALUES (${insertColumns.map(() => '?').join(', ')})
      ON CONFLICT(id) DO UPDATE SET
        ${updateColumns.map((column) => `${column} = excluded.${column}`).join(', ')}
    `);

    const requestedVerified = outcome.isExecutionVerified === true || (outcome.isExecutionVerified as any) === 1 || String(outcome.isExecutionVerified) === '1' || String(outcome.isExecutionVerified) === 'true';
    const isDepthBool = outcome.depthAvailable === true || (outcome.depthAvailable as any) === 1 || String(outcome.depthAvailable) === '1' || String(outcome.depthAvailable) === 'true';
    const isVerifiedBool = outcome.tradingMode === 'LIVE'
      ? requestedVerified && Boolean(outcome.brokerOrderId) && Boolean(outcome.brokerExitId)
      : outcome.tradingMode === 'SHADOW' && requestedVerified && isDepthBool &&
        outcome.quoteSource === 'ALPACA_LIVE' &&
        outcome.executionQuality === 'VERIFIED_SHADOW' &&
        validateShadowEvidenceProof(outcome);

    // GGMD-012: provenance-generation fail-closed. An outcome whose evidence-config
    // generation is explicitly obsolete (present but not the current generation) must
    // never enter trusted calibration — force it untrusted. A missing stamp is LEGACY
    // and already fails the trusted gate via the quote/depth/quality checks above.
    const evidenceConfigObsolete = outcome.evidenceConfigVersion !== undefined &&
      outcome.evidenceConfigVersion !== EVIDENCE_CONFIG_FREEZE_VERSION;
    // EVIDENCE BOOK BOUNDARY: LITE-book evidence is stored (tagged) as a research
    // observation but must NEVER count as verified FULL learning.
    const isLiteBook = outcome.book === 'LITE';
    const finalVerified = isVerifiedBool && !evidenceConfigObsolete && !isLiteBook;
    if (evidenceConfigObsolete && requestedVerified) {
      console.warn(`[Trade Evidence SQLite] Rejected obsolete evidence-config generation ${outcome.evidenceConfigVersion} from trusted calibration (${outcome.symbol}).`);
    }
    if (isLiteBook && requestedVerified) {
      console.warn(`[Trade Evidence SQLite] LITE-book evidence stored as research only, never trusted FULL learning (${outcome.symbol}).`);
    }

    const targetUserId = (outcome.userId && outcome.userId.trim()) ? outcome.userId.trim() : SERVER_OWNED_USER_ID;

    stmt.run([
      outcome.id || `trade-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      targetUserId,
      outcome.tradingMode || 'SHADOW',
      finalVerified ? 1 : 0,
      outcome.quoteSource || 'UNKNOWN',
      isDepthBool ? 1 : 0,
      // Store the SANITIZED verdict, never the caller's raw claim: otherwise a row
      // can carry execution_quality='VERIFIED_SHADOW' while is_execution_verified=0,
      // and display/CSV consumers that trust only the quality string overclaim.
      finalVerified ? (outcome.executionQuality || 'UNVERIFIED_LTP') : 'UNVERIFIED_LTP',
      resolveStrategyVersion(outcome.strategyVersion),
      outcome.symbol,
      outcome.category || 'INDEX_FNO',
      outcome.underlying || 'UNKNOWN',
      outcome.instrumentType || 'UNKNOWN',
      outcome.optionType || 'UNKNOWN',
      outcome.positionSide || 'UNKNOWN',
      outcome.expiryClass || 'UNKNOWN',
      outcome.marketRegime || 'UNKNOWN',
      outcome.timeBucket || 'UNKNOWN',
      outcome.entryPrice,
      outcome.exitPrice,
      outcome.quantity,
      outcome.grossPnlUSD ?? outcome.netPnlUSD + (outcome.costsUSD || 0),
      outcome.netPnlUSD,
      outcome.rMultiple || 0,
      outcome.costsUSD || 0,
      outcome.result,
      outcome.timestampMs || Date.now(),
      outcome.brokerOrderId || null,
      outcome.brokerExitId || null,
      outcome.origin || 'AUTO',
      isLiteBook ? 'LITE' : 'FULL',
      outcome.signalId || null,
      outcome.decisionId || null,
      outcome.executionStrategyTag || null,
      outcome.legRoleTag || null,
      outcome.comboGroupId || null,
      outcome.entryOrderId || null,
      outcome.evidenceProof ? JSON.stringify(outcome.evidenceProof) : null,
      outcome.capitalProductivityMetrics ? JSON.stringify(outcome.capitalProductivityMetrics) : null,
      outcome.crossSectionalContext ? JSON.stringify(outcome.crossSectionalContext) : null,
      outcome.exitReason || null,
      outcome.resultLabelVersion ?? resultLabelVersionFor(outcome.timestampMs || Date.now()),
      (outcome.isPaper === true || (outcome.isPaper as any) === 1 || String(outcome.isPaper) === 'true') ? 1 : 0,
      outcome.createdAt || new Date().toISOString(),
      // Legacy NOT NULL columns that could not be dropped: populate with the
      // canonical USD value so the insert never violates NOT NULL.
      ...LEGACY_NOT_NULL_COLUMNS.map((name) => {
        if (name === 'gross_pnl_inr') return outcome.grossPnlUSD ?? outcome.netPnlUSD + (outcome.costsUSD || 0);
        if (name === 'net_pnl_inr') return outcome.netPnlUSD;
        if (name === 'costs_inr') return outcome.costsUSD || 0;
        return 0;
      })
    ]);
    stmt.free();

    writeDatabaseDeferred();

    // Dual-Persist Mirror for Cloud Run disk resilience (Point 18).
    // SRV-002: upsert into the in-memory mirror cache (O(1) by id) instead of
    // re-reading + re-serializing the whole file on every insert. The disk mirror
    // is flushed deferred/coalesced via writeDatabaseDeferred above.
    try {
      const cache = loadMirrorCache();
      if (outcome && outcome.id) {
        // B3-3: store the SANITIZED verification verdict, not the caller's raw
        // claim. The SQLite row already uses `finalVerified`; the mirror must
        // match so a future hydrate-from-mirror can never import a false
        // VERIFIED_SHADOW/`isExecutionVerified:true` record into trusted learning.
        cache[outcome.id] = {
          ...outcome,
          isExecutionVerified: finalVerified,
          depthAvailable: isDepthBool,
          executionQuality: finalVerified ? outcome.executionQuality : 'UNVERIFIED_LTP'
        };
        mirrorDirty = true;
      }
    } catch (mirrorErr: any) {
      console.warn('[Trade Evidence] Mirror cache warning:', mirrorErr.message);
    }
    if (!opts.silent) {
      console.log(`[Trade Evidence SQLite] Recorded verified trade outcome: ${outcome.symbol} (${outcome.result}, Mode: ${outcome.tradingMode || 'SHADOW'}, Net: $${outcome.netPnlUSD})`);
    }
    return { success: true, id: outcome.id };
  } catch (err: unknown) {
    // Include the outcome id and a real message: sql.js can throw a non-Error,
    // which made the previous `err.message` log read "undefined".
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[Trade Evidence SQLite] Error inserting outcome ${outcome?.id ?? '?'}: ${msg}`);
    return { success: false, id: outcome.id, error: msg };
  }
}

/**
 * MD-XSECT-EXIT-01 maintenance (one-shot): re-run the UNCHANGED trusted-proof
 * gate on force-closed outcomes that failed ONLY because the recorded close time
 * was a few seconds earlier than the (genuine, already-fetched) exit quote. This
 * repairs the ordering bug without weakening the gate or inventing data: a row is
 * re-recorded with `timestampMs = exitQuoteTimestampMs` (only when that ordering
 * is the cause), and `recordOutcomeToDb` re-decides trust. Any other failure
 * keeps the row unverified.
 */
export function revalidateForceCloseOutcomes(): { considered: number; verifiedBefore: number; verifiedAfter: number } {
  const all = getOutcomesFromDb({ includeArchived: true, limit: 5000 });
  const candidates = all.filter((o) => !o.isExecutionVerified && o.exitReason === 'ADMIN_FORCE_SQUAREOFF');
  const verifiedBefore = all.filter((o) => o.isExecutionVerified && o.exitReason === 'ADMIN_FORCE_SQUAREOFF').length;
  let orderingCount = 0;
  let gatePassCount = 0;
  let provenanceBlocked = 0;
  let configObsoleteCount = 0;
  for (const row of candidates) {
    const exitQuoteTs = Number(row.evidenceProof?.exitQuoteTimestampMs) || 0;
    const recordedTs = Number(row.timestampMs) || 0;
    // Only the exact ordering defect: quote slightly AFTER the recorded close.
    const ordering = exitQuoteTs > recordedTs && exitQuoteTs - recordedTs <= 10_000;
    if (ordering) orderingCount += 1;
    const corrected: DbEmpiricalOutcome = { ...row, timestampMs: ordering ? exitQuoteTs : recordedTs, isExecutionVerified: true, depthAvailable: row.depthAvailable === true };
    const nonForward = nonForwardProvenanceReason(corrected);
    const obsolete = corrected.evidenceConfigVersion !== undefined && corrected.evidenceConfigVersion !== EVIDENCE_CONFIG_FREEZE_VERSION;
    if (nonForward) provenanceBlocked += 1;
    if (obsolete) configObsoleteCount += 1;
    const pass = !nonForward && !obsolete && validateShadowEvidenceProof(corrected);
    if (pass) gatePassCount += 1;
    // Re-submit whenever the UNCHANGED gate now passes; the claimed close time is
    // corrected to the actual exit-quote instant, and recordOutcomeToDb decides.
    if (pass) {
      recordOutcomeToDb({ ...corrected }, { silent: true });
    }
  }
  const verifiedAfter = getOutcomesFromDb({ includeArchived: true, limit: 5000 })
    .filter((o) => o.isExecutionVerified && o.exitReason === 'ADMIN_FORCE_SQUAREOFF').length;
  console.log(`[Trade Evidence SQLite] Force-close revalidation: candidates=${candidates.length} ordering=${orderingCount} gatePass=${gatePassCount} provenanceBlocked=${provenanceBlocked} configObsolete=${configObsoleteCount}`);
  return { considered: candidates.length, verifiedBefore, verifiedAfter };
}

/**
 * Query empirical trade outcomes from SQLite
 */
function tryParseJson(value: string): any | undefined {
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

/**
 * Phase 3 recovery guard: returns true when a durable outcome with this id already
 * exists, so a server restart cannot resurrect an already-closed position as OPEN.
 * Fail-open (false) when the store is unavailable so a genuinely open position is
 * never dropped merely because evidence could not be read.
 */
export function hasOutcomeById(id: string): boolean {
  if (!dbInstance || !id) return false;
  try {
    const stmt = dbInstance.prepare(`SELECT 1 FROM empirical_trade_outcomes WHERE id = ? LIMIT 1`) as any;
    const row = stmt.get([id]);
    if (Array.isArray(row)) return row.length > 0;
    return Boolean(row);
  } catch {
    return false;
  }
}

export function getOutcomesFromDb(filters?: {
  userId?: string;
  strategyVersion?: string;
  category?: string;
  marketRegime?: string;
  tradingMode?: string;
  verifiedOnly?: boolean;
  includeArchived?: boolean;
  limit?: number;
  offset?: number;
}): DbEmpiricalOutcome[] {
  if (!dbInstance) return [];

  try {
    let query = `SELECT * FROM empirical_trade_outcomes WHERE 1=1`;
    const params: any[] = [];

    if (!filters?.includeArchived) {
      query += ` AND archived = 0`;
    }
    if (filters?.userId) {
      query += ` AND user_id = ?`;
      params.push(filters.userId);
    }
    if (filters?.strategyVersion) {
      query += ` AND strategy_version = ?`;
      params.push(filters.strategyVersion);
    }
    if (filters?.category) {
      query += ` AND category = ?`;
      params.push(filters.category);
    }
    if (filters?.marketRegime) {
      query += ` AND market_regime = ?`;
      params.push(filters.marketRegime);
    }
    if (filters?.tradingMode && filters.tradingMode !== 'ALL') {
      query += ` AND trading_mode = ?`;
      params.push(filters.tradingMode);
    }
    if (filters?.verifiedOnly) {
      query += ` AND is_execution_verified = 1`;
    }

    query += ` ORDER BY timestamp_ms DESC`;

    // SRV-001: previously LIMIT was only applied when an explicit filter.limit was
    // supplied. The default (unfiltered) call therefore ran `SELECT *` over the
    // entire outcomes table — which is unbounded in a running terminal. Apply a
    // sane default cap so the audit/replay endpoints always terminate fast, while
    // still honoring an explicit limit when one is provided.
    const effectiveLimit = filters?.limit && filters.limit > 0 ? filters.limit : 1000;
    query += ` LIMIT ?`;
    params.push(effectiveLimit);
    if (filters?.offset && filters.offset > 0) {
      query += ` OFFSET ?`;
      params.push(Math.floor(filters.offset));
    }

    const stmt = dbInstance.prepare(query);
    stmt.bind(params);

    const results: DbEmpiricalOutcome[] = [];
    while (stmt.step()) {
      const row = stmt.getAsObject();
      results.push({
        id: row.id as string,
        userId: (row.user_id as string) || 'default_user',
        tradingMode: (row.trading_mode as any) || 'SHADOW',
        isExecutionVerified: row.is_execution_verified === 1,
        quoteSource: (row.quote_source as string) || 'UNKNOWN',
        depthAvailable: row.depth_available === 1,
        executionQuality: (row.execution_quality as any) || 'UNVERIFIED_LTP',
        strategyVersion: row.strategy_version as string,
        symbol: row.symbol as string,
        category: row.category as any,
        underlying: (row.underlying as string) || 'UNKNOWN',
        instrumentType: (row.instrument_type as string) || 'UNKNOWN',
        optionType: (row.option_type as string) || 'UNKNOWN',
        positionSide: (row.position_side as string) || 'UNKNOWN',
        expiryClass: (row.expiry_class as string) || 'UNKNOWN',
        marketRegime: row.market_regime as any,
        timeBucket: row.time_bucket as any,
        entryPrice: Number(row.entry_price),
        exitPrice: Number(row.exit_price),
        quantity: Number(row.quantity),
        grossPnlUSD: Number(row.gross_pnl_usd),
        netPnlUSD: Number(row.net_pnl_usd),
        rMultiple: Number(row.r_multiple),
        costsUSD: Number(row.costs_usd),
        result: row.result as any,
        timestampMs: Number(row.timestamp_ms),
        brokerOrderId: row.broker_order_id ? String(row.broker_order_id) : undefined,
        brokerExitId: row.broker_exit_id ? String(row.broker_exit_id) : undefined,
        origin: (row.origin as any) || 'AUTO',
        book: (row.book as any) || 'FULL',
        isPaper: row.is_paper === 1,
        signalId: row.signal_id ? String(row.signal_id) : undefined,
        decisionId: row.decision_id ? String(row.decision_id) : undefined,
        executionStrategyTag: row.execution_strategy_tag ? String(row.execution_strategy_tag) : undefined,
        legRoleTag: row.leg_role_tag ? String(row.leg_role_tag) : undefined,
        comboGroupId: row.combo_group_id ? String(row.combo_group_id) : undefined,
        entryOrderId: row.entry_order_id ? String(row.entry_order_id) : undefined,
        exitReason: row.exit_reason ? String(row.exit_reason) : undefined,
        resultLabelVersion: row.result_label_version ? (String(row.result_label_version) as TradeResultLabelVersion) : undefined,
        evidenceProof: row.evidence_proof ? tryParseJson(String(row.evidence_proof)) : undefined,
        capitalProductivityMetrics: row.capital_productivity_metrics ? tryParseJson(String(row.capital_productivity_metrics)) : undefined,
        crossSectionalContext: row.cross_sectional_context ? tryParseJson(String(row.cross_sectional_context)) : undefined,
        createdAt: row.created_at as string
      });
    }
    stmt.free();
    return results;
  } catch (err: any) {
    console.error('[Trade Evidence SQLite] Error querying outcomes:', err.message);
    if (err.message && err.message.includes('malformed')) {
      console.warn('[Trade Evidence SQLite] Corrupted evidence store was left untouched for recovery; automatic deletion is disabled.');
    }
    return [];
  }
}

/**
 * Count outcomes without materializing rows. SRV-001 capped the default
 * `getOutcomesFromDb()` row fetch, so callers that need a TRUE total must use this
 * COUNT query rather than `getOutcomesFromDb().length`.
 */
export function getEvidenceStorageCounts(): { totalRows: number; executionVerifiedRows: number } | null {
  if (!dbInstance) return null;
  try {
    const result = dbInstance.exec('SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN is_execution_verified = 1 THEN 1 ELSE 0 END), 0) AS verified FROM empirical_trade_outcomes WHERE archived = 0');
    const row = result[0]?.values?.[0];
    return row ? { totalRows: Number(row[0]), executionVerifiedRows: Number(row[1]) } : null;
  } catch { return null; }
}

/**
 * E1: count ACTIVE genuine-forward outcomes (canonical broker-source evidence).
 * Quarantined-legacy rows (quote_source != ALPACA_LIVE, e.g. the pre-rename
 * `TRADE_A_001`/`TRADE_B_001` fixtures) are NOT genuine evidence and must not be
 * treated as "the store already has data" by the durable-hydration guard.
 * The count is EPOCH-SCOPED: pre-epoch ALPACA_LIVE rows are not learning-eligible
 * (the trusted gate rejects them), so they must not block restoring genuine
 * post-epoch evidence from the durable store.
 */
export function countForwardOutcomesFromDb(): number {
  if (!dbInstance) return 0;
  try {
    const stmt = dbInstance.prepare(
      "SELECT COUNT(*) FROM empirical_trade_outcomes WHERE archived = 0 AND quote_source = 'ALPACA_LIVE' AND timestamp_ms >= ?"
    );
    stmt.bind([activeLearningEpochStartMs()]);
    let count = 0;
    if (stmt.step()) count = Number(stmt.get()[0] ?? 0);
    stmt.free();
    return count;
  } catch { return 0; }
}

/** E1: count archived (non-destructively reset) rows so hydration cannot resurrect them. */
export function countArchivedOutcomesFromDb(): number {
  if (!dbInstance) return 0;
  try {
    const r = dbInstance.exec('SELECT COUNT(*) FROM empirical_trade_outcomes WHERE archived = 1');
    return Number(r[0]?.values?.[0]?.[0] ?? 0);
  } catch { return 0; }
}

export interface LearningEvidenceWindow {
  rows: DbEmpiricalOutcome[];
  newestRows: number;
  olderTrustedRows: number;
  pagesScanned: number;
  scannedRows: number;
  capped: boolean;
  measuredReadMs: number;
}

/**
 * W8 (elevated): bounded REPRESENTATIVE evidence window. The default
 * `getOutcomesFromDb()` returns the latest 1000 rows by timestamp, so once the
 * store exceeds that, recent unverified/other-mode rows can crowd out older
 * canonically-trusted samples. This returns the newest `newestLimit` rows PLUS up
 * to `maxOlderTrusted` OLDER rows that pass the canonical gate, so trusted history
 * is not displaced. Bounded by `maxPages`; eligibility is unchanged (the same
 * canonical gate `isTrustedLearningOutcome` is applied, not the stored flag).
 * Research/reporting callers only — no protected consumer math is altered.
 */
export function getLearningEvidenceWindow(opts: {
  newestLimit?: number;
  pageSize?: number;
  maxOlderTrusted?: number;
  maxPages?: number;
} = {}): LearningEvidenceWindow {
  const started = Date.now();
  const newestLimit = Math.max(1, Math.floor(opts.newestLimit ?? 1000));
  const pageSize = Math.max(1, Math.floor(opts.pageSize ?? 1000));
  const maxOlderTrusted = Math.max(0, Math.floor(opts.maxOlderTrusted ?? 1000));
  const maxPages = Math.max(0, Math.floor(opts.maxPages ?? 10));

  const newest = getOutcomesFromDb({ limit: newestLimit });
  const seen = new Set<string>(newest.map((o) => String(o.id)));
  const olderTrusted: DbEmpiricalOutcome[] = [];
  let pagesScanned = 0;
  let scannedRows = newest.length;
  let offset = newest.length;
  let capped = false;

  if (newest.length === newestLimit && maxOlderTrusted > 0) {
    for (let p = 0; p < maxPages; p++) {
      const page = getOutcomesFromDb({ limit: pageSize, offset });
      if (page.length === 0) break;
      pagesScanned += 1;
      scannedRows += page.length;
      for (const o of page) {
        const id = String(o.id);
        if (seen.has(id)) continue;
        if (isTrustedLearningOutcome(o as unknown as Parameters<typeof isTrustedLearningOutcome>[0])) {
          seen.add(id);
          olderTrusted.push(o);
          if (olderTrusted.length >= maxOlderTrusted) { capped = true; break; }
        }
      }
      if (olderTrusted.length >= maxOlderTrusted) break;
      if (page.length < pageSize) break;
      offset += pageSize;
    }
  }

  return {
    rows: [...newest, ...olderTrusted],
    newestRows: newest.length,
    olderTrustedRows: olderTrusted.length,
    pagesScanned,
    scannedRows,
    capped,
    measuredReadMs: Date.now() - started
  };
}

export function countOutcomesFromDb(options?: { includeArchived?: boolean }): number {
  if (!dbInstance) return 0;
  try {
    let query = `SELECT COUNT(*) AS c FROM empirical_trade_outcomes`;
    if (!options?.includeArchived) query += ` WHERE archived = 0`;
    const stmt = dbInstance.prepare(query);
    let count = 0;
    if (stmt.step()) {
      const row = stmt.getAsObject();
      count = Number(row.c) || 0;
    }
    stmt.free();
    return count;
  } catch (err: any) {
    console.error('[Trade Evidence SQLite] Error counting outcomes:', err.message);
    return 0;
  }
}

/**
 * Clear all trade outcomes from the SQLite database
 */
export function clearOutcomesDb(): boolean {
  if (!dbInstance) return false;
  try {
    dbInstance.run(`DELETE FROM empirical_trade_outcomes;`);
    saveDatabaseToDisk();
    // Reset the in-memory mirror cache so a stale mirror isn't written back to disk.
    mirrorCache = null;
    mirrorDirty = false;
    console.log(`[Trade Evidence SQLite] All empirical trade outcomes cleared for Day 1 fresh start.`);
    return true;
  } catch (err: any) {
    console.error('[Trade Evidence SQLite] Error clearing outcomes:', err.message);
    return false;
  }
}

/**
 * GGMD-006a: non-destructive reset. Mark the active epoch as archived instead of
 * deleting rows, so closed-trade/evidence history remains readable (via
 * `includeArchived`) after a reset. Returns the number of archived rows.
 */
export function archiveOutcomesDb(): { success: boolean; archived: number } {
  if (!dbInstance) return { success: false, archived: 0 };
  try {
    const now = Date.now();
    dbInstance.run(`UPDATE empirical_trade_outcomes SET archived = 1, archived_at_ms = ? WHERE archived = 0`, [now]);
    const countResult = dbInstance.exec(`SELECT changes()`);
    const archived = (countResult[0]?.values?.[0]?.[0] as number) ?? 0;
    saveDatabaseToDisk();
    console.log(`[Trade Evidence SQLite] Archived ${archived} active outcome(s) (non-destructive reset); history preserved.`);
    return { success: true, archived: Number(archived) };
  } catch (err: any) {
    console.error('[Trade Evidence SQLite] Error archiving outcomes:', err.message);
    return { success: false, archived: 0 };
  }
}

/**
 * Creates an End-of-Day (EOD) empirical snapshot archiver (Phase 5)
 * Captures daily trades, cumulative performance, and factor regimes into data/eod_archive_{date}.json
 */
/** Resolve a revision-aware EOD archive path so a second run on the same date
 *  never overwrites the same-day history (GGMD-010). */
function resolveEodArchivePath(dateStr: string): { path: string; revision: number } {
  const base = path.join(DATA_DIR, `eod_archive_${dateStr}`);
  let revision = 1;
  let candidate = `${base}.json`;
  while (fs.existsSync(candidate)) {
    revision++;
    candidate = `${base}_rev${revision}.json`;
  }
  return { path: candidate, revision };
}

export function generateEodArchiveSnapshot(customDate?: string): { success: boolean; filePath?: string; revision?: number; totalTrades?: number; netPnlUSD?: number; error?: string } {
  try {
    const allOutcomes = getOutcomesFromDb();
    const dateStr = customDate || getIstDateKey(); // YYYY-MM-DD (ET via etClock shim)
    const { path: archivePath, revision } = resolveEodArchivePath(dateStr);
    
    // Filter strictly by trades executed on the requested date
    const outcomes = allOutcomes.filter(o => {
      if (!o.timestampMs) return false;
      const tradeDateStr = getIstDateKey(o.timestampMs);
      return tradeDateStr === dateStr;
    });

    let totalPnl = 0;
    let totalWins = 0;
    let totalLosses = 0;
    let totalCosts = 0;

    outcomes.forEach(o => {
      totalPnl += (o.netPnlUSD || 0);
      totalCosts += (o.costsUSD || 0);
      if (o.result === 'WIN') totalWins++;
      else if (o.result === 'LOSS') totalLosses++;
    });

    const summary = {
      archiveDate: dateStr,
      revision,
      generatedAt: new Date().toISOString(),
      totalTrades: outcomes.length,
      wins: totalWins,
      losses: totalLosses,
      winRatePct: outcomes.length > 0 ? +((totalWins / outcomes.length) * 100).toFixed(1) : 0,
      totalNetPnlUSD: +totalPnl.toFixed(2),
      totalFrictionCostsUSD: +totalCosts.toFixed(2),
      trades: outcomes
    };

    fs.writeFileSync(archivePath, JSON.stringify(summary, null, 2), 'utf-8');
    // Latest pointer (GGMD-010) so the UI/readers resolve the newest revision.
    try {
      fs.writeFileSync(path.join(DATA_DIR, 'eod_archive_latest.json'), JSON.stringify({ archiveDate: dateStr, revision, filePath: archivePath }, null, 2), 'utf-8');
    } catch {
      /* best-effort pointer */
    }
    console.log(`[EOD Archiver] Successfully saved daily snapshot rev${revision} for ${dateStr} to ${archivePath} (${outcomes.length} trades, $${totalPnl.toFixed(2)} Net PnL)`);

    return {
      success: true,
      filePath: archivePath,
      revision,
      totalTrades: outcomes.length,
      netPnlUSD: +totalPnl.toFixed(2)
    };
  } catch (err: any) {
    console.error('[EOD Archiver] Error generating snapshot:', err.message);
    return { success: false, error: err.message };
  }
}

/**
 * Hydrate empirical trade outcomes from Firestore durable list into SQLite
 */
export function hydrateOutcomesFromDurableList(durableOutcomes: DbEmpiricalOutcome[]): { success: boolean; inserted: number; total: number } {
  if (!dbInstance) return { success: false, inserted: 0, total: 0 };
  if (!Array.isArray(durableOutcomes) || durableOutcomes.length === 0) {
    return { success: true, inserted: 0, total: countOutcomesFromDb() };
  }

  let insertedCount = 0;
  try {
    for (const outcome of durableOutcomes) {
      if (!outcome || !outcome.symbol) continue;
      const res = recordOutcomeToDb(outcome, { silent: true });
      if (res.success) insertedCount++;
    }
    // One coalesced disk flush for the whole hydration batch (SRV-002), then a
    // COUNT query for the true total (SRV-001 capped the row-fetch default).
    flushDatabaseDeferred();
    const currentTotal = countOutcomesFromDb();
    console.log(`[Trade Evidence SQLite] Hydrated ${insertedCount} outcomes from durable store (total now: ${currentTotal}).`);
    return { success: true, inserted: insertedCount, total: currentTotal };
  } catch (err: any) {
    console.error('[Trade Evidence SQLite] Error hydrating outcomes from durable store:', err.message);
    return { success: false, inserted: insertedCount, total: countOutcomesFromDb() };
  }
}
