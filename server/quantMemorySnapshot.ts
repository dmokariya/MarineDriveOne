// server/quantMemorySnapshot.ts
// Automated Quant Memory Archiver & Persistent Seed Hydration Engine
// Ensures the MarineDrive algorithmic engine retains all learned empirical trade outcomes,
// Bayesian probability posteriors, and trade journals across GitHub exports, container redeploys, and local clones.

import fs from 'fs';
import path from 'path';
import { getStoredOrders, getStoredJournal, getStoredRejectedTrades, getStoredAuditLogs } from './dataFileLogger.js';
import { getOutcomesFromDb, recordOutcomeToDb, DbEmpiricalOutcome } from './tradeEvidenceStore.js';
import { resolveStrategyVersion } from '../src/utils/strategyAttribution.js';
import { nonForwardProvenanceReason } from '../src/utils/forwardEvidenceGuard.js';
import { LEARNING_EPOCH_ID, isAfterLearningEpoch } from '../src/utils/learningEpoch.js';

const DATA_DIR = (process.env.MARINEDRIVE_DATA_DIR || process.env.GOLDENGATE_DATA_DIR || path.join(process.cwd(), 'data'));
const SEED_MEMORY_PATH = path.join(DATA_DIR, 'seed_empirical_memory.json');
const SEED_JOURNAL_PATH = path.join(DATA_DIR, 'seed_trade_journal.json');
const SEED_ORDERS_PATH = path.join(DATA_DIR, 'seed_orders_archive.json');

export interface QuantMemoryStatus {
  isHydrated: boolean;
  totalEmpiricalOutcomes: number;
  liveFillsCount: number;
  shadowTradesCount: number;
  journalEntriesCount: number;
  rejectedTradesCount: number;
  lastSnapshotTimestamp: string;
  calibratedWinRateAvg: number;
  seedFileSizeKb: number;
}

/**
 * Ensure data directory exists
 */
function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

/**
 * Export all live SQLite evidence, JSON logs, and trade outcomes into committed seed archives
 */
export async function createQuantMemorySnapshot(): Promise<{ success: boolean; message: string; stats: QuantMemoryStatus }> {
  ensureDataDir();

  try {
    // 1. Fetch all empirical trade outcomes from SQLite
    const dbOutcomes = await getOutcomesFromDb({ limit: 2000 });
    const journalData = getStoredJournal();
    const journalRecords = journalData.entries || [];
    const ordersLiveData = getStoredOrders('LIVE');
    const ordersShadowData = getStoredOrders('SHADOW');
    const ordersLive = ordersLiveData.liveOrders || [];
    const ordersShadow = ordersShadowData.shadowOrders || [];
    const rejectedTrades = getStoredRejectedTrades();
    const auditLogs = getStoredAuditLogs();

    // 2. Build Seed Empirical Memory Package (US schema v3.0.0)
    const seedMemoryPackage = {
      version: '3.0.0',
      exportedAt: new Date().toISOString(),
      architecture: 'BAYESIAN_BETA_BINOMIAL_CALIBRATOR',
      marketProfile: 'US_EQUITIES_OPTIONS',
      broker: 'ALPACA',
      feed: 'OPRA',
      calibrationGeneration: LEARNING_EPOCH_ID,
      totalOutcomes: dbOutcomes.length,
      outcomes: dbOutcomes,
      summaryStats: {
        totalWins: dbOutcomes.filter(o => o.result === 'WIN').length,
        totalLosses: dbOutcomes.filter(o => o.result === 'LOSS').length,
        totalGrossPnlUSD: dbOutcomes.reduce((acc, o) => acc + (o.grossPnlUSD || 0), 0),
        totalNetPnlUSD: dbOutcomes.reduce((acc, o) => acc + (o.netPnlUSD || 0), 0)
      }
    };

    // Write to seed_empirical_memory.json
    fs.writeFileSync(SEED_MEMORY_PATH, JSON.stringify(seedMemoryPackage, null, 2), 'utf-8');

    // 3. Build Seed Journal Archive (US schema v3.0.0)
    const seedJournalPackage = {
      version: '3.0.0',
      exportedAt: new Date().toISOString(),
      marketProfile: 'US_EQUITIES_OPTIONS',
      broker: 'ALPACA',
      feed: 'OPRA',
      calibrationGeneration: LEARNING_EPOCH_ID,
      totalEntries: journalRecords.length,
      entries: journalRecords
    };
    fs.writeFileSync(SEED_JOURNAL_PATH, JSON.stringify(seedJournalPackage, null, 2), 'utf-8');

    // 4. Build Orders Archive (US schema v3.0.0)
    const seedOrdersPackage = {
      version: '3.0.0',
      exportedAt: new Date().toISOString(),
      marketProfile: 'US_EQUITIES_OPTIONS',
      broker: 'ALPACA',
      feed: 'OPRA',
      calibrationGeneration: LEARNING_EPOCH_ID,
      liveOrdersCount: ordersLive.length,
      shadowOrdersCount: ordersShadow.length,
      liveOrders: ordersLive,
      shadowOrders: ordersShadow,
      rejectedTradesCount: rejectedTrades.length
    };
    fs.writeFileSync(SEED_ORDERS_PATH, JSON.stringify(seedOrdersPackage, null, 2), 'utf-8');

    const stats = await getQuantMemoryStatus();
    console.log(`[QuantMemorySnapshot] Successfully synced snapshot. Total Outcomes: ${dbOutcomes.length}, Journal: ${journalRecords.length}`);

    return {
      success: true,
      message: `Snapshot created: ${dbOutcomes.length} empirical trade outcomes and ${journalRecords.length} journal logs synced to repository seed files.`,
      stats
    };
  } catch (err: any) {
    console.error('[QuantMemorySnapshot] Error creating snapshot:', err.message);
    const stats = await getQuantMemoryStatus();
    return {
      success: false,
      message: `Failed to create snapshot: ${err.message}`,
      stats
    };
  }
}

export function isCompatibleSeedGeneration(generation: unknown): boolean {
  return generation === LEARNING_EPOCH_ID;
}

/**
 * Hydrate SQLite and persistent journals from seed archives on cold start if fresh
 */
export async function hydrateFromSeedIfEmpty(): Promise<{ hydrated: boolean; count: number; message: string }> {
  ensureDataDir();

  try {
    const existingOutcomes = await getOutcomesFromDb({ limit: 10, includeArchived: true });
    if (existingOutcomes.length > 0) {
      console.log(`[QuantMemorySnapshot] SQLite database already has ${existingOutcomes.length}+ records. Skipping seed hydration.`);
      return {
        hydrated: false,
        count: existingOutcomes.length,
        message: 'Database already populated'
      };
    }

    // MarineDrive quarantine (Issue 11): legacy MarineDrive India seeds carry
    // `ZERODHA_KITE_LIVE` and India-specific categories. They must never hydrate
    // the US learning state; MarineDrive starts from a fresh US evidence population.
    // Any record whose quoteSource is not ALPACA_LIVE is rejected below.
    // Check if seed file exists
    if (!fs.existsSync(SEED_MEMORY_PATH)) {
      console.log('[QuantMemorySnapshot] No seed_empirical_memory.json found. Initializing fresh quant memory.');
      return {
        hydrated: false,
        count: 0,
        message: 'No seed archive found'
      };
    }

    const seedRaw = fs.readFileSync(SEED_MEMORY_PATH, 'utf-8');
    const seedData = JSON.parse(seedRaw);

    const seedGeneration = typeof seedData.calibrationGeneration === 'string' ? seedData.calibrationGeneration : null;
    if (!isCompatibleSeedGeneration(seedGeneration)) {
      console.log(`[QuantMemorySnapshot] Seed generation "${seedGeneration ?? 'MISSING'}" is incompatible with active epoch ${LEARNING_EPOCH_ID}; skipping hydration (archive preserved).`);
      return {
        hydrated: false,
        count: 0,
        message: `Seed archive generation ${seedGeneration ?? 'MISSING'} is not the active learning epoch ${LEARNING_EPOCH_ID}`
      };
    }

    if (Array.isArray(seedData.outcomes) && seedData.outcomes.length > 0) {
      console.log(`[QuantMemorySnapshot] Hydrating SQLite database with historical trade outcomes from seed archive...`);
      let inserted = 0;
      let rejectedIncomplete = 0;

      for (const outcome of seedData.outcomes) {
        // Quarantine: reject any legacy India evidence that would pollute US learning.
        if (!isAfterLearningEpoch(outcome?.timestampMs)) {
          rejectedIncomplete++;
          continue;
        }
        if (outcome.quoteSource === 'ZERODHA_KITE_LIVE' || outcome.quoteSource === 'ZERODHA_KITE' || outcome.quoteSource === 'ESTIMATED_TICK') {
          rejectedIncomplete++;
          continue;
        }
        // HARD BOUNDARY: explicit BACKTEST / REPLAY / HISTORICAL provenance must
        // never hydrate into the trusted empirical store.
        if (nonForwardProvenanceReason(outcome)) {
          rejectedIncomplete++;
          continue;
        }
        // Strict Validation: Reject incomplete seed rows. Never fabricate prices, quantities, timestamps or outcomes.
        if (
          !outcome ||
          typeof outcome.entryPrice !== 'number' || outcome.entryPrice <= 0 ||
          typeof outcome.exitPrice !== 'number' || outcome.exitPrice <= 0 ||
          typeof outcome.quantity !== 'number' || outcome.quantity <= 0 ||
          !outcome.symbol
        ) {
          rejectedIncomplete++;
          continue;
        }

        const isVerifiedLive = (outcome.isExecutionVerified === true || (outcome.isExecutionVerified as any) === 1) && (!!outcome.brokerOrderId || !!outcome.brokerExitId) && outcome.tradingMode === 'LIVE';
        const isVerifiedShadow = outcome.tradingMode === 'SHADOW' &&
          (outcome.isExecutionVerified === true || (outcome.isExecutionVerified as any) === 1) &&
          outcome.executionQuality === 'VERIFIED_SHADOW' &&
          outcome.quoteSource === 'ALPACA_LIVE' &&
          (outcome.depthAvailable === true || (outcome.depthAvailable as any) === 1);
        const isVerified = isVerifiedLive || isVerifiedShadow;
        const hasDepth = outcome.depthAvailable === true || isVerified;

        const recordResult = recordOutcomeToDb({
          id: outcome.id || `seed-${inserted}`,
          tradingMode: outcome.tradingMode || 'SHADOW',
          isExecutionVerified: isVerified,
          quoteSource: outcome.quoteSource || 'UNKNOWN',
          depthAvailable: hasDepth,
          executionQuality: outcome.executionQuality || (isVerified ? 'VERIFIED_DEPTH' : 'UNVERIFIED_LTP'),
          strategyVersion: resolveStrategyVersion(outcome.strategyVersion),
          symbol: outcome.symbol,
          category: outcome.category || 'INDEX_FNO',
          marketRegime: outcome.marketRegime || 'UNKNOWN',
          timeBucket: outcome.timeBucket || 'OPENING_ORB',
          entryPrice: outcome.entryPrice,
          exitPrice: outcome.exitPrice,
          quantity: outcome.quantity,
          grossPnlUSD: typeof outcome.grossPnlUSD === 'number' ? outcome.grossPnlUSD : (outcome.exitPrice - outcome.entryPrice) * outcome.quantity,
          netPnlUSD: typeof outcome.netPnlUSD === 'number' ? outcome.netPnlUSD : (outcome.exitPrice - outcome.entryPrice) * outcome.quantity - (outcome.costsUSD || 0),
          rMultiple: typeof outcome.rMultiple === 'number' ? outcome.rMultiple : 0,
          costsUSD: typeof outcome.costsUSD === 'number' ? outcome.costsUSD : 0,
          result: outcome.result || (outcome.netPnlUSD >= 0 ? 'WIN' : 'LOSS'),
          timestampMs: outcome.timestampMs || Date.now(),
          brokerOrderId: outcome.brokerOrderId,
          brokerExitId: outcome.brokerExitId,
          createdAt: outcome.createdAt || new Date().toISOString()
        });
        if (recordResult.success) inserted++;
        else rejectedIncomplete++;
      }

      console.log(`[QuantMemorySnapshot] Successfully hydrated ${inserted} seed outcomes (${rejectedIncomplete} rejected incomplete rows).`);
      return {
        hydrated: inserted > 0,
        count: inserted,
        message: `Successfully hydrated ${inserted} validated empirical trade outcomes from repository seed file (${rejectedIncomplete} rejected incomplete).`
      };
    }

    return {
      hydrated: false,
      count: 0,
      message: 'Seed archive contained no outcomes'
    };
  } catch (err: any) {
    console.warn('[QuantMemorySnapshot] Seed hydration warning:', err.message);
    return {
      hydrated: false,
      count: 0,
      message: `Hydration failed: ${err.message}`
    };
  }
}

/**
 * Get current Quant Memory status
 */
export async function getQuantMemoryStatus(): Promise<QuantMemoryStatus> {
  ensureDataDir();

  let totalEmpiricalOutcomes = 0;
  try {
    const outcomes = await getOutcomesFromDb({ limit: 5000 });
    totalEmpiricalOutcomes = outcomes.length;
  } catch {
    totalEmpiricalOutcomes = 0;
  }

  const liveOrdersData = getStoredOrders('LIVE');
  const shadowOrdersData = getStoredOrders('SHADOW');
  const journalData = getStoredJournal();
  const liveOrders = liveOrdersData.liveOrders || [];
  const shadowOrders = shadowOrdersData.shadowOrders || [];
  const journalEntries = journalData.entries || [];
  const rejectedTrades = getStoredRejectedTrades();

  let seedFileSizeKb = 0;
  let lastSnapshotTimestamp = 'NEVER';
  if (fs.existsSync(SEED_MEMORY_PATH)) {
    const stat = fs.statSync(SEED_MEMORY_PATH);
    seedFileSizeKb = Math.round(stat.size / 1024);
    lastSnapshotTimestamp = stat.mtime.toISOString();
  }

  // Calculate average calibrated win rate if outcomes exist
  let calibratedWinRateAvg = 0;
  if (journalEntries.length > 0) {
    const wins = journalEntries.filter(j => j.result === 'WIN').length;
    calibratedWinRateAvg = +( (wins / journalEntries.length) * 100 ).toFixed(1);
  }

  return {
    isHydrated: totalEmpiricalOutcomes > 0 || journalEntries.length > 0,
    totalEmpiricalOutcomes,
    liveFillsCount: liveOrders.length,
    shadowTradesCount: shadowOrders.length,
    journalEntriesCount: journalEntries.length,
    rejectedTradesCount: rejectedTrades.length,
    lastSnapshotTimestamp,
    calibratedWinRateAvg,
    seedFileSizeKb
  };
}
