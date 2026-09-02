/**
 * Exchange Freeze Limits per order in Indian Markets
 */
export function getFreezeLimitForSymbol(symbol: string): number {
  const clean = symbol.toUpperCase();
  if (clean.includes('BANKNIFTY')) return 900;
  if (clean.includes('FINNIFTY')) return 1800;
  if (clean.includes('NIFTY')) return 1800;
  if (clean.includes('SENSEX')) return 1000;
  return 5000; // Default equity freeze limit
}

/**
 * Automatically slices large institutional quantities to respect Exchange Freeze limits
 */
export function autoSliceOrderQuantity(symbol: string, quantity: number): { isSliced: boolean; slices: number[] } {
  const freezeLimit = getFreezeLimitForSymbol(symbol);
  if (quantity <= freezeLimit) {
    return { isSliced: false, slices: [quantity] };
  }

  const slices: number[] = [];
  let remaining = quantity;
  while (remaining > 0) {
    const chunk = Math.min(remaining, freezeLimit);
    slices.push(chunk);
    remaining -= chunk;
  }
  return { isSliced: true, slices };
}

/**
 * Computes slippage-protected Limit Price for immediate fill without unrestricted market slippage
 */
export function calculateSlippageProtectedPrice(
  price: number,
  direction: 'BUY' | 'SELL',
  bufferPct: number = 0.5
): number {
  const factor = direction === 'BUY' ? (1 + bufferPct / 100) : (1 - bufferPct / 100);
  const buffered = price * factor;
  return Math.max(0.05, Math.round(buffered * 20) / 20);
}
