import type { ActivePosition, LiveTradeSignal, TradeOrder } from '../types';

export interface ZerodhaEntryRequest {
  lotSize: number;
  quantity: number;
  tradingsymbol: string;
  exchange: ActivePosition['exchange'];
  transactionType: 'BUY' | 'SELL';
  orderType: TradeOrder['type'];
  product: string;
}

export function resolveZerodhaEntryRequest(signal: LiveTradeSignal): ZerodhaEntryRequest {
  const cleanSymbol = signal.symbol.toUpperCase();
  let lotSize = 1;
  if (cleanSymbol.includes('BANKNIFTY')) lotSize = 15;
  else if (cleanSymbol.includes('FINNIFTY')) lotSize = 40;
  else if (cleanSymbol.includes('MIDCPNIFTY')) lotSize = 50;
  else if (cleanSymbol.includes('SENSEX') || cleanSymbol.includes('BANKEX')) lotSize = 10;
  else if (cleanSymbol.includes('NIFTY')) lotSize = 65;

  let quantity = signal.zerodhaPayload?.quantity ?? lotSize;
  if (lotSize > 1) quantity = Math.max(1, Math.round(quantity / lotSize)) * lotSize;

  const isOption = cleanSymbol.includes('CE') || cleanSymbol.includes('PE');
  const isBse = cleanSymbol.includes('SENSEX') || cleanSymbol.includes('BANKEX');
  return {
    lotSize,
    quantity,
    tradingsymbol: signal.zerodhaPayload?.tradingsymbol ?? signal.symbol.replace(/\s+/g, ''),
    exchange: (signal.zerodhaPayload?.exchange ?? (isOption ? (isBse ? 'BFO' : 'NFO') : (isBse ? 'BSE' : 'NSE'))) as ActivePosition['exchange'],
    transactionType: signal.zerodhaPayload?.transaction_type ?? signal.direction ?? 'BUY',
    orderType: (signal.zerodhaPayload?.order_type ?? (isOption ? 'LIMIT' : 'MARKET')) as TradeOrder['type'],
    product: signal.zerodhaPayload?.product ?? (isOption ? 'NRML' : 'MIS')
  };
}

export function normalizeBrokerOrderStatus(payload: any, fallbackQuantity: number, fallbackPrice: number, fallbackStatus = 'PENDING') {
  return {
    status: String(payload?.status || payload?.order?.status || fallbackStatus).toUpperCase(),
    filledQuantity: Number(payload?.filledQuantity || payload?.order?.filled_quantity || fallbackQuantity) || fallbackQuantity,
    averagePrice: Number(payload?.averagePrice || payload?.order?.average_price || fallbackPrice) || fallbackPrice,
    statusMessage: String(payload?.statusMessage || payload?.order?.status_message || '')
  };
}
