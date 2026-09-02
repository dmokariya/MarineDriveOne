// src/utils/quant/orderFlowDepth.ts
// Microstructure Order Flow & Level-2 Depth Imbalance Analysis
// Evaluates top-5 bid vs. ask depth liquidity, institutional absorption, and spread pressure.

import { QuoteDepth } from '../executionModel';

export interface DepthImbalanceMetrics {
  totalBidQty: number;
  totalAskQty: number;
  imbalanceRatio: number; // Bid Qty / Ask Qty (e.g. 2.4 = heavy buying pressure)
  imbalanceNormalized: number; // -1.0 (pure ask dominance) to +1.0 (pure bid dominance)
  institutionalAbsorption: boolean; // Large volume absorbed at top book without adverse move
  bidWeightedAvgPrice: number;
  askWeightedAvgPrice: number;
  spreadPct: number;
  depthQuality: 'EXCELLENT' | 'SUFFICIENT' | 'THIN' | 'ONE_SIDED' | 'MISSING';
  flowBias: 'STRONG_BUY_PRESSURE' | 'MILD_BUY_PRESSURE' | 'NEUTRAL' | 'MILD_SELL_PRESSURE' | 'STRONG_SELL_PRESSURE';
  scoreAdjustment: number; // Confluence bonus/penalty (-10 to +10)
  rationale: string;
}

/**
 * Calculates top-5 market depth imbalance, volume-weighted prices, and flow bias.
 * Pure mathematical evaluation from live 5-level broker order book.
 */
export function calculateDepthImbalance(
  depth?: QuoteDepth,
  lastPrice: number = 0,
  direction?: 'BUY' | 'SELL'
): DepthImbalanceMetrics {
  const bids = depth?.buy || [];
  const asks = depth?.sell || [];

  if (bids.length === 0 && asks.length === 0) {
    return {
      totalBidQty: 0,
      totalAskQty: 0,
      imbalanceRatio: 1.0,
      imbalanceNormalized: 0.0,
      institutionalAbsorption: false,
      bidWeightedAvgPrice: lastPrice,
      askWeightedAvgPrice: lastPrice,
      spreadPct: 0,
      depthQuality: 'MISSING',
      flowBias: 'NEUTRAL',
      scoreAdjustment: 0,
      rationale: 'No Level-2 depth data available.'
    };
  }

  let totalBidQty = 0;
  let totalBidVolumeValue = 0;
  for (const b of bids) {
    if (b.price > 0 && b.quantity > 0) {
      totalBidQty += b.quantity;
      totalBidVolumeValue += b.price * b.quantity;
    }
  }

  let totalAskQty = 0;
  let totalAskVolumeValue = 0;
  for (const a of asks) {
    if (a.price > 0 && a.quantity > 0) {
      totalAskQty += a.quantity;
      totalAskVolumeValue += a.price * a.quantity;
    }
  }

  const bidWeightedAvgPrice = totalBidQty > 0 ? +(totalBidVolumeValue / totalBidQty).toFixed(2) : lastPrice;
  const askWeightedAvgPrice = totalAskQty > 0 ? +(totalAskVolumeValue / totalAskQty).toFixed(2) : lastPrice;

  const bestBid = bids[0]?.price || 0;
  const bestAsk = asks[0]?.price || 0;
  const spread = bestAsk > 0 && bestBid > 0 ? +(bestAsk - bestBid).toFixed(2) : 0;
  const spreadPct = lastPrice > 0 ? +((spread / lastPrice) * 100).toFixed(2) : 0;

  // Normalized Imbalance: (Bids - Asks) / (Bids + Asks) ranges from -1.0 to +1.0
  const totalDepth = totalBidQty + totalAskQty;
  const imbalanceNormalized = totalDepth > 0 ? +((totalBidQty - totalAskQty) / totalDepth).toFixed(3) : 0;
  const imbalanceRatio = totalAskQty > 0 ? +(totalBidQty / totalAskQty).toFixed(2) : (totalBidQty > 0 ? 5.0 : 1.0);

  // Depth quality classification
  let depthQuality: DepthImbalanceMetrics['depthQuality'] = 'SUFFICIENT';
  if (totalBidQty === 0 || totalAskQty === 0) {
    depthQuality = 'ONE_SIDED';
  } else if (totalDepth < 100) {
    depthQuality = 'THIN';
  } else if (totalDepth >= 1000 && bids.length >= 3 && asks.length >= 3) {
    depthQuality = 'EXCELLENT';
  }

  // Institutional Absorption detection: top-1 level has >45% of total side quantity
  const topBidConcentration = totalBidQty > 0 ? (bids[0]?.quantity || 0) / totalBidQty : 0;
  const topAskConcentration = totalAskQty > 0 ? (asks[0]?.quantity || 0) / totalAskQty : 0;
  const institutionalAbsorption = (topBidConcentration > 0.45 && totalBidQty > 500) || (topAskConcentration > 0.45 && totalAskQty > 500);

  // Flow Bias
  let flowBias: DepthImbalanceMetrics['flowBias'] = 'NEUTRAL';
  let scoreAdjustment = 0;

  if (imbalanceNormalized >= 0.35) {
    flowBias = 'STRONG_BUY_PRESSURE';
    if (direction === 'BUY') scoreAdjustment = +6;
    else if (direction === 'SELL') scoreAdjustment = -8;
  } else if (imbalanceNormalized >= 0.15) {
    flowBias = 'MILD_BUY_PRESSURE';
    if (direction === 'BUY') scoreAdjustment = +3;
    else if (direction === 'SELL') scoreAdjustment = -4;
  } else if (imbalanceNormalized <= -0.35) {
    flowBias = 'STRONG_SELL_PRESSURE';
    if (direction === 'SELL') scoreAdjustment = +6;
    else if (direction === 'BUY') scoreAdjustment = -8;
  } else if (imbalanceNormalized <= -0.15) {
    flowBias = 'MILD_SELL_PRESSURE';
    if (direction === 'SELL') scoreAdjustment = +3;
    else if (direction === 'BUY') scoreAdjustment = -4;
  }

  const rationale = `Top-5 Depth: Bids=${totalBidQty} vs Asks=${totalAskQty} (Ratio: ${imbalanceRatio}x, Norm: ${imbalanceNormalized > 0 ? '+' : ''}${imbalanceNormalized}). Flow Bias: ${flowBias}.`;

  return {
    totalBidQty,
    totalAskQty,
    imbalanceRatio,
    imbalanceNormalized,
    institutionalAbsorption,
    bidWeightedAvgPrice,
    askWeightedAvgPrice,
    spreadPct,
    depthQuality,
    flowBias,
    scoreAdjustment,
    rationale
  };
}
