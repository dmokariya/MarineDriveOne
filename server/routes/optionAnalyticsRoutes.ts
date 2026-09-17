import type { Express, RequestHandler } from 'express';
import {
  calculateDynamicAtmStrike,
  calculatePortfolioGreeks,
  evaluateDteRegime
} from '../optionEngine.js';

export function registerOptionAnalyticsRoutes(app: Express, requireTerminalAuth: RequestHandler): void {
  app.post('/api/server/dynamic-strike', requireTerminalAuth, (req, res) => {
    try {
      // GGMD-043: no India defaults — fail closed on a missing/invalid US underlying.
      const underlying = typeof req.body?.underlying === 'string' ? req.body.underlying.trim().toUpperCase() : '';
      const spotPrice = Number(req.body?.spotPrice);
      if (!underlying || !Number.isFinite(spotPrice) || spotPrice <= 0) {
        return res.status(400).json({ success: false, message: 'underlying and positive spotPrice are required.' });
      }
      const expiryDateStr = req.body?.expiryDateStr;
      const { atmStrike, stepSize } = calculateDynamicAtmStrike(underlying, spotPrice);

      res.json({
        success: true,
        underlying,
        spotPrice,
        atmStrike,
        stepSize,
        nearStrikes: {
          itm1CE: atmStrike - stepSize,
          atmCE: atmStrike,
          otm1CE: atmStrike + stepSize,
          itm1PE: atmStrike + stepSize,
          atmPE: atmStrike,
          otm1PE: atmStrike - stepSize
        },
        dteInfo: evaluateDteRegime(expiryDateStr)
      });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.post('/api/server/portfolio-greeks', requireTerminalAuth, (req, res) => {
    try {
      const { positions = [] } = req.body;
      res.json({ success: true, greeks: calculatePortfolioGreeks(positions) });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });
}
