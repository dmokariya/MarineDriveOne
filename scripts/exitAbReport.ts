// scripts/exitAbReport.ts
// READ-ONLY A/B readout for the active SHADOW exit-policy experiment
// (MARINEDRIVE_SHADOW_EXIT_POLICY=NO_TARGET). Compares verified SHADOW outcomes
// BEFORE vs AFTER a cutoff instant (the flip), by expectancy and exit-reason mix.
//
// Opens the SQLite file read-only via sql.js — never writes, never touches the
// running server's store.
//
// Run: npm run exit-ab-report   (env: MARINEDRIVE_EXIT_AB_CUTOFF_MS to override)

import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import initSqlJs from 'sql.js';

const DATA = process.env.MARINEDRIVE_DATA_DIR || process.env.GOLDENGATE_DATA_DIR || path.join(process.cwd(), 'data');
const DB_FILE = path.join(DATA, 'trade_evidence.sqlite');
// Server restart that enabled the NO_TARGET variant (2026-10-15 20:13:01Z).
// Revert/next flip: update this default (or pass MARINEDRIVE_EXIT_AB_CUTOFF_MS).
const DEFAULT_CUTOFF_MS = 1792095181000;
const CUTOFF = Number(process.env.MARINEDRIVE_EXIT_AB_CUTOFF_MS) || DEFAULT_CUTOFF_MS;
const ARM_LABEL = process.env.MARINEDRIVE_EXIT_AB_ARM_LABEL || 'NO_TARGET variant';

interface Row { strategyVersion: string; result: string; r: number; net: number; exitReason: string; ts: number; }

async function main(): Promise<void> {
  const SQL = await initSqlJs({ locateFile: () => path.join(process.cwd(), 'node_modules/sql.js/dist/sql-wasm.wasm') });
  const db = new SQL.Database(fs.readFileSync(DB_FILE));
  const res = db.exec(
    `SELECT strategy_version, result, r_multiple, net_pnl_usd, COALESCE(exit_reason,''), timestamp_ms
     FROM empirical_trade_outcomes
     WHERE trading_mode='SHADOW' AND book<>'LITE' AND is_execution_verified=1 AND archived=0
       AND timestamp_ms >= ${Number(process.env.MARINEDRIVE_EXIT_AB_EPOCH_MS) || 1790350800000}`
  );
  const rows: Row[] = [];
  if (res[0]) {
    for (const v of res[0].values) {
      rows.push({ strategyVersion: String(v[0]), result: String(v[1]), r: Number(v[2]), net: Number(v[3]), exitReason: String(v[4]), ts: Number(v[5]) });
    }
  }

  const pre = rows.filter((r) => r.ts < CUTOFF);
  const post = rows.filter((r) => r.ts >= CUTOFF);

  const summarize = (name: string, list: Row[]) => {
    const n = list.length;
    const avgR = n ? +(list.reduce((a, r) => a + r.r, 0) / n).toFixed(4) : 0;
    const winPct = n ? +((100 * list.filter((r) => r.r > 0).length) / n).toFixed(1) : 0;
    const avgNet = n ? +(list.reduce((a, r) => a + r.net, 0) / n).toFixed(4) : 0;
    console.log(`\n--- ${name}: n=${n} ---`);
    if (!n) { console.log('  (no outcomes)'); return; }
    console.log(`  avgR=${avgR}  winPct=${winPct}%  avgNet=$${avgNet}`);
    const mix = new Map<string, number>();
    for (const r of list) mix.set(r.exitReason || '(blank)', (mix.get(r.exitReason || '(blank)') ?? 0) + 1);
    const top = [...mix.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
    console.log('  exit reasons: ' + top.map(([k, c]) => `${k}=${c}`).join(', '));
  };

  console.log(`SHADOW exit-policy A/B (verified FULL SHADOW outcomes). Cutoff=${new Date(CUTOFF).toISOString()}`);
  summarize('PRE-flip (default exits)', pre);
  summarize(`POST-flip (${ARM_LABEL})`, post);

  if (post.length > 0) {
    console.log('\n--- POST-flip by strategy ---');
    const byS = new Map<string, Row[]>();
    for (const r of post) {
      if (!byS.has(r.strategyVersion)) byS.set(r.strategyVersion, []);
      byS.get(r.strategyVersion)!.push(r);
    }
    for (const [s, list] of [...byS.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 10)) {
      const avgR = +(list.reduce((a, r) => a + r.r, 0) / list.length).toFixed(3);
      console.log(`  ${s.padEnd(26)} n=${String(list.length).padEnd(4)} avgR=${avgR}`);
    }
  } else {
    console.log('\nNo POST-flip outcomes yet — the A/B needs the next live session.');
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
