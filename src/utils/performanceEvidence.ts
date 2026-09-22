import type { QuantTradeRecord } from './quantMemory.js';
export function performanceEvidence(records: QuantTradeRecord[]) {
  const trades = [...new Map(records.filter(t => Number.isFinite(t.realizedPnL)).map(t=>[t.id,t])).values()];
  const wins = trades.filter(t=>t.realizedPnL>0), losses = trades.filter(t=>t.realizedPnL<0);
  const gain = wins.reduce((s,t)=>s+t.realizedPnL,0), loss = -losses.reduce((s,t)=>s+t.realizedPnL,0);
  let equity = 0, peak = 0, drawdown = 0;
  const dated = trades.filter(t=>Number(t.closedAtMs)>0).sort((a,b)=>a.closedAtMs!-b.closedAtMs!);
  for (const t of dated) { equity += t.realizedPnL; peak = Math.max(peak,equity); drawdown = Math.max(drawdown,peak-equity); }
  return { count: trades.length, payoff: wins.length && losses.length ? (gain/wins.length)/(loss/losses.length) : null,
    profitFactor: loss>0 ? gain/loss : null,
    drawdownUSD: dated.length && dated.length === trades.length ? drawdown : null,
    scope: 'Selected journal/book/time window; net realized P&L, closed-trade drawdown only. Not an independent audit or account-equity Sharpe.' };
}
