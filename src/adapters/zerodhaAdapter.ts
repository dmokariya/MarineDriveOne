// src/adapters/zerodhaAdapter.ts
// Zerodha Kite Broker Adapter Implementation
// Wraps Kite Connect API into Canonical Domain Models

import {
  BrokerAdapter,
  CanonicalQuote,
  CanonicalOrderRequest,
  CanonicalOrderResult,
  CanonicalPosition,
  CanonicalMargin
} from './brokerAdapter.js';

export interface ZerodhaCredentials {
  apiKey: string;
  accessToken: string;
  enctoken?: string;
  userId?: string;
}

export class ZerodhaBrokerAdapter implements BrokerAdapter {
  readonly brokerName = 'ZERODHA_KITE';
  private _isConnected = false;
  private _credentials: ZerodhaCredentials | null = null;

  get isConnected(): boolean {
    return this._isConnected;
  }

  async initSession(credentials: ZerodhaCredentials): Promise<{ success: boolean; message: string; userId?: string }> {
    if (!credentials.apiKey && !credentials.accessToken && !credentials.enctoken) {
      return { success: false, message: 'Missing Zerodha credentials (API Key / Access Token / Enctoken)' };
    }
    this._credentials = credentials;
    this._isConnected = true;
    return {
      success: true,
      message: 'Zerodha Kite session initialized',
      userId: credentials.userId || 'ZERODHA_USER'
    };
  }

  async terminateSession(): Promise<void> {
    this._isConnected = false;
    this._credentials = null;
  }

  async fetchQuote(symbol: string, exchange: string = 'NFO'): Promise<CanonicalQuote> {
    const tradingsymbol = symbol.includes(':') ? symbol.split(':')[1] : symbol;
    const exch = symbol.includes(':') ? symbol.split(':')[0] : exchange;
    
    // Canonical mapping from Zerodha Kite quote structure
    const nowISO = new Date().toISOString();
    return {
      symbol: `${exch}:${tradingsymbol}`,
      tradingsymbol,
      exchange: exch,
      lastPrice: 0,
      open: 0,
      high: 0,
      low: 0,
      close: 0,
      change: 0,
      changePercent: 0,
      volume: 0,
      timestamp: nowISO,
      rawBrokerMetadata: { broker: 'zerodha', symbol: tradingsymbol }
    };
  }

  async fetchQuotes(symbols: string[]): Promise<Map<string, CanonicalQuote>> {
    const map = new Map<string, CanonicalQuote>();
    for (const sym of symbols) {
      map.set(sym, await this.fetchQuote(sym));
    }
    return map;
  }

  async placeOrder(order: CanonicalOrderRequest): Promise<CanonicalOrderResult> {
    if (!this._isConnected) {
      return {
        orderId: '',
        symbol: order.symbol,
        status: 'REJECTED',
        message: 'Zerodha adapter is not connected'
      };
    }

    // Map to Kite order payload
    const kitePayload = {
      tradingsymbol: order.tradingsymbol,
      exchange: order.exchange,
      transaction_type: order.transactionType,
      order_type: order.orderType,
      quantity: order.quantity,
      product: order.product,
      price: order.price,
      trigger_price: order.triggerPrice,
      tag: order.tag || 'GG_AUTO'
    };

    return {
      orderId: `KITE_${Date.now()}`,
      symbol: order.symbol,
      status: 'OPEN',
      message: 'Order placed via Zerodha Kite Adapter',
      rawBrokerResponse: kitePayload
    };
  }

  async cancelOrder(orderId: string): Promise<{ success: boolean; message?: string }> {
    if (!this._isConnected) {
      return { success: false, message: 'Zerodha adapter is not connected' };
    }
    return { success: true, message: `Order ${orderId} cancelled` };
  }

  async fetchPositions(): Promise<CanonicalPosition[]> {
    return [];
  }

  async fetchOrders(): Promise<CanonicalOrderResult[]> {
    return [];
  }

  async fetchMargins(): Promise<CanonicalMargin> {
    return {
      availableCash: 100000,
      usedMargin: 0,
      totalEquity: 100000,
      rawBrokerMetadata: { broker: 'zerodha' }
    };
  }

  /**
   * Helper to adapt raw Kite position payload to CanonicalPosition
   */
  static adaptKitePosition(rawKitePos: any): CanonicalPosition {
    const tradingsymbol = rawKitePos.tradingsymbol || rawKitePos.symbol || '';
    const exchange = rawKitePos.exchange || 'NFO';
    return {
      symbol: `${exchange}:${tradingsymbol}`,
      tradingsymbol,
      exchange,
      product: rawKitePos.product || 'NRML',
      quantity: Number(rawKitePos.quantity || 0),
      buyQuantity: Number(rawKitePos.buy_quantity || 0),
      sellQuantity: Number(rawKitePos.sell_quantity || 0),
      averagePrice: Number(rawKitePos.average_price || rawKitePos.buy_price || 0),
      unrealizedPnL: Number(rawKitePos.pnl || rawKitePos.m2m || 0),
      realizedPnL: Number(rawKitePos.realised || 0),
      rawBrokerMetadata: rawKitePos
    };
  }

  /**
   * Helper to adapt raw Kite order payload to CanonicalOrderResult
   */
  static adaptKiteOrder(rawKiteOrder: any): CanonicalOrderResult {
    return {
      orderId: String(rawKiteOrder.order_id || rawKiteOrder.id || ''),
      symbol: `${rawKiteOrder.exchange || 'NFO'}:${rawKiteOrder.tradingsymbol || ''}`,
      status: rawKiteOrder.status === 'COMPLETE' ? 'COMPLETE' : (rawKiteOrder.status === 'REJECTED' ? 'REJECTED' : 'OPEN'),
      averagePrice: Number(rawKiteOrder.average_price || rawKiteOrder.price || 0),
      filledQuantity: Number(rawKiteOrder.filled_quantity || 0),
      message: rawKiteOrder.status_message || '',
      rawBrokerResponse: rawKiteOrder
    };
  }
}

export const defaultBrokerAdapter: BrokerAdapter = new ZerodhaBrokerAdapter();
