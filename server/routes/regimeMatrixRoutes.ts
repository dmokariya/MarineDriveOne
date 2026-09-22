import type { Express, RequestHandler } from 'express';
import { getOutcomesFromDb } from '../tradeEvidenceStore.js';
import { isTrustedLearningOutcome } from '../../src/utils/shadowEvidence.js';
import { researchRateLimiter } from '../utils/rateLimiter.js';

export function registerRegimeMatrixRoutes(app: Express, requireTerminalAuth: RequestHandler): void {
  app.get("/api/evidence/regime-matrix", requireTerminalAuth, researchRateLimiter, (req, res) => {
    try {
      // Keep the audit total separate from the smaller set allowed to influence learning.
      const allOutcomes = getOutcomesFromDb();
      const outcomes = allOutcomes.filter(o => isTrustedLearningOutcome(o as any));
      const calibrationEligibleOutcomes = outcomes.filter(o =>
        o.underlying && o.underlying !== 'UNKNOWN' &&
        o.instrumentType && o.instrumentType !== 'UNKNOWN' &&
        o.positionSide && o.positionSide !== 'UNKNOWN' &&
        o.expiryClass && o.expiryClass !== 'UNKNOWN'
      );
      const exclusionBreakdown = { unverified: 0, manual: 0, unknownRegime: 0, offHours: 0, incompleteProof: 0 };
      allOutcomes.forEach(o => {
        if (isTrustedLearningOutcome(o as any)) return;
        if (o.isExecutionVerified !== true) exclusionBreakdown.unverified++;
        else if (o.origin !== 'AUTO' && !(o.origin === 'MANUAL' && o.tradingMode === 'SHADOW')) exclusionBreakdown.manual++;
        else if (o.marketRegime === 'UNKNOWN') exclusionBreakdown.unknownRegime++;
        else if (String(o.executionQuality || '').includes('OFF_HOURS')) exclusionBreakdown.offHours++;
        else exclusionBreakdown.incompleteProof++;
      });

      const learningGroupMap = new Map<string, {
        origin: string; strategyVersion: string; underlying: string; instrumentType: string; optionType: string;
        positionSide: string; expiryClass: string; marketRegime: string; sampleSize: number;
      }>();
      calibrationEligibleOutcomes.forEach(o => {
        const dimensions = [o.origin, o.strategyVersion, o.underlying, o.instrumentType, o.optionType, o.positionSide, o.expiryClass, o.marketRegime];
        const key = dimensions.join('|');
        const existing = learningGroupMap.get(key);
        if (existing) existing.sampleSize++;
        else learningGroupMap.set(key, {
          origin: o.origin || 'UNKNOWN',
          strategyVersion: o.strategyVersion,
          underlying: o.underlying || 'UNKNOWN',
          instrumentType: o.instrumentType || 'UNKNOWN',
          optionType: o.optionType || 'UNKNOWN',
          positionSide: o.positionSide || 'UNKNOWN',
          expiryClass: o.expiryClass || 'UNKNOWN',
          marketRegime: o.marketRegime,
          sampleSize: 1
        });
      });
      const learningGroups = [...learningGroupMap.values()]
        .map(group => ({
          ...group,
          status: group.sampleSize >= 100 ? 'VALIDATED' : group.sampleSize >= 30 ? 'PRELIMINARY' : 'UNCALIBRATED',
          tradesUntilNextStage: group.sampleSize >= 100 ? 0 : group.sampleSize >= 30 ? 100 - group.sampleSize : 30 - group.sampleSize
        }))
        .sort((a, b) => b.sampleSize - a.sampleSize);

      // Partition strictly by regime and setup
      const matrixMap: Record<string, {
        setupId: string;
        setupName: string;
        regime: string;
        sampleTradesCount: number;
        wins: number;
        losses: number;
        winRatePct: number;
        totalPnlUSD: number;
        totalWinUSD: number;
        totalLossUSD: number;
        avgWinUSD: number;
        avgLossUSD: number;
        profitFactor: number;
        expectancyR: number;
        isRecommendedInRegime: boolean;
        status: 'OPTIMAL' | 'ACCEPTABLE' | 'PROHIBITED' | 'INSUFFICIENT_DATA';
        recommendation: string;
      }> = {};

      // Known setups baseline catalog
      const baseSetups: { id: string; name: string }[] = [
        { id: 'SETUP_A_BREAKOUT', name: 'Momentum Breakout + Vol Expansion' },
        { id: 'SETUP_C_RSI_PULLBACK', name: 'RSI Pullback in Strong Trend' },
        { id: 'SETUP_MEAN_REVERSION_VWAP', name: 'VWAP Band Mean Reversion' },
        { id: 'SETUP_VOL_EXPANSION_STRADDLE', name: 'High Vol Expansion Straddle' }
      ];

      const regimes = [
        'BULLISH_TREND',
        'BEARISH_TREND',
        'CHOPPY_SIDEWAYS',
        'HIGH_VOLATILITY'
      ];

      regimes.forEach(r => {
        baseSetups.forEach(s => {
          const key = `${s.id}_${r}`;
          matrixMap[key] = {
            setupId: s.id,
            setupName: s.name,
            regime: r,
            sampleTradesCount: 0,
            wins: 0,
            losses: 0,
            winRatePct: 0,
            totalPnlUSD: 0,
            totalWinUSD: 0,
            totalLossUSD: 0,
            avgWinUSD: 0,
            avgLossUSD: 0,
            profitFactor: 0,
            expectancyR: 0,
            isRecommendedInRegime: false,
            status: 'INSUFFICIENT_DATA',
            recommendation: 'Insufficient stored trade evidence (N=0)'
          };
        });
      });

      // Calculate empirical outcomes from verified SQLite records
      outcomes.forEach(o => {
        const setupId = o.strategyVersion || 'SETUP_A_BREAKOUT';
        const regime = o.marketRegime || 'UNKNOWN';
        const key = `${setupId}_${regime}`;

        if (!matrixMap[key]) {
          matrixMap[key] = {
            setupId,
            setupName: setupId.replace(/_/g, ' '),
            regime,
            sampleTradesCount: 0,
            wins: 0,
            losses: 0,
            winRatePct: 0,
            totalPnlUSD: 0,
            totalWinUSD: 0,
            totalLossUSD: 0,
            avgWinUSD: 0,
            avgLossUSD: 0,
            profitFactor: 0,
            expectancyR: 0,
            isRecommendedInRegime: false,
            status: 'INSUFFICIENT_DATA',
            recommendation: 'Accumulating evidence'
          };
        }

        const entry = matrixMap[key];
        entry.sampleTradesCount++;
        const pnl = o.netPnlUSD || 0;
        entry.totalPnlUSD += pnl;

        if (o.result === 'WIN' || pnl > 0) {
          entry.wins++;
          entry.totalWinUSD += pnl;
        } else if (o.result === 'LOSS' || pnl < 0) {
          entry.losses++;
          entry.totalLossUSD += Math.abs(pnl);
        }
      });

      // Finalize statistical calculations
      const matrixList = Object.values(matrixMap).map(entry => {
        const N = entry.sampleTradesCount;
        if (N === 0) {
          return {
            ...entry,
            winRatePct: 0,
            profitFactor: 0,
            expectancyR: 0,
            avgWinUSD: 0,
            avgLossUSD: 0,
            status: 'INSUFFICIENT_DATA' as const,
            isRecommendedInRegime: false,
            recommendation: 'Insufficient empirical sample size (N=0)'
          };
        }

        const winRate = +((entry.wins / N) * 100).toFixed(1);
        const avgWin = entry.wins > 0 ? +(entry.totalWinUSD / entry.wins).toFixed(2) : 0;
        const avgLoss = entry.losses > 0 ? +(entry.totalLossUSD / entry.losses).toFixed(2) : 0;
        const profitFactor = entry.totalLossUSD > 0 ? +(entry.totalWinUSD / entry.totalLossUSD).toFixed(2) : (entry.totalWinUSD > 0 ? 99.9 : 0);

        // Mathematical expectancy in R multiples
        const pWin = entry.wins / N;
        const pLoss = 1 - pWin;
        const rWin = avgLoss > 0 ? avgWin / avgLoss : 1.5;
        const expectancyR = +((pWin * rWin) - (pLoss * 1.0)).toFixed(2);

        let status: 'OPTIMAL' | 'ACCEPTABLE' | 'PROHIBITED' | 'INSUFFICIENT_DATA' = 'ACCEPTABLE';
        let isRecommended = false;
        let recommendation = '';

        if (N < 30) {
          status = 'INSUFFICIENT_DATA';
          recommendation = `Insufficient evidence (N=${N} < 30 minimum). Accumulating empirical trades.`;
        } else if (N >= 100 && winRate >= 55 && expectancyR > 0.3 && profitFactor >= 1.5) {
          status = 'OPTIMAL';
          isRecommended = true;
          recommendation = `Statistically verified positive edge (N=${N} >= 100 validated sample)`;
        } else if (N >= 30 && winRate >= 55 && expectancyR > 0.3 && profitFactor >= 1.5) {
          status = 'ACCEPTABLE';
          // Strictly keep isRecommended false until N >= 100 to prevent influencing live sizing prematurely
          isRecommended = false;
          recommendation = `Preliminary positive edge (N=${N} >= 30, awaiting N=100 full statistical validation before live recommendation)`;
        } else if (winRate < 45 || expectancyR < 0 || profitFactor < 1.0) {
          status = 'PROHIBITED';
          isRecommended = false;
          recommendation = `Prohibited: Negative expectancy in this regime (N=${N})`;
        } else {
          status = 'ACCEPTABLE';
          isRecommended = false;
          recommendation = `Neutral edge / moderate performance (N=${N})`;
        }

        return {
          ...entry,
          winRatePct: winRate,
          avgWinUSD: avgWin,
          avgLossUSD: avgLoss,
          profitFactor,
          expectancyR,
          status,
          isRecommendedInRegime: isRecommended,
          recommendation
        };
      });

      res.json({
        success: true,
        totalRecordedTrades: allOutcomes.length,
        trustedLearningTrades: outcomes.length,
        calibrationEligibleTrades: calibrationEligibleOutcomes.length,
        excludedTrades: allOutcomes.length - outcomes.length,
        dimensionIncompleteTrades: outcomes.length - calibrationEligibleOutcomes.length,
        exclusionBreakdown,
        learningGroups,
        matrix: matrixList
      });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });
}
