import type { Express, RequestHandler } from 'express';
import {
  calculateDynamicAtmStrike,
  calculatePortfolioGreeks,
  evaluateDteRegime
} from '../optionEngine.js';

export function registerOptionAnalyticsRoutes(app: Express, requireTerminalAuth: RequestHandler): void {
  app.post('/api/server/dynamic-strike', requireTerminalAuth, (req, res) => {
    try {
      const { underlying = 'NIFTY', spotPrice = 24500, expiryDateStr } = req.body;
      const numericSpot = Number(spotPrice);
      const { atmStrike, stepSize } = calculateDynamicAtmStrike(underlying, numericSpot || 24500);

      res.json({
        success: true,
        underlying,
        spotPrice: numericSpot,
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
