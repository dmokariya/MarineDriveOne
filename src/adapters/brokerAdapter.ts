// src/adapters/brokerAdapter.ts
// Canonical Broker Adapter Interfaces and Generic Domain Models
// MarineDrive: Decoupled Broker Boundary

export interface CanonicalQuote {
  symbol: string;
  tradingsymbol: string;
  exchange: string;
  lastPrice: number;
  open: number;
  high: number;
  low: number;
  close: number;
  change: number;
  changePercent: number;
  volume: number;
  openInterest?: number;
  timestamp: string;
  bidDepth?: { price: number; quantity: number; orders: number }[];
  askDepth?: { price: number; quantity: number; orders: number }[];
  rawBrokerMetadata?: Record<string, any>;
}

export interface CanonicalOrderRequest {
  symbol: string;
  tradingsymbol: string;
  exchange: string;
  transactionType: 'BUY' | 'SELL';
  quantity: number;
  orderType: 'MARKET' | 'LIMIT' | 'SL' | 'SL-M';
  product: 'MIS' | 'NRML' | 'CNC';
  price?: number;
  triggerPrice?: number;
  tag?: string;
}

export interface CanonicalOrderResult {
  orderId: string;
  symbol: string;
  status: 'COMPLETE' | 'OPEN' | 'CANCELLED' | 'REJECTED' | 'TRIGGER_PENDING';
  averagePrice?: number;
  filledQuantity?: number;
  message?: string;
  rawBrokerResponse?: any;
}

export interface CanonicalPosition {
  symbol: string;
  tradingsymbol: string;
  exchange: string;
  product: string;
  quantity: number;
  buyQuantity: number;
  sellQuantity: number;
  averagePrice: number;
  unrealizedPnL: number;
  realizedPnL?: number;
  rawBrokerMetadata?: any;
}

export interface CanonicalMargin {
  availableCash: number;
  usedMargin: number;
  totalEquity: number;
  rawBrokerMetadata?: any;
}

export interface BrokerAdapter {
  readonly brokerName: string;
  readonly isConnected: boolean;

  // Session & Auth
  initSession(credentials: Record<string, any>): Promise<{ success: boolean; message: string; userId?: string }>;
  terminateSession(): Promise<void>;
  
  // Market Data
  fetchQuote(symbol: string, exchange?: string): Promise<CanonicalQuote>;
  fetchQuotes(symbols: string[]): Promise<Map<string, CanonicalQuote>>;
  
  // Orders & Positions
  placeOrder(order: CanonicalOrderRequest): Promise<CanonicalOrderResult>;
  cancelOrder(orderId: string): Promise<{ success: boolean; message?: string }>;
  fetchPositions(): Promise<CanonicalPosition[]>;
  fetchOrders(): Promise<CanonicalOrderResult[]>;
  fetchMargins(): Promise<CanonicalMargin>;
}
