// scripts/decisionResearch.ts
// READ-ONLY decision-grade research runner. One command that ranks
// strategy x exit-policy x regime by rolling out-of-sample expectancy, after
// real costs, with effective-N and a PASS/FAIL bar. Writes data/decision_research.json.
// RESEARCH ONLY — never feeds calibration, ranking, or evidence.
//
// Run: npm run decision-research   (env: HIST_DAYS, HIST_SYMBOLS optional)

import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fetchHistoricalBarsForSymbol } from '../server/historicalBarsProvider.js';
import { collectDecisionSamples, evaluateDecisionGrid, type DecisionSample } from '../src/utils/decisionGradeResearch.js';
import { TOP_LIQUID_EQUITIES } from '../src/data/contracts.js';

const DATA = process.env.MARINEDRIVE_DATA_DIR || process.env.GOLDENGATE_DATA_DIR || path.join(process.cwd(), 'data');
const DAYS = Math.max(5, Math.min(120, Number(process.env.HIST_DAYS) || 60));
const DEFAULT_SYMBOLS = ['SPY', 'QQQ', 'IWM', ...TOP_LIQUID_EQUITIES.slice(0, 8).map((e) => e.symbol)];
const SYMBOLS = (process.env.HIST_SYMBOLS ? process.env.HIST_SYMBOLS.split(',') : DEFAULT_SYMBOLS)
  .map((s) => s.trim().toUpperCase()).filter(Boolean).slice(0, 20);

async function main(): Promise<void> {
  console.log(`Decision research: ${SYMBOLS.length} symbols, ${DAYS} days of 5m bars (research only).`);
  const all: DecisionSample[] = [];
  for (const symbol of SYMBOLS) {
    const bars = await fetchHistoricalBarsForSymbol(symbol, DAYS);
    if (bars.length < 60) { console.log(`  ${symbol.padEnd(6)} insufficient bars (${bars.length}) — skipped`); continue; }
    const samples = collectDecisionSamples(bars, symbol);
    all.push(...samples);
    console.log(`  ${symbol.padEnd(6)} bars=${String(bars.length).padEnd(5)} samples=${samples.length}`);
  }

  const report = evaluateDecisionGrid(all, SYMBOLS);
  fs.writeFileSync(path.join(DATA, 'decision_research.json'), JSON.stringify(report, null, 2), 'utf8');

  console.log(`\nSamples pooled: ${all.length}`);
  console.log(`PASS bar: testE >= ${report.acceptance.minTestExpectancyR}, positive in EVERY evaluable window, effectiveN >= ${report.acceptance.minEffectiveN}`);

  console.log(`\n--- WINNERS (PASS): ${report.winners.length} ---`);
  for (const w of report.winners) {
    console.log(`  ✅ ${w.strategyVersion.padEnd(26)} ${w.policy.padEnd(12)} effN=${w.effectiveN} testE=${w.testExpectancyR} windows=${w.positiveWindows}/${w.evaluableWindows}`);
  }
  if (report.winners.length === 0) console.log('  (none — no strategy x exit-policy passes the rolling OOS bar)');

  console.log('\n--- Top 15 by out-of-sample expectancy ---');
  console.log('  verdict      strategy                   policy       n     effN  trainE   testE   windows');
  for (const r of report.rows.slice(0, 15)) {
    console.log(`  ${r.verdict.padEnd(12)} ${r.strategyVersion.padEnd(26)} ${r.policy.padEnd(12)} ${String(r.n).padEnd(5)} ${String(r.effectiveN).padEnd(5)} ${String(r.trainExpectancyR).padEnd(8)} ${String(r.testExpectancyR).padEnd(7)} ${r.positiveWindows}/${r.evaluableWindows}`);
  }

  console.log('\n--- Regime x exit-policy expectancyR (pooled) ---');
  for (const rp of report.regimePolicy.sort((a, b) => b.expectancyR - a.expectancyR).slice(0, 12)) {
    console.log(`  ${rp.regime.padEnd(18)} ${rp.policy.padEnd(12)} n=${String(rp.n).padEnd(6)} effN=${String(rp.effectiveN).padEnd(5)} E(R)=${rp.expectancyR}`);
  }

  const outFile = path.join(DATA, 'decision_research.json');
  console.log(`\nwrote ${outFile}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
