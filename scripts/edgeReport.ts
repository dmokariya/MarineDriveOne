// scripts/edgeReport.ts
// READ-ONLY edge report over the live Shadow evidence store + selection ledger.
// Run: npx tsx scripts/edgeReport.ts
//
// Prints Phases 1-3 measurement (expectancy + CI, concentration, excursion
// asymmetry, cohort breakdown, exit efficiency, Q4 filter expectancy) and the
// Phase-5 pre-registered promotion scorecard. It never writes or trades.

import fs from 'node:fs';
import path from 'node:path';
import initSqlJs from 'sql.js';
import {
  summarizeEdge,
  concentration,
  directionalExcursionAsymmetry,
  bootstrapMeanCI,
  byRegime,
  byDirection,
  byInstrument,
  byStrategy,
  type EdgeOutcome,
  type CohortRow
} from '../src/utils/tradeEdgeAnalysis.js';
import {
  mfeCaptureReport,
  trailingUpperBound,
  exitEfficiencyByInstrument,
  type ExitOutcome
} from '../src/utils/exitEfficiencyAnalysis.js';
import { evaluatePromotion } from '../src/utils/promotionScorecard.js';
import { compareExitPolicies, type ExitPathRecord } from '../src/utils/exitPathAnalysis.js';
import { evaluateCohortGates, type CohortEdgeRow } from '../src/utils/cohortEdgeGate.js';
import { evaluateWalkForward } from '../src/utils/evidenceWalkForward.js';
import { alphaBetaRegression, conditionalByUnderlyingDirection, type AlphaBetaRow } from '../src/utils/alphaBetaAnalysis.js';

const DATA = process.env.MARINEDRIVE_DATA_DIR || process.env.GOLDENGATE_DATA_DIR || path.join(process.cwd(), 'data');

function fmt(n: number | null | undefined, dp = 2): string {
  return n === null || n === undefined || !Number.isFinite(n) ? 'n/a' : n.toFixed(dp);
}

function printCohorts(title: string, rows: CohortRow[]): void {
  console.log(`\n${title}`);
  for (const r of rows) {
    const ci = r.expectancyCI ? ` CI[${fmt(r.expectancyCI.low)}, ${fmt(r.expectancyCI.high)}]` : '';
    console.log(`  ${r.key.padEnd(22)} n=${String(r.n).padEnd(4)} net=$${String(r.netPnlUSD).padEnd(10)} win=${String(r.winRatePct).padStart(5)}% E=$${fmt(r.expectancyUSD)} E(R)=${fmt(r.expectancyR, 3)}${ci}`);
  }
}

async function main(): Promise<void> {
  const SQL = await initSqlJs();
  const dbPath = path.join(DATA, 'trade_evidence.sqlite');
  if (!fs.existsSync(dbPath)) {
    console.error(`No evidence store at ${dbPath}`);
    process.exit(1);
  }
  const db = new SQL.Database(fs.readFileSync(dbPath));
  const res = db.exec("SELECT id, symbol, strategy_version, instrument_type, position_side, market_regime, net_pnl_usd, gross_pnl_usd, costs_usd, r_multiple, capital_productivity_metrics, timestamp_ms, entry_price, exit_price, evidence_proof FROM empirical_trade_outcomes");
  const rows = res[0] ? res[0].values : [];

  const edge: EdgeOutcome[] = [];
  const exits: ExitOutcome[] = [];
  const alphaBetaRows: AlphaBetaRow[] = [];
  for (const r of rows) {
    let cpm: Record<string, unknown> = {};
    try { cpm = JSON.parse(String(r[10] || '{}')); } catch { cpm = {}; }
    let proof: Record<string, unknown> = {};
    try { proof = JSON.parse(String(r[14] || '{}')); } catch { proof = {}; }
    const pct = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : (Number.isFinite(Number(v)) ? Number(v) : null));
    const instrumentType = String(r[3] || 'UNKNOWN');
    const direction: 'LONG' | 'SHORT' = String(r[4]).toUpperCase() === 'SHORT' ? 'SHORT' : 'LONG';
    const entryPrice = Number(r[12]) || 0;
    const exitPrice = Number(r[13]) || 0;
    const e: EdgeOutcome = {
      id: String(r[0]), symbol: String(r[1]), strategyVersion: String(r[2] || 'UNKNOWN'),
      instrumentType,
      direction,
      marketRegime: String(r[5] || 'UNKNOWN'),
      netPnlUSD: Number(r[6]) || 0, grossPnlUSD: Number(r[7]) || 0, costsUSD: Number(r[8]) || 0,
      rMultiple: Number(r[9]) || 0,
      mfePct: pct(cpm.MFE_PCT), maePct: pct(cpm.MAE_PCT), timestampMs: Number(r[11]) || 0
    };
    edge.push(e);
    exits.push({ netPnlUSD: e.netPnlUSD, grossPnlUSD: e.grossPnlUSD, mfeUsd: pct(cpm.MFE_INR), mfePct: e.mfePct, maePct: e.maePct, instrumentType });

    const uEntry = Number(proof.underlyingEntryPrice) || 0;
    const uExit = Number(proof.underlyingExitPrice) || 0;
    if (entryPrice > 0 && exitPrice > 0 && uEntry > 0 && uExit > 0) {
      const sign = direction === 'LONG' ? 1 : -1;
      alphaBetaRows.push({
        instrumentType,
        direction,
        tradeReturnPct: sign * ((exitPrice - entryPrice) / entryPrice) * 100,
        underlyingReturnPct: sign * ((uExit - uEntry) / uEntry) * 100
      });
    }
  }

  console.log('====================================================');
  console.log(' MarineDrive EDGE REPORT (read-only, Shadow evidence)');
  console.log('====================================================');
  console.log(`store: ${dbPath}`);
  const span = edge.map((e) => e.timestampMs).filter(Boolean);
  if (span.length) console.log(`range: ${new Date(Math.min(...span)).toISOString()} -> ${new Date(Math.max(...span)).toISOString()}`);

  const stats = summarizeEdge(edge);
  console.log('\n--- Overall ---');
  console.log(`  n=${stats.n} win=${stats.winRatePct}% CI[${stats.winRateCI.lowerPct},${stats.winRateCI.upperPct}] weights=${stats.wins}/${stats.losses}/${stats.breakevens}`);
  console.log(`  net=$${stats.netPnlUSD} gross=$${stats.grossPnlUSD} costs=$${stats.costsUSD} profitFactor=${stats.profitFactor ?? 'n/a'}`);
  console.log(`  avgNet=$${stats.avgNetUSD} avgR=${stats.avgR} nearBreakeven=${stats.nearBreakevenPct}%`);
  const netCI = bootstrapMeanCI(edge.map((e) => e.netPnlUSD));
  const rCI = bootstrapMeanCI(edge.map((e) => e.rMultiple));
  console.log(`  expectancy $ CI[${netCI.low}, ${netCI.high}] | expectancy R CI[${rCI.low}, ${rCI.high}]`);
  console.log(`  VERDICT: expectancy lower bound ${netCI.low > 0 ? 'POSITIVE' : rCI.low > 0 ? 'R-positive' : '<= 0 -> no proven edge'}`);

  const conc = concentration(edge);
  console.log('\n--- Concentration (luck vs edge) ---');
  console.log(`  top1=${conc.top1SharePct}% top3=${conc.top3SharePct}% HHI=${conc.hhi} best=$${conc.netFromBestTradeUSD}`);

  const asym = directionalExcursionAsymmetry(edge);
  console.log('\n--- Directional excursion asymmetry (entry skill vs beta) ---');
  console.log(`  observed=${asym.observed} avgMFE=${fmt(asym.avgMfePct)}% avg|MAE|=${fmt(asym.avgAbsMaePct)}% ratio=${fmt(asym.ratio, 3)} -> ${asym.verdict}`);

  printCohorts('--- By regime ---', byRegime(edge));
  printCohorts('--- By direction ---', byDirection(edge));
  printCohorts('--- By instrument ---', byInstrument(edge));
  printCohorts('--- By strategy (named only, n>=2) ---', byStrategy(edge).filter((c) => c.key !== 'SHADOW_EXPLORATION_V1' && c.n >= 2));

  const capture = mfeCaptureReport(exits);
  console.log('\n--- Exit efficiency (Phase 2) ---');
  console.log(`  MFE>=1%: ${capture.mfePositive} | gave back (net<=0): ${capture.gaveBack} (${capture.gaveBackPct}%) | kept: ${capture.kept}`);
  console.log(`  avg gross-capture: ${capture.avgCapturePct ?? 'n/a'}% | left on table: $${capture.totalLeftOnTableUSD} of $${capture.totalMfeUSD} MFE`);
  for (const p of trailingUpperBound(exits)) console.log(`  ${p.policy}: total=$${p.totalNetUSD} (${p.deltaVsActualUSD >= 0 ? '+' : ''}$${p.deltaVsActualUSD} vs actual) [optimistic ceiling]`);
  for (const { instrumentType, report } of exitEfficiencyByInstrument(exits)) {
    console.log(`  ${instrumentType}: MFE>=1% n=${report.mfePositive} gaveBack=${report.gaveBackPct}% capture=${report.avgCapturePct ?? 'n/a'}%`);
  }

  // Q4 filter expectancy
  const ledgerPath = path.join(DATA, 'marinedrive_selection_ledger.json');
  if (fs.existsSync(ledgerPath)) {
    const led = JSON.parse(fs.readFileSync(ledgerPath, 'utf8')) as Array<Record<string, unknown>>;
    const labeled = led.filter((r) => r.status === 'COMPLETED' && r.counterfactual);
    const acc = labeled.filter((r) => r.outcome === 'ACCEPTED').map((r) => Number((r.counterfactual as Record<string, unknown>).paperNetPnlUSD) || 0);
    const rej = labeled.filter((r) => r.outcome === 'REJECTED').map((r) => Number((r.counterfactual as Record<string, unknown>).paperNetPnlUSD) || 0);
    const avg = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
    console.log('\n--- Q4 filter expectancy (accepted vs rejected) ---');
    console.log(`  labeled=${labeled.length} accepted=${acc.length} E=$${fmt(avg(acc))} | rejected=${rej.length} E=$${fmt(avg(rej))}`);
  }

  // --- Alpha vs beta decomposition (options only; equity is definitionally beta=1) ---
  console.log('\n--- Alpha vs beta (option trades with captured underlying refs) ---');
  const optionRows = alphaBetaRows.filter((r) => r.instrumentType === 'OPTION');
  if (optionRows.length < 20) {
    console.log(`  only ${optionRows.length} option trade(s) have underlying entry/exit captured yet (need >=20). Instrumentation is live; check back after the next sessions.`);
  } else {
    const ab = alphaBetaRegression(optionRows);
    console.log(`  n=${ab.n} beta=${ab.beta} alpha=${ab.alpha}% r2=${ab.r2} -> ${ab.verdict}`);
    const split = conditionalByUnderlyingDirection(optionRows);
    console.log(`  favorable underlying moves: n=${split.favorable.n} avgReturn=${split.favorable.avgTradeReturnPct}% win=${split.favorable.winRatePct}%`);
    console.log(`  adverse underlying moves:   n=${split.adverse.n} avgReturn=${split.adverse.avgTradeReturnPct}% win=${split.adverse.winRatePct}%`);
    console.log(`  flat underlying moves:      n=${split.flat.n} avgReturn=${split.flat.avgTradeReturnPct}% win=${split.flat.winRatePct}%`);
  }

  const namedShare = (edge.filter((e) => e.strategyVersion && e.strategyVersion !== 'SHADOW_EXPLORATION_V1').length / Math.max(1, edge.length)) * 100;

  // --- Evidence-gated cohort gates (instrument x direction x regime) ---
  console.log('\n--- Cohort edge gates (confidently-negative cohorts) ---');
  const cohortRows: CohortEdgeRow[] = edge.map((e) => ({ instrumentType: e.instrumentType, direction: e.direction, marketRegime: e.marketRegime, rMultiple: e.rMultiple }));
  const gates = evaluateCohortGates(cohortRows);
  for (const g of gates) {
    const ci = g.ci.iters > 0 ? ` CI[${fmt(g.ci.low, 3)}, ${fmt(g.ci.high, 3)}]` : '';
    console.log(`  ${g.key.padEnd(28)} n=${String(g.n).padEnd(4)} E(R)=${fmt(g.expectancyR, 3)}${ci} -> ${g.verdict}`);
  }

  // --- Walk-forward (in-sample vs unseen out-of-sample by strategy) ---
  console.log('\n--- Walk-forward (70% train / 30% unseen test, by strategy) ---');
  const wf = evaluateWalkForward(edge.map((e) => ({ strategyVersion: e.strategyVersion, timestampMs: e.timestampMs, rMultiple: e.rMultiple, netPnlUSD: e.netPnlUSD })));
  console.log(`  split: train n=${wf.split.trainN} -> test n=${wf.split.testN}`);
  for (const s of wf.strategies) {
    console.log(`  ${s.strategyVersion.padEnd(24)} trainN=${String(s.trainN).padEnd(4)} testN=${String(s.testN).padEnd(4)} trainE(R)=${fmt(s.trainExpectancyR, 3)} testE(R)=${fmt(s.testExpectancyR, 3)} -> ${s.verdict}`);
  }
  console.log(`  survivors: ${wf.survivors.length ? wf.survivors.join(', ') : 'none'}`);

  // --- Exit policy counterfactual (from captured entry->post-exit paths) ---
  console.log('\n--- Exit policy counterfactual (exact paths) ---');  const exitPathFile = path.join(DATA, 'marinedrive_exit_paths.json');
  if (!fs.existsSync(exitPathFile)) {
    console.log('  no exit-path captures yet (server records them on close; check back after the next session).');
  } else {
    const recs = JSON.parse(fs.readFileSync(exitPathFile, 'utf8')) as ExitPathRecord[];
    const cmp = compareExitPolicies(Array.isArray(recs) ? recs : []);
    console.log(`  records=${cmp.n} bestPolicy=${cmp.bestPolicy ?? 'n/a'} verdict=${cmp.verdict}`);
    for (const p of cmp.policies) console.log(`  ${p.policy.padEnd(18)} n=${p.n} reached=${p.reachedCount} avgR=${fmt(p.avgR, 3)} win=${p.winRatePct}%`);
  }

  const scorecard = evaluatePromotion({
    edge: stats,
    expectancyRCI: rCI,
    expectancyUSDCI: netCI,
    concentration: conc,
    byRegime: byRegime(edge),
    namedStrategySharePct: namedShare,
    outOfSample: false
  });
  console.log('\n--- Promotion scorecard (pre-registered gate) ---');
  for (const c of scorecard.criteria) console.log(`  [${c.pass ? 'PASS' : 'FAIL'}] ${c.id.padEnd(26)} ${c.observed}`);
  console.log(`  READY: ${scorecard.ready ? 'YES' : 'NO'}`);
  if (!scorecard.ready) console.log(`  blockers: ${scorecard.blockers.length}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
