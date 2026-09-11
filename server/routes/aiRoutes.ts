import type { Express, RequestHandler } from 'express';
import type { GoogleGenAI } from '@google/genai';
import { buildComprehensiveQuotes } from '../liveMarketData.js';

type GeminiClientFactory = () => GoogleGenAI | null;

export function registerAiRoutes(
  app: Express,
  requireTerminalAuth: RequestHandler,
  getGeminiClient: GeminiClientFactory
): void {
  app.post('/api/ai/explain-signal', requireTerminalAuth, async (req, res) => {
    try {
      const { signal } = req.body;
      if (!signal || !signal.symbol) {
        return res.status(400).json({ success: false, message: 'Signal object required.' });
      }

      const prompt = `You are a quantitative trading desk assistant. Write a concise, 1-2 sentence professional analytical summary of why this mathematically calculated trade was flagged:
Symbol: ${signal.symbol} (${signal.category})
Direction: ${signal.direction}
Entry Price: $${signal.entryPrice}, Target: $${signal.targetPrice}, Stop Loss: $${signal.stopLossPrice}
Win Probability: ${signal.winProbabilityPct}%
Expected Value: $${signal.likelihoodCalculation?.expectedValueINR ?? 'N/A'}
Delta: ${signal.greeks?.delta ?? 'N/A'}, Relative Theta Decay: ${signal.greeks?.thetaDecayPctPerDay ?? 0}%/day
Indicator Confluence: ${(signal.indicatorConfluence || []).join(', ')}
Bad Trade Warning: ${signal.isBadTradeWarning ? 'YES (' + signal.badTradeReason + ')' : 'NO'}
Must Take Flag: ${signal.isMustTakeTrade ? 'YES (' + signal.mustTakeReason + ')' : 'NO'}

Output ONLY the concise 1-2 sentence explanation. Do not change any numbers or recommend different prices.`;

      const client = getGeminiClient();
      let explanation = signal.laymanReason || 'Mathematically evaluated setup.';
      if (client) {
        const response = await client.models.generateContent({
          model: 'gemini-2.5-flash',
          contents: prompt
        });
        explanation = response.text?.trim() || explanation;
      }
      return res.json({ success: true, explanation });
    } catch (_err: any) {
      return res.json({
        success: false,
        explanation: req.body?.signal?.laymanReason || 'Evaluated via Black-Scholes Delta and technical indicators.'
      });
    }
  });

  app.post('/api/ai/read-signals', requireTerminalAuth, async (req, res) => {
    try {
      const { selectedContract = 'ALL', contractType = 'ALL' } = req.body || {};
      const comprehensive = buildComprehensiveQuotes(['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'RELIANCE', 'HDFCBANK']);
      return res.json({
        success: true,
        selectedContract,
        contractType,
        timestamp: new Date().toLocaleTimeString(),
        spotIndices: comprehensive.spotIndices,
        message: `Quant scanning completed for ${selectedContract} (${contractType}).`
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  app.post('/api/ai/read-signals-and-strategies', requireTerminalAuth, async (req, res) => {
    try {
      const { symbol = 'NIFTY', timeframe = '5m', marketTrend = 'LIVE_SIGNAL_READING' } = req.body || {};
      return res.json({
        success: true,
        data: { symbol, timeframe, marketTrend, timestamp: new Date().toLocaleTimeString() }
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });
}
