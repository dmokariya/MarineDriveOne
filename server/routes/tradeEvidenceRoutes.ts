import type { Express, RequestHandler } from 'express';
import { requestUserId } from '../verifiedIdentity.js';
import { auditEvent } from '../auditLog.js';
import { resolveDayOneResetTargets } from '../riskResetTargets.js';
import { resetRiskStateToDayOne } from '../riskStore.js';
import {
  archiveOutcomesDb,
  generateEodArchiveSnapshot,
  getOutcomesFromDb,
  hydrateOutcomesFromDurableList,
  recordOutcomeToDb,
  SERVER_OWNED_USER_ID
} from '../tradeEvidenceStore.js';
import { saveEodLearningDigest } from '../eodLearningDigest.js';
import { saveEodEvidenceReport, buildEodEvidenceInput } from '../eodEvidenceReport.js';
import { getMarineDriveDataDir } from '../dataDir.js';
import { recordMarineDriveMetric, withTelemetrySpan } from '../telemetry.js';
import { hasRecentTrustedQuoteObservation } from '../quoteObservationRegistry.js';
import { etDateKey } from '../../src/utils/etClock.js';
import { mergeCanonicalEvidenceRows } from '../../src/utils/canonicalEvidence.js';

function getReqUserId(req: any): string {
  // Job 1: scope derives ONLY from the verified Firebase identity; a
  // client-supplied x-user-id/query/body userId can never select a scope.
  return requestUserId(req as any);
}

function getEvidenceOutcomes(req: any, res: any): void {
  try {
    const userId = getReqUserId(req);
    const limit = parseInt(req.query.limit as string, 10) || 200;
    const scope = String(req.query.scope || '').toLowerCase();
    const filters = {
      strategyVersion: req.query.strategyVersion as string | undefined,
      category: req.query.category as string | undefined,
      marketRegime: req.query.marketRegime as string | undefined,
      limit
    };
    // `scope=canonical` = the operator's own rows PLUS the server-owned executor's
    // rows (`default_user`). The server executor has no browser identity, so a
    // uid-scoped read alone hides almost all real evidence from every display.
    // Read-only: deduped by id, newest first, bounded by `limit`.
    let outcomes;
    if (scope === 'canonical') {
      const mine = getOutcomesFromDb({ ...filters, userId });
      const serverOwned = getOutcomesFromDb({ ...filters, userId: SERVER_OWNED_USER_ID });
      outcomes = mergeCanonicalEvidenceRows(mine, serverOwned, limit);
    } else {
      outcomes = getOutcomesFromDb({
        ...filters,
        userId: req.query.allUsers === 'true' ? undefined : userId
      });
    }
    const strategyStats: Record<string, any> = {};

    for (const outcome of outcomes) {
      const strategy = outcome.strategyVersion || 'UNKNOWN';
      const stats = strategyStats[strategy] ||= {
        totalTrades: 0, wins: 0, losses: 0, breakevens: 0,
        winRatePct: 0, grossPnlUSD: 0, netPnlUSD: 0,
        totalCostsUSD: 0, avgRMultiple: 0
      };
      stats.totalTrades++;
      if (outcome.result === 'WIN') stats.wins++;
      else if (outcome.result === 'LOSS') stats.losses++;
      else stats.breakevens++;
      stats.grossPnlUSD += outcome.grossPnlUSD || 0;
      stats.netPnlUSD += outcome.netPnlUSD || 0;
      stats.totalCostsUSD += outcome.costsUSD || 0;
      stats.avgRMultiple += outcome.rMultiple || 0;
    }

    for (const stats of Object.values(strategyStats)) {
      stats.winRatePct = stats.totalTrades > 0 ? +((stats.wins / stats.totalTrades) * 100).toFixed(1) : 0;
      stats.grossPnlUSD = +stats.grossPnlUSD.toFixed(2);
      stats.netPnlUSD = +stats.netPnlUSD.toFixed(2);
      stats.totalCostsUSD = +stats.totalCostsUSD.toFixed(2);
      stats.avgRMultiple = stats.totalTrades > 0 ? +(stats.avgRMultiple / stats.totalTrades).toFixed(2) : 0;
    }
    res.json({ success: true, count: outcomes.length, strategyStats, outcomes });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
}

async function recordEvidenceOutcome(req: any, res: any): Promise<void> {
  await withTelemetrySpan('marinedrive.evidence.persistence', {
    mode: req.body?.tradingMode || req.body?.mode,
    strategyVersion: req.body?.strategyVersion,
    underlying: req.body?.underlying,
    instrument: req.body?.symbol,
    tradeId: req.body?.id,
    stage: 'evidence_persistence'
  }, () => {
  try {
    const userId = getReqUserId(req);
    const outcome = req.body;
    if (!outcome || typeof outcome.symbol !== 'string' || outcome.symbol.trim() === '' ||
      !['WIN', 'LOSS', 'BREAKEVEN'].includes(outcome.result) ||
      typeof outcome.entryPrice !== 'number' || outcome.entryPrice <= 0 ||
      typeof outcome.exitPrice !== 'number' || outcome.exitPrice <= 0 ||
      typeof outcome.quantity !== 'number' || outcome.quantity <= 0 ||
      typeof outcome.netPnlUSD !== 'number') {
      res.status(400).json({
        success: false,
        message: 'Valid trade outcome data required (symbol, result, entryPrice, exitPrice, quantity, netPnlUSD).'
      });
      return;
    }
    // F-15: the server must not accept a client's self-certified "verified"
    // claim for a symbol it never observed a trusted quote for. Downgrade the
    // claim (never delete the record) so fabricated verification cannot enter
    // trusted calibration. Applies to BOTH SHADOW and LIVE claims: a LIVE row is
    // trusted by `recordOutcomeToDb` on broker ids alone, so an unobserved symbol
    // with fabricated ids would otherwise enter trusted LIVE learning.
    const outcomeWithUser: any = { ...outcome, userId: outcome.userId || userId };
    const claimsShadowVerified = outcomeWithUser.quoteSource === 'ALPACA_LIVE' && outcomeWithUser.executionQuality === 'VERIFIED_SHADOW';
    const claimsLiveVerified = String(outcomeWithUser.tradingMode || outcomeWithUser.mode || '').toUpperCase() === 'LIVE' &&
      outcomeWithUser.executionQuality === 'VERIFIED_DEPTH' &&
      Boolean(outcomeWithUser.brokerOrderId) && Boolean(outcomeWithUser.brokerExitId);
    if (claimsShadowVerified || claimsLiveVerified) {
      const corroborated = hasRecentTrustedQuoteObservation(String(outcomeWithUser.symbol || ''));
      outcomeWithUser.serverCorroborated = corroborated;
      if (!corroborated) {
        outcomeWithUser.executionQuality = claimsShadowVerified ? 'UNVERIFIED_SHADOW' : 'UNVERIFIED_LTP';
        // LIVE trust derives from `isExecutionVerified && broker ids`, so the
        // claim flag itself must be cleared for the LIVE downgrade to bite.
        outcomeWithUser.isExecutionVerified = false;
        console.warn(`[Evidence] Uncorroborated ${claimsLiveVerified ? 'LIVE' : 'SHADOW'} verified claim for ${outcomeWithUser.symbol} — downgraded (server never observed a trusted quote).`);
      }
    }
    const saved = recordOutcomeToDb(outcomeWithUser);
    if (!saved.success) {
      res.status(400).json({ success: false, message: saved.error || 'Failed to persist outcome.' });
      return;
    }
    recordMarineDriveMetric('closed_trades', 1, {
      mode: outcomeWithUser.tradingMode || outcomeWithUser.mode,
      strategyVersion: outcomeWithUser.strategyVersion,
      underlying: outcomeWithUser.underlying,
      instrumentClass: outcomeWithUser.category,
      result: outcomeWithUser.result
    });
    res.json({ success: true, id: saved.id });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
  });
}

export function registerTradeEvidenceRoutes(app: Express, requireTerminalAuth: RequestHandler): void {
  app.get('/api/evidence/outcomes', requireTerminalAuth, getEvidenceOutcomes);
  app.get('/api/trade-evidence/outcomes', requireTerminalAuth, getEvidenceOutcomes);
  app.post('/api/evidence/record', requireTerminalAuth, recordEvidenceOutcome);
  app.post('/api/trade-evidence/record', requireTerminalAuth, recordEvidenceOutcome);

  app.post('/api/trade-evidence/hydrate-from-firestore', requireTerminalAuth, (req, res) => {
    try {
      const outcomes = req.body?.outcomes;
      if (!Array.isArray(outcomes)) return res.status(400).json({ success: false, message: 'Array of outcomes required.' });
      const result = hydrateOutcomesFromDurableList(outcomes);
      res.json({ success: result.success, inserted: result.inserted, total: result.total });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.post('/api/trade-evidence/reset', requireTerminalAuth, (_req, res) => {
    try {
      const result = archiveOutcomesDb();
      res.json({ success: result.success, archived: result.archived, message: result.success ? `Archived ${result.archived} active outcome(s); history preserved (non-destructive reset).` : 'Failed to archive outcomes.' });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.post('/api/trade-evidence/eod-snapshot', requireTerminalAuth, async (req, res) => {
    await withTelemetrySpan('marinedrive.eod.processing', { stage: 'eod_processing' }, async () => {
    try {
      const result = generateEodArchiveSnapshot(req.body?.customDate);
      if (!result.success) return res.status(500).json({ success: false, message: result.error || 'Failed to generate EOD snapshot.' });
      
      // Also synthesize and save consolidated EOD Learning Digest into docs/EOD_LEARNING_DIGEST.md
      const digestResult = saveEodLearningDigest(req.body?.customDate);

      // Canonical consolidated EOD evidence report (JSON + Markdown), reporting-only.
      // Replace-on-date keyed by (sessionDate, userId); never throws into the caller.
      const sessionDate = (typeof req.body?.customDate === 'string' && req.body.customDate.trim())
        || etDateKey();
      const evidence = await saveEodEvidenceReport(
        buildEodEvidenceInput({ sessionDate, userId: getReqUserId(req) }),
        getMarineDriveDataDir()
      );

      res.json({
        success: true,
        message: `EOD Snapshot and Learning Digest archived successfully: ${result.totalTrades} trades, $${result.netPnlUSD} Net PnL.`,
        data: result,
        digest: digestResult.report,
        evidence: {
          status: evidence.status,
          filePath: evidence.filePath,
          failures: evidence.failures
        }
      });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
    });
  });

  app.get('/api/trade-evidence/eod-learning-digest', requireTerminalAuth, (req, res) => {
    try {
      const customDate = req.query.customDate as string | undefined;
      const digestResult = saveEodLearningDigest(customDate);
      res.json({ success: true, report: digestResult.report, mdPath: digestResult.mdPath });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.post('/api/trade-evidence/eod-learning-digest/generate', requireTerminalAuth, (req, res) => {
    try {
      const customDate = req.body?.customDate;
      const digestResult = saveEodLearningDigest(customDate);
      res.json({ success: true, report: digestResult.report, mdPath: digestResult.mdPath });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.post('/api/server/reset-day-one', requireTerminalAuth, (req, res) => {
    try {
      const userId = getReqUserId(req);
      const { scope, targets } = resolveDayOneResetTargets(userId, req.body?.scope, SERVER_OWNED_USER_ID);
      const riskStates = targets.map((target) => ({ userId: target, state: resetRiskStateToDayOne(target) }));
      const archiveResult = archiveOutcomesDb();
      auditEvent(
        'RISK_RESET_DAY_ONE',
        `Day-1 risk reset scope=${scope} targets=${targets.join(',')} by ${userId}`,
        { tradingMode: 'SHADOW' }
      );
      res.json({
        success: true,
        message: `✓ Reset to Day 1 for ${scope} (${targets.join(', ')}). Realized PnL: $0.00, consecutive losses: 0, trade evidence archived (history preserved).`,
        scope,
        targets,
        riskStates,
        // Backward-compatible single-state field (operator when included).
        riskState: riskStates[0]?.state ?? null,
        archived: archiveResult.archived
      });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });
}
