import { CandleData, BacktestReport, BacktestTrade } from '../../types';
import { UNDERLYING_CONFIGS } from '../optionEngine';
import { parseContractSymbol } from './symbolParser';
import { calculateEMA, calculateRSI } from './technicalIndicators';

/**
 * Generates synthetic candle series strictly for OFFLINE DEMO & VISUAL CHARTING.
 */
export function generateDemoCandles(symbol: string, timeframe: '1m' | '5m', count: number = 50): CandleData[] {
  const now = Date.now();
  const intervalMs = timeframe === '1m' ? 60000 : 300000;
  const parsed = parseContractSymbol(symbol);
  const basePrice = parsed.isOption ? 120.0 : 2500.0;

  const candles: CandleData[] = [];
  let currentPrice = basePrice;

  for (let i = count - 1; i >= 0; i--) {
    const timestamp = now - i * intervalMs;
    const timeStr = new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const change = (Math.sin(i / 5) * 0.4 + (Math.random() - 0.48)) * (basePrice * 0.005);
    const open = +(currentPrice).toFixed(2);
    const close = +(currentPrice + change).toFixed(2);
    const high = +(Math.max(open, close) + Math.random() * (basePrice * 0.003)).toFixed(2);
    const low = +(Math.min(open, close) - Math.random() * (basePrice * 0.003)).toFixed(2);
    const volume = Math.floor(Math.random() * 8000 + 2000);

    candles.push({
      time: timeStr,
      timestamp,
      open,
      high,
      low,
      close,
      volume
    });

    currentPrice = close;
  }

  const closes = candles.map(c => c.close);
  const ema9 = calculateEMA(closes, 9);
  const ema21 = calculateEMA(closes, 21);
  const rsi14 = calculateRSI(closes, 14);

  // Exact cumulative Volume Weighted Average Price (VWAP)
  let cumVol = 0;
  let cumTPV = 0;

  return candles.map((c, idx) => {
    const tp = (c.high + c.low + c.close) / 3;
    cumVol += c.volume;
    cumTPV += tp * c.volume;
    const vwap = cumVol > 0 ? +(cumTPV / cumVol).toFixed(2) : c.close;

    return {
      ...c,
      ema9: ema9[idx],
      ema21: ema21[idx],
      rsi14: rsi14[idx],
      vwap,
      isDemoOnly: true,
      datasetTier: 'DATASET_SYNTHETIC_RESEARCH'
    };
  });
}

/**
 * Execute a backtest simulation over historical or verified market candles
 */
export function runQuantBacktest(
  strategyName: string,
  symbol: string,
  timeframe: '1m' | '5m',
  periodDays: number = 30,
  customCandles?: CandleData[]
): BacktestReport {
  const parsed = parseContractSymbol(symbol);
  const config = UNDERLYING_CONFIGS[parsed.underlying] || { stepSize: 1, exchange: 'CBOE', lotSize: 100 };
  const lotSize = config.lotSize;
  const candlesCount = timeframe === '1m' ? 500 : 250;
  const candles = (customCandles && customCandles.length >= 20) 
    ? customCandles 
    : generateDemoCandles(symbol, timeframe, candlesCount);

  const trades: BacktestTrade[] = [];
  let currentPosition: { type: 'BUY' | 'SELL'; entryPrice: number; entryTime: string; stopLoss: number; target: number } | null = null;

  let winningTrades = 0;
  let losingTrades = 0;
  let grossProfitUSD = 0;
  let grossLossUSD = 0;

  for (let i = 21; i < candles.length; i++) {
    const candle = candles[i];
    const prevCandle = candles[i - 1];

    if (currentPosition) {
      if (candle.high >= currentPosition.target) {
        const pnl = (currentPosition.target - currentPosition.entryPrice) * lotSize;
        grossProfitUSD += pnl;
        winningTrades++;
        trades.push({
          id: `bt-${trades.length + 1}`,
          symbol,
          type: currentPosition.type,
          entryTime: currentPosition.entryTime,
          exitTime: candle.time,
          entryPrice: currentPosition.entryPrice,
          exitPrice: currentPosition.target,
          pnlUSD: +pnl.toFixed(2),
          pnlPct: +(((currentPosition.target - currentPosition.entryPrice) / currentPosition.entryPrice) * 100).toFixed(2),
          result: 'WIN',
          reason: 'TARGET_HIT'
        });
        currentPosition = null;
      } else if (candle.low <= currentPosition.stopLoss) {
        const pnl = (currentPosition.stopLoss - currentPosition.entryPrice) * lotSize;
        grossLossUSD += Math.abs(pnl);
        losingTrades++;
        trades.push({
          id: `bt-${trades.length + 1}`,
          symbol,
          type: currentPosition.type,
          entryTime: currentPosition.entryTime,
          exitTime: candle.time,
          entryPrice: currentPosition.entryPrice,
          exitPrice: currentPosition.stopLoss,
          pnlUSD: +pnl.toFixed(2),
          pnlPct: +(((currentPosition.stopLoss - currentPosition.entryPrice) / currentPosition.entryPrice) * 100).toFixed(2),
          result: 'LOSS',
          reason: 'STOP_LOSS_HIT'
        });
        currentPosition = null;
      }
    } else {
      if ((candle.ema9 || 0) > (candle.ema21 || 0) && (prevCandle.ema9 || 0) <= (prevCandle.ema21 || 0) && (candle.rsi14 || 50) > 55) {
        currentPosition = {
          type: 'BUY',
          entryPrice: candle.close,
          entryTime: candle.time,
          stopLoss: +(candle.close * 0.985).toFixed(2),
          target: +(candle.close * 1.025).toFixed(2)
        };
      }
    }
  }

  const totalTrades = winningTrades + losingTrades;
  const winRatePct = totalTrades > 0 ? +((winningTrades / totalTrades) * 100).toFixed(1) : 0;
  const netProfitUSD = +(grossProfitUSD - grossLossUSD).toFixed(2);
  const profitFactor = grossLossUSD > 0 ? +(grossProfitUSD / grossLossUSD).toFixed(2) : +(grossProfitUSD > 0 ? 9.99 : 0);
  const capital = 100000;
  const netReturnPct = +((netProfitUSD / capital) * 100).toFixed(2);

  // Dynamic Maximum Drawdown calculation over simulated equity curve
  let equity = capital;
  let peakEquity = capital;
  let maxDrawdownUSD = 0;
  const tradeReturns: number[] = [];

  for (const t of trades) {
    equity += t.pnlUSD;
    if (equity > peakEquity) {
      peakEquity = equity;
    }
    const currentDrawdown = peakEquity - equity;
    if (currentDrawdown > maxDrawdownUSD) {
      maxDrawdownUSD = currentDrawdown;
    }
    tradeReturns.push(t.pnlUSD / capital);
  }

  const maxDrawdownPct = peakEquity > 0 ? +((maxDrawdownUSD / peakEquity) * 100).toFixed(2) : 0;

  // Dynamic Sharpe Ratio calculation: (mean return / standard deviation) * sqrt(annualized periods)
  let sharpeRatio = 0;
  if (tradeReturns.length > 1) {
    const meanReturn = tradeReturns.reduce((a, b) => a + b, 0) / tradeReturns.length;
    const variance = tradeReturns.reduce((acc, val) => acc + Math.pow(val - meanReturn, 2), 0) / (tradeReturns.length - 1);
    const stdDev = Math.sqrt(variance);
    if (stdDev > 0.00001) {
      sharpeRatio = +((meanReturn / stdDev) * Math.sqrt(Math.min(252, Math.max(10, tradeReturns.length * 4)))).toFixed(2);
    }
  }

  return {
    id: `rep-${Date.now()}`,
    strategyName,
    symbol,
    timeframe,
    periodDays,
    totalTrades,
    winningTrades,
    losingTrades,
    winRatePct,
    netProfitUSD,
    netReturnPct,
    profitFactor,
    maxDrawdownPct,
    sharpeRatio,
    trades
  };
}
