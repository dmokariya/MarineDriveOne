export interface FillLevel { price: number; quantity: number }
/** Full quantity or no fill. Never assume top-of-book liquidity exists at deeper levels. */
export function depthFill(levels: FillLevel[] | undefined, quantity: number, side: 'BUY' | 'SELL'): number | null {
  if (!Array.isArray(levels) || !Number.isInteger(quantity) || quantity<=0) return null;
  const valid = levels.slice(0,5).filter(l=>l.price>0 && l.quantity>0);
  if (valid.some(l=>!Number.isFinite(l.price)||!Number.isFinite(l.quantity))) return null;
  valid.sort((a,b)=>side==='BUY' ? a.price-b.price : b.price-a.price);
  let left=quantity, cost=0;
  for (const level of valid) { const size=Math.min(left,level.quantity); cost+=size*level.price; left-=size; if (!left) break; }
  return left>0 ? null : cost/quantity;
}
