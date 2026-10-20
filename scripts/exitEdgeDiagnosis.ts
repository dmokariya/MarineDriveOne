// scripts/exitEdgeDiagnosis.ts
// READ-ONLY diagnosis of the live Shadow evidence store.
// Run: npx tsx scripts/exitEdgeDiagnosis.ts  (or: npm run edge-diagnosis)
//
// Answers the operational questions behind the negative expectancy without
// changing trading, learning, ranking, or persisted state:
//   1. Is the loss concentrated in stop-outs, and do those entries ever work?
//   2. Does the loss differ by option side (CE vs PE) and regime?
//   3. Do long holding times / app downtime explain the result?
//   4. What is sitting in UNKNOWN-regime and reason-less outcomes?
//
// The trusted filter mirrors the canonical gate fields (VERIFIED_SHADOW +
// ALPACA_LIVE + AUTO + post-epoch + known regime + not archived). Evidence-proof
// validation itself was already applied when is_execution_verified was written.

import fs from 'node:fs';
import path from 'node:path';
import initSqlJs from 'sql.js';
import { activeLearningEpochStartMs } from '../src/utils/learningEpoch.js';

const DATA = process.env.MARINEDRIVE_DATA_DIR || process.env.GOLDENGATE_DATA_DIR || path.join(process.cwd(), 'data');
const EPOCH = activeLearningEpochStartMs();

const TRUSTED = `
  archived = 0
  AND timestamp_ms >= ${EPOCH}
  AND is_execution_verified = 1
  AND execution_quality = 'VERIFIED_SHADOW'
  AND quote_source = 'ALPACA_LIVE'
  AND origin = 'AUTO'
  AND market_regime != 'UNKNOWN'
`;

function table(columns: string[], rows: unknown[][]): string {
  const width = columns.map((c, i) =>
    Math.max(c.length, ...rows.map(r => String(r[i] ?? '').length))
  );
  const line = (cells: unknown[]) =>
    cells.map((c, i) => String(c ?? '').padEnd(width[i])).join('  ');
  const separator = width.map(w => '-'.repeat(w)).join('  ');
  return [line(columns), separator, ...rows.map(line)].join('\n');
}

async function main(): Promise<void> {
  const dbPath = path.join(DATA, 'trade_evidence.sqlite');
  if (!fs.existsSync(dbPath)) {
    console.error(`No evidence store at ${dbPath}`);
    process.exit(1);
  }
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(dbPath));
  const q = (sql: string): { columns: string[]; rows: unknown[][] } => {
    const res = db.exec(sql)[0];
    return res ? { columns: res.columns, rows: res.values as unknown[][] } : { columns: [], rows: [] };
  };
  const print = (title: string, sql: string) => {
    const { columns, rows } = q(sql);
    console.log(`\n${title}`);
    console.log(rows.length > 0 ? table(columns, rows) : '  (no rows)');
  };

  print('1) Trusted sample (ET close date)', `
    SELECT COUNT(*) AS n,
           MIN(date(datetime(timestamp_ms/1000,'unixepoch','-4 hours'))) AS first_et,
           MAX(date(datetime(timestamp_ms/1000,'unixepoch','-4 hours'))) AS last_et,
           COUNT(DISTINCT date(datetime(timestamp_ms/1000,'unixepoch','-4 hours'))) AS days,
           ROUND(SUM(net_pnl_usd),2) AS net_usd,
           ROUND(100.0*SUM(CASE WHEN net_pnl_usd>0 THEN 1 ELSE 0 END)/COUNT(*),1) AS win_pct,
           ROUND(AVG(r_multiple),3) AS avg_r
    FROM empirical_trade_outcomes WHERE ${TRUSTED}
  `);

  print('2) Per ET day', `
    SELECT date(datetime(timestamp_ms/1000,'unixepoch','-4 hours')) AS et_day,
           COUNT(*) AS n,
           ROUND(100.0*SUM(CASE WHEN net_pnl_usd>0 THEN 1 ELSE 0 END)/COUNT(*),1) AS win_pct,
           ROUND(SUM(net_pnl_usd),2) AS net_usd,
           MIN(strftime('%H:%M',datetime(timestamp_ms/1000,'unixepoch','-4 hours'))) AS first_exit_et,
           MAX(strftime('%H:%M',datetime(timestamp_ms/1000,'unixepoch','-4 hours'))) AS last_exit_et
    FROM empirical_trade_outcomes WHERE ${TRUSTED}
    GROUP BY et_day ORDER BY et_day
  `);

  print('3) Exit reasons', `
    SELECT COALESCE(NULLIF(exit_reason,''),'(blank)') AS reason,
           COUNT(*) AS n,
           ROUND(AVG(net_pnl_usd),2) AS avg_usd,
           ROUND(SUM(net_pnl_usd),2) AS net_usd
    FROM empirical_trade_outcomes WHERE ${TRUSTED}
    GROUP BY reason ORDER BY net_usd
  `);

  print('4) Stop follow-through (was the entry ever +0.5R before stopping?)', `
    SELECT CASE WHEN CAST(json_extract(capital_productivity_metrics,'$.MFE_R') AS REAL) >= 0.5
                THEN 'reached +0.5R' ELSE 'never +0.5R' END AS follow_through,
           COUNT(*) AS n,
           ROUND(AVG(net_pnl_usd),2) AS avg_usd
    FROM empirical_trade_outcomes
    WHERE ${TRUSTED} AND exit_reason = 'STOP_LOSS_HIT'
    GROUP BY follow_through
  `);

  print('5) Option side / equity', `
    SELECT instrument_type, option_type, COUNT(*) AS n,
           ROUND(100.0*SUM(CASE WHEN net_pnl_usd>0 THEN 1 ELSE 0 END)/COUNT(*),1) AS win_pct,
           ROUND(AVG(net_pnl_usd),2) AS avg_usd,
           ROUND(SUM(net_pnl_usd),2) AS net_usd
    FROM empirical_trade_outcomes WHERE ${TRUSTED}
    GROUP BY instrument_type, option_type ORDER BY net_usd
  `);

  print('6) Option side x regime', `
    SELECT instrument_type || ':' || option_type AS inst,
           market_regime, COUNT(*) AS n,
           ROUND(100.0*SUM(CASE WHEN net_pnl_usd>0 THEN 1 ELSE 0 END)/COUNT(*),1) AS win_pct,
           ROUND(AVG(r_multiple),3) AS avg_r,
           ROUND(SUM(net_pnl_usd),2) AS net_usd
    FROM empirical_trade_outcomes WHERE ${TRUSTED}
    GROUP BY inst, market_regime
    HAVING n >= 20
    ORDER BY avg_r
  `);

  print('7) Holding time (app downtime / stale positions)', `
    SELECT CASE WHEN h > 1440 THEN '>1 day'
                WHEN h > 240 THEN '4h-1d'
                WHEN h > 60 THEN '1-4h'
                WHEN h > 15 THEN '15-60m'
                ELSE '<=15m' END AS bucket,
           COUNT(*) AS n,
           ROUND(AVG(net_pnl_usd),2) AS avg_usd,
           ROUND(SUM(net_pnl_usd),2) AS net_usd
    FROM (
      SELECT net_pnl_usd, CAST(json_extract(capital_productivity_metrics,'$.holdingTimeMinutes') AS REAL) AS h
      FROM empirical_trade_outcomes WHERE ${TRUSTED}
    ) WHERE h IS NOT NULL
    GROUP BY bucket
    ORDER BY CASE bucket WHEN '<=15m' THEN 1 WHEN '15-60m' THEN 2 WHEN '1-4h' THEN 3 WHEN '4h-1d' THEN 4 ELSE 5 END
  `);

  print('8) UNKNOWN-regime audit (excluded from trusted totals)', `
    SELECT date(datetime(timestamp_ms/1000,'unixepoch','-4 hours')) AS et_day,
           COUNT(*) AS n,
           ROUND(100.0*SUM(CASE WHEN net_pnl_usd>0 THEN 1 ELSE 0 END)/COUNT(*),1) AS win_pct,
           ROUND(SUM(net_pnl_usd),2) AS net_usd,
           MIN(COALESCE(NULLIF(exit_reason,''),'(blank)')) AS sample_reason
    FROM empirical_trade_outcomes
    WHERE archived=0 AND timestamp_ms >= ${EPOCH} AND is_execution_verified=1
      AND execution_quality='VERIFIED_SHADOW' AND quote_source='ALPACA_LIVE'
      AND origin='AUTO' AND market_regime='UNKNOWN'
    GROUP BY et_day ORDER BY et_day
  `);

  console.log('\nRead-only report; no trading, learning, ranking or persistence was changed.');
}

main().catch(err => {
  console.error('edge diagnosis failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
