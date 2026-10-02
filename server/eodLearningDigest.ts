// server/eodLearningDigest.ts
// End-of-Day (EOD) Consolidated Learning Digest Generator
// Synthesizes empirical trade outcomes, winning/losing setups, strategy version comparisons,
// regime profitability, market levels confluences, and learned rules across all terminal features
// into an authoritative Markdown report and JSON artifact for review.

import fs from 'fs';
import path from 'path';
import { DbEmpiricalOutcome, getOutcomesFromDb } from './tradeEvidenceStore.js';
import { etDateKey } from '../src/utils/etClock.js';

export type SampleTier = 'INSUFFICIENT' | 'PRELIMINARY' | 'EMERGING' | 'ELIGIBLE';

export interface SampleTierInfo {
  tier: SampleTier;
  tierLabel: string;
  badge: string;
  isRecommendationEligible: boolean;
}

export function getSampleTier(n: number): SampleTierInfo {
  if (n < 20) {
    return {
      tier: 'INSUFFICIENT',
      tierLabel: 'Observation Only (N < 20)',
      badge: '🔍 Observation Only (N < 20)',
      isRecommendationEligible: false
    };
  }
  if (n < 50) {
    return {
      tier: 'PRELIMINARY',
      tierLabel: 'Preliminary Hypothesis (N 20–49)',
      badge: '🌱 Preliminary (N 20–49)',
      isRecommendationEligible: false
    };
  }
  if (n < 100) {
    return {
      tier: 'EMERGING',
      tierLabel: 'Emerging Evidence (N 50–99)',
      badge: '📈 Emerging (N 50–99)',
      isRecommendationEligible: false
    };
  }
  return {
    tier: 'ELIGIBLE',
    tierLabel: 'Eligible for Strategy-Change Consideration (N ≥ 100)',
    badge: '🏆 Eligible for Change (N ≥ 100)',
    isRecommendationEligible: true
  };
}

export interface StrategyPerformanceDigest {
  strategyVersion: string;
  totalTrades: number;
  wins: number;
  losses: number;
  breakevens: number;
  winRatePct: number;
  grossPnlUSD: number;
  netPnlUSD: number;
  frictionCostsUSD: number;
  avgRMultiple: number;
  profitFactor: number;
  evidenceTier?: string;
}

export interface RegimePerformanceDigest {
  regime: string;
  totalTrades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netPnlUSD: number;
  evidenceTier?: string;
}

export interface CategoryPerformanceDigest {
  category: string;
  totalTrades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netPnlUSD: number;
}

export interface EodLearningDigestReport {
  generatedAt: string;
  sessionDate: string;
  totalTrades: number;
  wins: number;
  losses: number;
  breakevens: number;
  overallWinRatePct: number;
  grossPnlUSD: number;
  netPnlUSD: number;
  frictionCostsUSD: number;
  bestWinningTrade: {
    symbol: string;
    strategy: string;
    netPnlUSD: number;
    regime: string;
    exitReason?: string;
  } | null;
  worstLosingTrade: {
    symbol: string;
    strategy: string;
    netPnlUSD: number;
    regime: string;
    exitReason?: string;
  } | null;
  strategies: StrategyPerformanceDigest[];
  regimes: RegimePerformanceDigest[];
  categories: CategoryPerformanceDigest[];
  keyLearnings: string[];
  recommendedRules: string[];
}

export function synthesizeEodLearningDigest(customDate?: string): EodLearningDigestReport {
  // US session boundary: EOD must key on the ET trading day, never an India/IST
  // date. An IST boundary straddles the US session and double-counts the prior
  // evening's outcomes into the wrong digest.
  const sessionDate = customDate || etDateKey();
  const allOutcomes = getOutcomesFromDb({ limit: 1000 });

  // Filter outcomes for the specific ET date or all available recent evidence if no date match
  let targetOutcomes = allOutcomes.filter((o) => {
    if (!o.timestampMs) return false;
    return etDateKey(o.timestampMs) === sessionDate;
  });

  // If no trades specifically for customDate, synthesize all available empirical outcomes for a complete digest
  const isCompleteHistory = targetOutcomes.length === 0 && allOutcomes.length > 0;
  if (isCompleteHistory) {
    targetOutcomes = allOutcomes;
  }

  let totalGross = 0;
  let totalNet = 0;
  let totalCosts = 0;
  let wins = 0;
  let losses = 0;
  let breakevens = 0;

  const strategyMap = new Map<string, { total: number; wins: number; losses: number; be: number; gross: number; net: number; costs: number; rMultSum: number; winGross: number; lossGross: number }>();
  const regimeMap = new Map<string, { total: number; wins: number; losses: number; net: number }>();
  const categoryMap = new Map<string, { total: number; wins: number; losses: number; net: number }>();

  let bestWin: EodLearningDigestReport['bestWinningTrade'] = null;
  let worstLoss: EodLearningDigestReport['worstLosingTrade'] = null;

  for (const o of targetOutcomes) {
    const net = Number(o.netPnlUSD) || 0;
    const gross = Number(o.grossPnlUSD) || 0;
    const costs = Number(o.costsUSD) || 0;
    const rMult = Number(o.rMultiple) || 0;

    totalGross += gross;
    totalNet += net;
    totalCosts += costs;

    if (o.result === 'WIN') wins++;
    else if (o.result === 'LOSS') losses++;
    else breakevens++;

    // Track best & worst
    if (net > 0 && (!bestWin || net > bestWin.netPnlUSD)) {
      bestWin = {
        symbol: o.symbol,
        strategy: o.strategyVersion || 'UNKNOWN',
        netPnlUSD: +net.toFixed(2),
        regime: o.marketRegime || 'UNKNOWN'
      };
    }
    if (net < 0 && (!worstLoss || net < worstLoss.netPnlUSD)) {
      worstLoss = {
        symbol: o.symbol,
        strategy: o.strategyVersion || 'UNKNOWN',
        netPnlUSD: +net.toFixed(2),
        regime: o.marketRegime || 'UNKNOWN'
      };
    }

    // Strategy aggregates
    const strat = o.strategyVersion || 'UNKNOWN_STRATEGY';
    const sStat = strategyMap.get(strat) || { total: 0, wins: 0, losses: 0, be: 0, gross: 0, net: 0, costs: 0, rMultSum: 0, winGross: 0, lossGross: 0 };
    sStat.total++;
    if (o.result === 'WIN') {
      sStat.wins++;
      sStat.winGross += Math.max(0, gross);
    } else if (o.result === 'LOSS') {
      sStat.losses++;
      sStat.lossGross += Math.abs(Math.min(0, gross));
    } else {
      sStat.be++;
    }
    sStat.gross += gross;
    sStat.net += net;
    sStat.costs += costs;
    sStat.rMultSum += rMult;
    strategyMap.set(strat, sStat);

    // Regime aggregates
    const reg = o.marketRegime || 'UNKNOWN_REGIME';
    const rStat = regimeMap.get(reg) || { total: 0, wins: 0, losses: 0, net: 0 };
    rStat.total++;
    if (o.result === 'WIN') rStat.wins++;
    else if (o.result === 'LOSS') rStat.losses++;
    rStat.net += net;
    regimeMap.set(reg, rStat);

    // Category aggregates
    const cat = o.category || 'INDEX_FNO';
    const cStat = categoryMap.get(cat) || { total: 0, wins: 0, losses: 0, net: 0 };
    cStat.total++;
    if (o.result === 'WIN') cStat.wins++;
    else if (o.result === 'LOSS') cStat.losses++;
    cStat.net += net;
    categoryMap.set(cat, cStat);
  }

  const totalTrades = targetOutcomes.length;
  const overallWinRatePct = totalTrades > 0 ? +((wins / totalTrades) * 100).toFixed(1) : 0;

  // Format strategies
  const strategies: StrategyPerformanceDigest[] = Array.from(strategyMap.entries()).map(([k, v]) => {
    const pf = v.lossGross > 0 ? +(v.winGross / v.lossGross).toFixed(2) : (v.winGross > 0 ? 99.0 : 0.0);
    const tierInfo = getSampleTier(v.total);
    return {
      strategyVersion: k,
      totalTrades: v.total,
      wins: v.wins,
      losses: v.losses,
      breakevens: v.be,
      winRatePct: v.total > 0 ? +((v.wins / v.total) * 100).toFixed(1) : 0,
      grossPnlUSD: +v.gross.toFixed(2),
      netPnlUSD: +v.net.toFixed(2),
      frictionCostsUSD: +v.costs.toFixed(2),
      avgRMultiple: v.total > 0 ? +(v.rMultSum / v.total).toFixed(2) : 0,
      profitFactor: pf,
      evidenceTier: tierInfo.badge
    };
  }).sort((a, b) => b.netPnlUSD - a.netPnlUSD);

  // Format regimes
  const regimes: RegimePerformanceDigest[] = Array.from(regimeMap.entries()).map(([k, v]) => {
    const tierInfo = getSampleTier(v.total);
    return {
      regime: k,
      totalTrades: v.total,
      wins: v.wins,
      losses: v.losses,
      winRatePct: v.total > 0 ? +((v.wins / v.total) * 100).toFixed(1) : 0,
      netPnlUSD: +v.net.toFixed(2),
      evidenceTier: tierInfo.badge
    };
  }).sort((a, b) => b.netPnlUSD - a.netPnlUSD);

  // Format categories
  const categories: CategoryPerformanceDigest[] = Array.from(categoryMap.entries()).map(([k, v]) => ({
    category: k,
    totalTrades: v.total,
    wins: v.wins,
    losses: v.losses,
    winRatePct: v.total > 0 ? +((v.wins / v.total) * 100).toFixed(1) : 0,
    netPnlUSD: +v.net.toFixed(2)
  })).sort((a, b) => b.netPnlUSD - a.netPnlUSD);

  // Derive synthesized empirical lessons
  const keyLearnings: string[] = [];
  const recommendedRules: string[] = [];

  if (totalTrades === 0) {
    keyLearnings.push('No trades recorded for this session yet. System ready in baseline calibration.');
    recommendedRules.push('Maintain strict shadow discovery across all 11 instrument universe classes.');
  } else {
    // Strategy specific observations with strict sample tier boundaries:
    // N < 20: observation only — NO strategy recommendations
    // N 20–49: preliminary hypothesis
    // N 50–99: emerging evidence
    // N >= 100: eligible for actual strategy-change consideration
    for (const s of strategies) {
      const pnlSign = s.netPnlUSD >= 0 ? '+' : '';
      if (s.totalTrades < 20) {
        keyLearnings.push(`${s.strategyVersion}: ${s.wins}/${s.totalTrades} wins (${s.winRatePct}%, ${pnlSign}$${s.netPnlUSD}). Insufficient sample (N=${s.totalTrades} < 20). Observation only — no action.`);
      } else if (s.totalTrades < 50) {
        keyLearnings.push(`Preliminary Hypothesis (${s.strategyVersion}, N=${s.totalTrades}): ${s.wins}/${s.totalTrades} wins (${s.winRatePct}%, ${pnlSign}$${s.netPnlUSD}). Hypothesis forming — out-of-sample confirmation required before tuning.`);
      } else if (s.totalTrades < 100) {
        keyLearnings.push(`Emerging Evidence (${s.strategyVersion}, N=${s.totalTrades}): ${s.wins}/${s.totalTrades} wins (${s.winRatePct}%, ${pnlSign}$${s.netPnlUSD}). Statistical confidence building; nearing validation threshold (N=100).`);
      } else {
        // N >= 100: eligible for actual strategy-change consideration
        if (s.winRatePct >= 50 && s.netPnlUSD > 0) {
          keyLearnings.push(`Validated Strategy Edge (${s.strategyVersion}, N=${s.totalTrades} ≥ 100): ${s.wins}/${s.totalTrades} wins (${s.winRatePct}%, +$${s.netPnlUSD}). Statistically robust evidence.`);
        } else if (s.winRatePct < 40 || s.netPnlUSD < 0) {
          keyLearnings.push(`Validated Strategy Underperformance (${s.strategyVersion}, N=${s.totalTrades} ≥ 100): ${s.wins}/${s.totalTrades} wins (${s.winRatePct}%, $${s.netPnlUSD}). Statistically verified underperformance.`);
          recommendedRules.push(`Consider tightening entry filters or sizing for underperforming strategy ${s.strategyVersion} (N=${s.totalTrades} ≥ 100). Any automatic rule change still requires out-of-sample confirmation.`);
        }
      }
    }

    // Regime specific observations with tiered sample size checks
    for (const r of regimes) {
      const pnlSign = r.netPnlUSD >= 0 ? '+' : '';
      if (r.totalTrades < 20) {
        keyLearnings.push(`Regime Observation (${r.regime}): ${r.wins}/${r.totalTrades} wins (${r.winRatePct}%, ${pnlSign}$${r.netPnlUSD}). Insufficient sample (N=${r.totalTrades} < 20) for regime-specific constraints.`);
      } else if (r.totalTrades < 50) {
        keyLearnings.push(`Preliminary Regime Trend (${r.regime}, N=${r.totalTrades}): ${r.winRatePct}% Win Rate, ${pnlSign}$${r.netPnlUSD}. Preliminary observation only.`);
      } else if (r.totalTrades < 100) {
        keyLearnings.push(`Emerging Regime Evidence (${r.regime}, N=${r.totalTrades}): ${r.winRatePct}% Win Rate, ${pnlSign}$${r.netPnlUSD}.`);
      } else {
        if (r.netPnlUSD > 0) {
          keyLearnings.push(`Validated Dominant Regime (${r.regime}, N=${r.totalTrades} ≥ 100): ${r.winRatePct}% Win Rate, +$${r.netPnlUSD}. Statistically robust regime advantage.`);
        } else {
          keyLearnings.push(`Validated Regime Vulnerability (${r.regime}, N=${r.totalTrades} ≥ 100): ${r.winRatePct}% Win Rate, $${r.netPnlUSD}.`);
          recommendedRules.push(`Consider enforcing wider pullback confirmations in ${r.regime} (N=${r.totalTrades} ≥ 100). Any rule change requires out-of-sample confirmation.`);
        }
      }
    }

    // Friction & Slippage analysis
    const frictionRatio = Math.abs(totalGross) > 0 ? (totalCosts / Math.abs(totalGross)) * 100 : 0;
    if (totalTrades < 5) {
      keyLearnings.push(`Execution Friction: Statutory costs $${totalCosts.toFixed(2)} recorded across N=${totalTrades} trades. Slippage statistics remain UNVERIFIED until sample size reaches N ≥ 5.`);
    } else if (frictionRatio > 20) {
      keyLearnings.push(`Friction Drag: Statutory costs and slippage consumed ${frictionRatio.toFixed(1)}% of gross P&L ($${totalCosts.toFixed(2)} total friction).`);
      recommendedRules.push('Filter out low R:R (< 1.5) option scalp setups to prevent statutory transaction costs (STT/turnover/brokerage) from eroding net edge.');
    } else {
      keyLearnings.push(`Execution Efficiency: Transaction costs well-contained at $${totalCosts.toFixed(2)} (${frictionRatio.toFixed(1)}% of gross volume).`);
    }

    const eligibleStrategies = strategies.filter(s => s.totalTrades >= 100);
    if (eligibleStrategies.length === 0) {
      recommendedRules.push('All strategies currently in exploratory observation phase (N < 100). No automatic rule adjustments or filter tightening permitted without N ≥ 100.');
    }
    recommendedRules.push('Preserve unbiased broad shadow exploration across all active instrument universe classes and market regimes.');
    recommendedRules.push('Any proposed automatic rule change or filter adjustment strictly requires prospective out-of-sample confirmation.');
  }

  return {
    generatedAt: new Date().toISOString(),
    sessionDate,
    totalTrades,
    wins,
    losses,
    breakevens,
    overallWinRatePct,
    grossPnlUSD: +totalGross.toFixed(2),
    netPnlUSD: +totalNet.toFixed(2),
    frictionCostsUSD: +totalCosts.toFixed(2),
    bestWinningTrade: bestWin,
    worstLosingTrade: worstLoss,
    strategies,
    regimes,
    categories,
    keyLearnings,
    recommendedRules
  };
}

export function generateMarkdownEodLearningDigest(report: EodLearningDigestReport): string {
  return `# MarineDrive End-of-Day (EOD) Learning Intelligence Digest

> **Consolidated Cross-Feature Knowledge & Empirical Evidence Archive**
> **Session Date:** \`${report.sessionDate}\` | **Generated:** \`${report.generatedAt}\`
> **Total Trades:** \`${report.totalTrades}\` | **Win Rate:** \`${report.overallWinRatePct}%\` | **Net Realized P&L:** \`$${report.netPnlUSD.toLocaleString('en-US')}\`

---

## 1. Executive Summary & Cross-Feature Edge

- **Trade Count:** ${report.totalTrades} (${report.wins} Wins, ${report.losses} Losses, ${report.breakevens} Breakeven)
- **Net P&L:** **$${report.netPnlUSD.toLocaleString('en-US')}** (Gross: $${report.grossPnlUSD.toLocaleString('en-US')} | Friction/Costs: $${report.frictionCostsUSD.toLocaleString('en-US')})
- **Overall Win Rate:** **${report.overallWinRatePct}%**
${report.bestWinningTrade ? `- **Best Execution:** \`${report.bestWinningTrade.symbol}\` (+$${report.bestWinningTrade.netPnlUSD.toLocaleString('en-US')}) via \`${report.bestWinningTrade.strategy}\` in \`${report.bestWinningTrade.regime}\`` : ''}
${report.worstLosingTrade ? `- **Max Loss Trade:** \`${report.worstLosingTrade.symbol}\` ($${report.worstLosingTrade.netPnlUSD.toLocaleString('en-US')}) via \`${report.worstLosingTrade.strategy}\` in \`${report.worstLosingTrade.regime}\`` : ''}

---

## 2. What Won vs. What Didn't (Strategy Breakdown)

| Strategy Version | Sample Evidence Tier | Total Trades | Wins | Losses | Win Rate | Gross P&L ($) | Friction ($) | Net P&L ($) | Profit Factor | Avg R-Mult |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
${report.strategies.length > 0 ? report.strategies.map(s => 
`| **\`${s.strategyVersion}\`** | ${s.evidenceTier || '🔍 Observation Only (N < 20)'} | ${s.totalTrades} | ${s.wins} | ${s.losses} | ${s.winRatePct}% | $${s.grossPnlUSD.toLocaleString('en-US')} | $${s.frictionCostsUSD.toLocaleString('en-US')} | **$${s.netPnlUSD.toLocaleString('en-US')}** | ${s.profitFactor} | ${s.avgRMultiple}R |`
).join('\n') : '| *No strategy trades recorded* | - | - | - | - | - | - | - | - | - | - |'}

---

## 3. Market Regime Edge Matrix

| Market Regime | Evidence Tier | Trades | Wins | Losses | Win Rate | Net P&L ($) | Empirical Classification |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :--- |
${report.regimes.length > 0 ? report.regimes.map(r => 
`| **\`${r.regime}\`** | ${r.evidenceTier || '🔍 Observation Only (N < 20)'} | ${r.totalTrades} | ${r.wins} | ${r.losses} | ${r.winRatePct}% | **$${r.netPnlUSD.toLocaleString('en-US')}** | ${r.netPnlUSD > 0 ? '🟢 Positive Return' : (r.netPnlUSD === 0 ? '⚪ Neutral' : '🔴 Negative Drag')} |`
).join('\n') : '| *No regime outcomes recorded* | - | - | - | - | - | - | - |'}

---

## 4. Asset Universe Performance

| Instrument Category | Total Trades | Wins | Losses | Win Rate | Net Realized P&L ($) |
| :--- | :---: | :---: | :---: | :---: | :---: |
${report.categories.length > 0 ? report.categories.map(c => 
`| **\`${c.category}\`** | ${c.totalTrades} | ${c.wins} | ${c.losses} | ${c.winRatePct}% | **$${c.netPnlUSD.toLocaleString('en-US')}** |`
).join('\n') : '| *No category outcomes recorded* | - | - | - | - | - |'}

---

## 5. Consolidated Key Learnings

${report.keyLearnings.map((item, idx) => `${idx + 1}. **${item}**`).join('\n\n')}

---

## 6. Actionable Rules Brought Forward to Next Session

${report.recommendedRules.map((rule, idx) => `- [x] **Rule ${idx + 1}:** ${rule}`).join('\n')}

---
*Auto-generated by MarineDrive Quant Learning Core. Preserved in repository for single-file performance review.*
`;
}

/**
 * Generates and saves the EOD Learning Digest to docs/EOD_LEARNING_DIGEST.md and data/eod_learning_digest.json.
 * @param customDate optional session date (IST) to scope the digest.
 * @param outputDir optional base directory override for tests so they never write
 *        to tracked repository files (docs/ and data/). When omitted, defaults to
 *        process.cwd() so production behavior is unchanged.
 */
export function saveEodLearningDigest(customDate?: string, outputDir?: string): { success: boolean; mdPath: string; jsonPath: string; report: EodLearningDigestReport } {
  const report = synthesizeEodLearningDigest(customDate);
  const markdown = generateMarkdownEodLearningDigest(report);

  const baseDir = outputDir ?? process.cwd();
  const docsDir = path.join(baseDir, 'docs');
  const dataDir = path.join(baseDir, 'data');

  if (!fs.existsSync(docsDir)) fs.mkdirSync(docsDir, { recursive: true });
  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

  const mdPath = path.join(docsDir, 'EOD_LEARNING_DIGEST.md');
  const jsonPath = path.join(dataDir, 'eod_learning_digest.json');

  fs.writeFileSync(mdPath, markdown, 'utf-8');
  fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2), 'utf-8');

  console.log(`[EOD Learning Digest] Successfully updated ${mdPath} and ${jsonPath} for session ${report.sessionDate}.`);

  return {
    success: true,
    mdPath,
    jsonPath,
    report
  };
}
