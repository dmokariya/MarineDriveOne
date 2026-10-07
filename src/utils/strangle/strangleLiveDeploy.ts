// src/utils/strangle/strangleLiveDeploy.ts
// @deprecated (MD-EDGE-AUDIT-2026-10-08) UNWIRED — zero importers. Quarantined:
// see docs/DEAD_CODE_QUARANTINE.md. Do not delete or wire without a decision.
// Preflight verification for dual-leg strangle deployment

import { evaluateExecutionQuoteEligibility } from '../executionEligibility';
import { estimateExecutionPrice } from '../executionModel';
import { evaluateCombinedSpread, isSpreadWithinLimit } from '../quant/spreadGate';

export interface StrangleDeployConfig {
  callSymbol: string;
  putSymbol: string;
  callQuote: any;
  putQuote: any;
  callQuantity: number;
  putQuantity: number;
  tradingMode: 'SHADOW' | 'LIVE';
  authorizedUnderlyings: string[];
}

export interface StrangleDeployResult {
  approved: boolean;
  rejectionReason?: string;
  callFillPrice?: number;
  putFillPrice?: number;
  callExecutableDepth?: number;
  putExecutableDepth?: number;
  combinedSpreadPct?: number;
}

const AUTHORIZED_UNDERLYINGS = ['SPY', 'QQQ', 'DIA', 'IWM', 'XLK', 'XLF'];

export function verifyStranglePreflight(config: StrangleDeployConfig): StrangleDeployResult {
  const { callSymbol, putSymbol, callQuote, putQuote, callQuantity, putQuantity, tradingMode, authorizedUnderlyings = AUTHORIZED_UNDERLYINGS } = config;

  // Verify underlying is authorized
  const callUnderlying = extractUnderlying(callSymbol);
  const putUnderlying = extractUnderlying(putSymbol);

  if (!authorizedUnderlyings.includes(callUnderlying) || !authorizedUnderlyings.includes(putUnderlying)) {
    return {
      approved: false,
      rejectionReason: `Underlying not authorized for strangle deployment: ${callUnderlying}/${putUnderlying}`
    };
  }

  if (callUnderlying !== putUnderlying) {
    return {
      approved: false,
      rejectionReason: `Strangle legs must have same underlying: ${callUnderlying} vs ${putUnderlying}`
    };
  }

  // Verify both legs have executable quotes
  const isOption = true;
  const callEligibility = evaluateExecutionQuoteEligibility({
    quote: callQuote,
    direction: 'SELL', // Short call
    quantity: callQuantity,
    requireOpenInterest: isOption,
    tradingMode
  });

  const putEligibility = evaluateExecutionQuoteEligibility({
    quote: putQuote,
    direction: 'SELL', // Short put
    quantity: putQuantity,
    requireOpenInterest: isOption,
    tradingMode
  });

  if (!callEligibility.approved) {
    return {
      approved: false,
      rejectionReason: `Call leg failed preflight: ${callEligibility.reason}`,
      callExecutableDepth: callEligibility.executableDepth
    };
  }

  if (!putEligibility.approved) {
    return {
      approved: false,
      rejectionReason: `Put leg failed preflight: ${putEligibility.reason}`,
      putExecutableDepth: putEligibility.executableDepth
    };
  }

  // GGMD-14: canonical combined spread (ask-denominator, per-leg fail-closed).
  // A wide leg must never be masked by the aggregate.
  const combinedSpread = evaluateCombinedSpread([
    { bestBid: callEligibility.bestBid, bestAsk: callEligibility.bestAsk },
    { bestBid: putEligibility.bestBid, bestAsk: putEligibility.bestAsk }
  ]);

  const maxSpread = tradingMode === 'SHADOW' ? 5.0 : 1.5;
  if (!isSpreadWithinLimit(combinedSpread, maxSpread)) {
    return {
      approved: false,
      rejectionReason: combinedSpread.status === 'OK'
        ? `Combined strangle spread ${(combinedSpread.spreadPct ?? 0).toFixed(2)}% exceeds ${tradingMode} limit of ${maxSpread}%`
        : `Combined strangle spread unmeasurable: ${combinedSpread.reason}`,
      combinedSpreadPct: combinedSpread.spreadPct ?? undefined
    };
  }

  return {
    approved: true,
    callFillPrice: callEligibility.fillPrice,
    putFillPrice: putEligibility.fillPrice,
    callExecutableDepth: callEligibility.executableDepth,
    putExecutableDepth: putEligibility.executableDepth,
    combinedSpreadPct: combinedSpread.spreadPct ?? undefined
  };
}

function extractUnderlying(symbol: string): string {
  // Extract underlying from OCC or CE/PE format symbols
  const occMatch = symbol.match(/^([A-Z]{1,5})\d{6}[CP]\d{8}$/);
  if (occMatch) return occMatch[1];

  const cepeMatch = symbol.match(/^([A-Z]+)\s*\d+\s*(CE|PE)$/i);
  if (cepeMatch) return cepeMatch[1];

  // Fallback: assume first word is underlying
  return symbol.split(' ')[0].toUpperCase();
}