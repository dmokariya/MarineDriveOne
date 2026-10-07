// scripts/historicalResearch.ts
// READ-ONLY historical research runner. Fetches historical bars and runs the
// exit-policy study + strategy screener, then writes a bounded JSON report.
// RESEARCH ONLY — never feeds calibration, ranking, or evidence.
//
// Run: npm run historical-research   (env: HIST_DAYS, HIST_SYMBOLS optional)

import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fetchHistoricalBarsForSymbol } from '../server/historicalBarsProvider.js';
import { runHistoricalExitStudy, HIST_EXIT_POLICIES, type ExitPolicyName } from '../src/utils/historicalExitPolicyStudy.js';
import { collectHistoricalSamples, screenStrategiesHistorically, screenStrategiesWalkForward, screenStrategiesWalkForwardRolling } from '../src/utils/historicalStrategyScreener.js';
import { TOP_LIQUID_EQUITIES } from '../src/data/contracts.js';

const DATA = process.env.MARINEDRIVE_DATA_DIR || process.env.GOLDENGATE_DATA_DIR || path.join(process.cwd(), 'data');
const DAYS = Math.max(5, Math.min(120, Number(process.env.HIST_DAYS) || 60));
const DEFAULT_SYMBOLS = ['SPY', 'QQQ', 'IWM', ...TOP_LIQUID_EQUITIES.slice(0, 8).map((e) => e.symbol)];
const SYMBOLS = (process.env.HIST_SYMBOLS ? process.env.HIST_SYMBOLS.split(',') : DEFAULT_SYMBOLS)
  .map((s) => s.trim().toUpperCase()).filter(Boolean).slice(0, 20);

async function main(): Promise<void> {
  console.log(`Historical research: ${SYMBOLS.length} symbols, ${DAYS} days of 5m bars (research only).`);
  const exitAgg = new Map<ExitPolicyName, { n: number; totalR: number; wins: number }>();
  for (const p of HIST_EXIT_POLICIES) exitAgg.set(p, { n: 0, totalR: 0, wins: 0 });
  const stratAgg = new Map<string, { n: number; totalR: number; wins: number }>();
  const wfAgg = new Map<string, { trainN: number; trainR: number; testN: number; testR: number }>();
  const rollAgg = new Map<string, { trainN: number; trainR: number; testN: number; testR: number; evaluable: number; positive: number }>();
  const perSymbol: Array<{ symbol: string; bars: number; entries: number; verdict: string; bestPolicy: string | null }> = [];

  for (const symbol of SYMBOLS) {
    const bars = await fetchHistoricalBarsForSymbol(symbol, DAYS);
    if (bars.length < 60) {
      console.log(`  ${symbol.padEnd(6)} insufficient bars (${bars.length}) — skipped`);
      continue;
    }
    // Expensive lookahead-safe pass ONCE per symbol; all three screens reuse it.
    const samples = collectHistoricalSamples(bars);
    const study = runHistoricalExitStudy(symbol, bars);
    for (const row of study.policies) {
      const a = exitAgg.get(row.policy)!;
      a.n += row.n;
      a.totalR += row.totalR;
      a.wins += Math.round((row.winRatePct / 100) * row.n);
    }
    perSymbol.push({ symbol, bars: bars.length, entries: study.entries, verdict: study.verdict, bestPolicy: study.bestPolicy });

    const screen = screenStrategiesHistorically(symbol, bars, {}, samples);
    for (const row of screen.strategies) {
      const a = stratAgg.get(row.strategyVersion) ?? { n: 0, totalR: 0, wins: 0 };
      a.n += row.n;
      a.totalR += row.totalR;
      a.wins += Math.round((row.winRatePct / 100) * row.n);
      stratAgg.set(row.strategyVersion, a);
    }

    // Real-data walk-forward (in-sample vs unseen out-of-sample split).
    const wf = screenStrategiesWalkForward(symbol, bars, {}, samples);
    for (const row of wf.strategies) {
      const a = wfAgg.get(row.strategyVersion) ?? { trainN: 0, trainR: 0, testN: 0, testR: 0 };
      a.trainN += row.trainN;
      a.trainR += row.trainExpectancyR * row.trainN;
      a.testN += row.testN;
      a.testR += row.testExpectancyR * row.testN;
      wfAgg.set(row.strategyVersion, a);
    }
    const roll = screenStrategiesWalkForwardRolling(symbol, bars, {}, samples);
    for (const row of roll.strategies) {
      const a = rollAgg.get(row.strategyVersion) ?? { trainN: 0, trainR: 0, testN: 0, testR: 0, evaluable: 0, positive: 0 };
      a.trainN += row.trainN;
      a.trainR += row.trainExpectancyR * row.trainN;
      a.testN += row.testN;
      a.testR += row.testExpectancyR * row.testN;
      a.evaluable += row.evaluableWindows;
      a.positive += row.positiveWindows;
      rollAgg.set(row.strategyVersion, a);
    }
    console.log(`  ${symbol.padEnd(6)} bars=${String(bars.length).padEnd(5)} exitEntries=${String(study.entries).padEnd(4)} exit=${study.verdict} screener=${screen.strategies.length} strategies OOSsurvivors=${wf.survivors.length} rollingSurvivors=${roll.survivors.length}`);
  }

  const exitPolicies = [...exitAgg.entries()].map(([policy, a]) => ({
    policy,
    n: a.n,
    avgR: a.n ? +(a.totalR / a.n).toFixed(4) : 0,
    winRatePct: a.n ? +((100 * a.wins) / a.n).toFixed(1) : 0,
    totalR: +a.totalR.toFixed(3)
  }));

  const strategies = [...stratAgg.entries()].map(([strategyVersion, a]) => ({
    strategyVersion,
    n: a.n,
    expectancyR: a.n ? +(a.totalR / a.n).toFixed(4) : 0,
    winRatePct: a.n ? +((100 * a.wins) / a.n).toFixed(1) : 0,
    totalR: +a.totalR.toFixed(3)
  })).sort((x, y) => y.expectancyR - x.expectancyR);

  const walkForward = [...wfAgg.entries()].map(([strategyVersion, a]) => {
    const trainExpectancyR = a.trainN ? +(a.trainR / a.trainN).toFixed(4) : 0;
    const testExpectancyR = a.testN ? +(a.testR / a.testN).toFixed(4) : 0;
    let verdict: 'SURVIVOR' | 'OVERFIT' | 'NO_EDGE' | 'INSUFFICIENT' = 'INSUFFICIENT';
    if (a.trainN >= 10 && a.testN >= 5) {
      if (trainExpectancyR > 0 && testExpectancyR > 0) verdict = 'SURVIVOR';
      else if (trainExpectancyR > 0) verdict = 'OVERFIT';
      else verdict = 'NO_EDGE';
    }
    return { strategyVersion, trainN: a.trainN, testN: a.testN, trainExpectancyR, testExpectancyR, verdict };
  }).sort((x, y) => y.testExpectancyR - x.testExpectancyR);

  const rollingWalkForward = [...rollAgg.entries()].map(([strategyVersion, a]) => {
    const trainExpectancyR = a.trainN ? +(a.trainR / a.trainN).toFixed(4) : 0;
    const testExpectancyR = a.testN ? +(a.testR / a.testN).toFixed(4) : 0;
    let verdict: 'SURVIVOR' | 'OVERFIT' | 'NO_EDGE' | 'INSUFFICIENT' = 'INSUFFICIENT';
    if (a.trainN >= 10 && a.testN >= 5) {
      if (trainExpectancyR <= 0) verdict = 'NO_EDGE';
      else if (testExpectancyR > 0 && a.evaluable >= 1 && a.positive === a.evaluable) verdict = 'SURVIVOR';
      else verdict = 'OVERFIT';
    }
    return { strategyVersion, trainN: a.trainN, testN: a.testN, trainExpectancyR, testExpectancyR, evaluableWindows: a.evaluable, positiveWindows: a.positive, verdict };
  }).sort((x, y) => y.testExpectancyR - x.testExpectancyR);

  const report = {
    version: 'HIST_RESEARCH_V2',
    researchOnly: true,
    generatedAtMs: Date.now(),
    days: DAYS,
    symbols: SYMBOLS,
    perSymbol,
    exitPolicies,
    strategies,
    walkForward,
    rollingWalkForward
  };

  const outFile = path.join(DATA, 'historical_research.json');
  fs.writeFileSync(outFile, JSON.stringify(report, null, 2), 'utf8');

  console.log('\n--- Exit policies (aggregated, historical) ---');
  for (const p of [...exitPolicies].sort((a, b) => b.avgR - a.avgR)) {
    console.log(`  ${p.policy.padEnd(14)} n=${String(p.n).padEnd(6)} avgR=${p.avgR} win=${p.winRatePct}% totalR=${p.totalR}`);
  }
  console.log('\n--- Strategy screen (historical expectancy R, n>=20) ---');
  const ranked = strategies.filter((s) => s.n >= 20);
  if (ranked.length === 0) console.log('  (no strategy reached n>=20 historically)');
  for (const s of ranked.slice(0, 15)) {
    console.log(`  ${s.strategyVersion.padEnd(26)} n=${String(s.n).padEnd(5)} E(R)=${s.expectancyR} win=${s.winRatePct}%`);
  }
  console.log('\n--- Walk-forward OOS survival (train vs unseen test split) ---');
  const survivors = walkForward.filter((s) => s.verdict === 'SURVIVOR');
  const overfit = walkForward.filter((s) => s.verdict === 'OVERFIT');
  const noEdge = walkForward.filter((s) => s.verdict === 'NO_EDGE');
  const insufficient = walkForward.filter((s) => s.verdict === 'INSUFFICIENT');
  console.log(`  survivors=${survivors.length} overfit=${overfit.length} no_edge=${noEdge.length} insufficient=${insufficient.length}`);
  for (const s of survivors.slice(0, 15)) {
    console.log(`  ✅ ${s.strategyVersion.padEnd(26)} trainE(R)=${s.trainExpectancyR} testE(R)=${s.testExpectancyR} (n=${s.trainN}/${s.testN})`);
  }
  for (const s of overfit.slice(0, 8)) {
    console.log(`  ⚠️  ${s.strategyVersion.padEnd(26)} trainE(R)=${s.trainExpectancyR} testE(R)=${s.testExpectancyR} (OVERFIT: failed OOS)`);
  }

  console.log('\n--- Multi-window rolling survival (positive in EVERY unseen window) ---');
  const rollSurvivors = rollingWalkForward.filter((s) => s.verdict === 'SURVIVOR');
  const rollOverfit = rollingWalkForward.filter((s) => s.verdict === 'OVERFIT');
  const rollNoEdge = rollingWalkForward.filter((s) => s.verdict === 'NO_EDGE');
  const rollInsuff = rollingWalkForward.filter((s) => s.verdict === 'INSUFFICIENT');
  console.log(`  survivors=${rollSurvivors.length} overfit=${rollOverfit.length} no_edge=${rollNoEdge.length} insufficient=${rollInsuff.length}`);
  for (const s of rollSurvivors.slice(0, 15)) {
    console.log(`  ✅ ${s.strategyVersion.padEnd(26)} trainE(R)=${s.trainExpectancyR} testE(R)=${s.testExpectancyR} windows=${s.positiveWindows}/${s.evaluableWindows}`);
  }

  console.log(`\nwrote ${outFile}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
