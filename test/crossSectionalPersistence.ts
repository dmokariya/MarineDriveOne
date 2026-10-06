import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.MARINEDRIVE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'marinedrive-xsec-'));
process.env.GOLDENGATE_DATA_DIR = process.env.MARINEDRIVE_DATA_DIR;
process.env.MARINEDRIVE_LEARNING_EPOCH_MS = '0';

const { initTradeEvidenceStore, recordOutcomeToDb, getOutcomesFromDb } = await import('../server/tradeEvidenceStore.js');
const { buildBrainCrossSectionalResearch } = await import('../server/crossSectionalResearchStore.js');
type PersistedContext = import('../src/utils/crossSectionalResearch.js').CrossSectionalPersistedContext;

await initTradeEvidenceStore();

const base = {
  strategyVersion: 'ORB_BREAKOUT_V1',
  symbol: 'SPY261030C00770000',
  category: 'STOCK_FNO',
  marketRegime: 'BULLISH_TREND',
  timeBucket: 'MIDDAY_CONSOLIDATION',
  entryPrice: 5,
  exitPrice: 6,
  quantity: 100,
  grossPnlUSD: 100,
  netPnlUSD: 95,
  rMultiple: 1,
  costsUSD: 5,
  result: 'WIN',
  timestampMs: 1_700_000_000_000
} as const;

function context(overrides: Partial<PersistedContext>): PersistedContext {
  return {
    version: 'CROSS_SECTIONAL_RESEARCH_V1',
    candidateId: 'c',
    symbol: 'SPY',
    capturedAtMs: 1_700_000_000_000,
    windowStartMs: 1_700_000_000_000,
    peerCount: 20,
    composite: 0.5,
    rank: 10,
    percentile: 0.5,
    decile: 5,
    cohort: 'MIDDLE',
    components: {} as PersistedContext['components'],
    availableComponents: [],
    missingDimensions: ['relativeStrength', 'beta'],
    side: 'LONG',
    ...overrides
  };
}

// 1. New trusted outcomes persist the immutable decision-time context.
assert.equal(
  recordOutcomeToDb({
    ...base,
    id: 'xsec-1',
    symbol: 'AAA',
    crossSectionalContext: context({ candidateId: 'xsec-1', symbol: 'AAA', rank: 1, percentile: 1, decile: 10, cohort: 'TOP_DECILE' })
  }).success,
  true
);
// 2. A legacy outcome with no context stays honestly UNRANKED.
assert.equal(recordOutcomeToDb({ ...base, id: 'xsec-legacy', symbol: 'ZZZ' }).success, true);

const rows = getOutcomesFromDb({ limit: 50 });
const stored = rows.find((r) => r.id === 'xsec-1');
const legacy = rows.find((r) => r.id === 'xsec-legacy');
assert.equal(stored?.crossSectionalContext?.rank, 1, 'decision-time rank round-trips through the durable store');
assert.equal(stored?.crossSectionalContext?.cohort, 'TOP_DECILE');
assert.equal(stored?.quoteSource, legacy?.quoteSource, 'the cross-sectional context changes no execution/provenance field');
assert.equal(stored?.isExecutionVerified, legacy?.isExecutionVerified, 'the context cannot make a trade trusted');
assert.equal(stored?.marketRegime, 'BULLISH_TREND');
assert.equal(legacy?.crossSectionalContext, undefined, 'legacy outcome has no context and is never backfilled');

// 3. The read-only adapter uses the frozen context and counts legacy rows as unranked.
const adapter = buildBrainCrossSectionalResearch(rows, 1_800_000_000_000);
assert.equal(adapter.summary.trustedObserved, 1, 'only context-bearing outcomes are trusted-rankable');
assert.equal(adapter.summary.trustedLegacyUnranked, 1, 'legacy outcome is reported as unranked, not dropped silently');
assert.equal(adapter.trusted?.ranked, 1);
assert.equal(adapter.observation.priorityEligible, false, 'a single ranked outcome cannot unlock priority');
assert.notEqual(adapter.oos?.verdict, 'SUPPORTED_OOS');

// 4. A genuine OOS-confirmed population activates priority through the same adapter.
function syntheticRecords(): unknown[] {
  const records: unknown[] = [];
  for (let i = 0; i < 200; i++) {
    const isTop = i % 2 === 0;
    records.push({
      id: `oos-${i}`,
      symbol: `S${String(i).padStart(3, '0')}`,
      strategyVersion: 'ORB_BREAKOUT_V1',
      category: 'EQUITY_INTRADAY',
      instrumentType: 'EQUITY',
      positionSide: 'LONG',
      marketRegime: 'BULLISH_TREND',
      timeBucket: 'MIDDAY_CONSOLIDATION',
      result: isTop ? 'WIN' : 'LOSS',
      netPnlUSD: isTop ? 20 : -20,
      rMultiple: isTop ? 2 : -2,
      quoteSource: 'ALPACA_LIVE',
      crossSectionalContext: context({
        candidateId: `oos-${i}`,
        symbol: `S${String(i).padStart(3, '0')}`,
        capturedAtMs: 1_700_000_000_000 + i * 1000,
        windowStartMs: 1_700_000_000_000,
        rank: isTop ? 1 : 20,
        percentile: isTop ? 1 : 0,
        decile: isTop ? 10 : 1,
        cohort: isTop ? 'TOP_DECILE' : 'BOTTOM_DECILE'
      })
    });
  }
  return records;
}

const oosAdapter = buildBrainCrossSectionalResearch(syntheticRecords(), 1_800_000_000_000);
assert.equal(oosAdapter.trusted?.ranked, 200);
assert.equal(oosAdapter.oos?.verdict, 'SUPPORTED_OOS', 'time-split OOS confirmation is required and sufficient');
assert.equal(oosAdapter.observation.priorityEligible, true);
assert.equal(oosAdapter.observation.mayAlterTrading, false, 'even OOS evidence stays advisory-flagged');
assert.equal(oosAdapter.counterfactual, null, 'no rejected-candidate counterfactuals present here');

// 5. Static contract: the research module imports no execution/risk/order path,
// and ranking influence is gated on the OOS verdict only.
const researchSrc = fs.readFileSync(path.join(process.cwd(), 'src/utils/crossSectionalResearch.ts'), 'utf8');
for (const forbidden of ['serverLiveExecution', 'alpacaAdapter', 'riskGate', 'portfolioRiskGovernor', 'positionRiskGuardian', 'killSwitch', 'alpacaOrderApi']) {
  assert.equal(
    new RegExp(`from ['"][^'"]*${forbidden}`, 'i').test(researchSrc),
    false,
    `cross-sectional research must not import ${forbidden}`
  );
}
const rotationSrc = fs.readFileSync(path.join(process.cwd(), 'src/utils/autoTraderShadowRotation.ts'), 'utf8');
assert.ok(rotationSrc.includes("crossSectionalVerdict === 'SUPPORTED_OOS'"), 'ranking influence is OOS-gated in source');
assert.ok(rotationSrc.indexOf("crossSectionalVerdict === 'SUPPORTED_OOS'") > rotationSrc.indexOf('if (shadowMode && research)'), 'ranking influence is SHADOW-only');

console.log('✓ Cross-sectional decision-time persistence + OOS qualification verified.');
