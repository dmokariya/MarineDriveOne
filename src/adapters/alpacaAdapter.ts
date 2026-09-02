// src/adapters/alpacaAdapter.ts
// MarineDrive Alpaca Broker Adapter
// Canonical broker adapter mapping Alpaca Paper/Live API into MarineDrive unified domain shapes

import {
  BrokerAdapter,
  CanonicalQuote,
  CanonicalOrderRequest,
  CanonicalOrderResult,
  CanonicalPosition,
  CanonicalMargin
} from './brokerAdapter';
import {
  AlpacaCredentials,
  AlpacaAccount,
  AlpacaOrderResponse,
  AlpacaPosition
} from '../types/alpaca';

export class AlpacaBrokerAdapter implements BrokerAdapter {
  readonly brokerName = 'Alpaca';
  private _isConnected = false;
  private _credentials: AlpacaCredentials | null = null;
  private _baseUrl = 'https://paper-api.alpaca.markets';
  private _dataUrl = 'https://data.alpaca.markets';

  get isConnected(): boolean {
    return this._isConnected;
  }

  async initSession(credentials: Record<string, any>): Promise<{ success: boolean; message: string; userId?: string }> {
    try {
      const apiKey = (credentials.apiKey || credentials.api_key || '').trim();
      const apiSecret = (credentials.apiSecret || credentials.api_secret || '').trim();
      const env = (credentials.environment || 'PAPER').toUpperCase();

      if (!apiKey || !apiSecret) {
        return { success: false, message: 'Alpaca API Key and Secret Key are required.' };
      }

      this._baseUrl = env === 'LIVE' 
        ? 'https://api.alpaca.markets' 
        : 'https://paper-api.alpaca.markets';
      this._dataUrl = 'https://data.alpaca.markets';

      this._credentials = {
        apiKey,
        apiSecret,
        environment: env === 'LIVE' ? 'LIVE' : 'PAPER',
        baseUrl: this._baseUrl,
        dataUrl: this._dataUrl
      };

      // Validate credentials by fetching account profile
      const response = await fetch(`${this._baseUrl}/v2/account`, {
        headers: {
          'APCA-API-KEY-ID': apiKey,
          'APCA-API-SECRET-KEY': apiSecret,
          'Accept': 'application/json'
        }
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        return { 
          success: false, 
          message: errorData.message || `Alpaca authentication failed (HTTP ${response.status})` 
        };
      }

      const account: AlpacaAccount = await response.json();
      this._isConnected = true;

      return {
        success: true,
        message: `Connected to Alpaca ${this._credentials.environment} Account (${account.account_number})`,
        userId: account.id
      };
    } catch (err: any) {
      this._isConnected = false;
      return {
        success: false,
        message: `Alpaca connection error: ${err?.message || 'Network error'}`
      };
    }
  }

  async terminateSession(): Promise<void> {
    this._isConnected = false;
    this._credentials = null;
  }

  private getAuthHeaders(): Record<string, string> {
    if (!this._credentials) {
      throw new Error('Alpaca adapter is not authenticated. Please initialize session.');
    }
    return {
      'APCA-API-KEY-ID': this._credentials.apiKey,
      'APCA-API-SECRET-KEY': this._credentials.apiSecret,
      'Accept': 'application/json',
      'Content-Type': 'application/json'
    };
  }

  async fetchQuote(symbol: string, _exchange?: string): Promise<CanonicalQuote> {
    try {
      const headers = this.getAuthHeaders();
      const res = await fetch(`${this._dataUrl}/v2/stocks/${encodeURIComponent(symbol)}/snapshot`, { headers });
      if (!res.ok) {
        throw new Error(`Failed to fetch quote for ${symbol} (HTTP ${res.status})`);
      }
      const data = await res.json();
      const latestTrade = data.latestTrade || {};
      const latestQuote = data.latestQuote || {};
      const dailyBar = data.dailyBar || {};
      const prevDailyBar = data.prevDailyBar || {};

      const lastPrice = latestTrade.p || latestQuote.ap || dailyBar.c || 0;
      const prevClose = prevDailyBar.c || dailyBar.o || lastPrice;
      const change = lastPrice - prevClose;
      const changePercent = prevClose > 0 ? (change / prevClose) * 100 : 0;

      return {
        symbol,
        tradingsymbol: symbol,
        exchange: 'NASDAQ',
        lastPrice,
        open: dailyBar.o || lastPrice,
        high: dailyBar.h || lastPrice,
        low: dailyBar.l || lastPrice,
        close: prevClose,
        change,
        changePercent,
        volume: dailyBar.v || 0,
        timestamp: latestTrade.t || new Date().toISOString(),
        bidDepth: latestQuote.bp ? [{ price: latestQuote.bp, quantity: latestQuote.bs || 100, orders: 1 }] : [],
        askDepth: latestQuote.ap ? [{ price: latestQuote.ap, quantity: latestQuote.as || 100, orders: 1 }] : [],
        rawBrokerMetadata: data
      };
    } catch (err: any) {
      // Fallback quote if API call fails
      return {
        symbol,
        tradingsymbol: symbol,
        exchange: 'NASDAQ',
        lastPrice: 0,
        open: 0,
        high: 0,
        low: 0,
        close: 0,
        change: 0,
        changePercent: 0,
        volume: 0,
        timestamp: new Date().toISOString()
      };
    }
  }

  async fetchQuotes(symbols: string[]): Promise<Map<string, CanonicalQuote>> {
    const results = new Map<string, CanonicalQuote>();
    if (symbols.length === 0) return results;

    try {
      const headers = this.getAuthHeaders();
      const symbolsParam = encodeURIComponent(symbols.join(','));
      const res = await fetch(`${this._dataUrl}/v2/stocks/snapshots?symbols=${symbolsParam}`, { headers });
      
      if (res.ok) {
        const snapshots = await res.json();
        for (const [sym, data] of Object.entries<any>(snapshots)) {
          const latestTrade = data.latestTrade || {};
          const latestQuote = data.latestQuote || {};
          const dailyBar = data.dailyBar || {};
          const prevDailyBar = data.prevDailyBar || {};

          const lastPrice = latestTrade.p || latestQuote.ap || dailyBar.c || 0;
          const prevClose = prevDailyBar.c || dailyBar.o || lastPrice;
          const change = lastPrice - prevClose;
          const changePercent = prevClose > 0 ? (change / prevClose) * 100 : 0;

          results.set(sym, {
            symbol: sym,
            tradingsymbol: sym,
            exchange: 'NASDAQ',
            lastPrice,
            open: dailyBar.o || lastPrice,
            high: dailyBar.h || lastPrice,
            low: dailyBar.l || lastPrice,
            close: prevClose,
            change,
            changePercent,
            volume: dailyBar.v || 0,
            timestamp: latestTrade.t || new Date().toISOString(),
            bidDepth: latestQuote.bp ? [{ price: latestQuote.bp, quantity: latestQuote.bs || 100, orders: 1 }] : [],
            askDepth: latestQuote.ap ? [{ price: latestQuote.ap, quantity: latestQuote.as || 100, orders: 1 }] : [],
            rawBrokerMetadata: data
          });
        }
      }
    } catch {
      // Fallback
    }

    return results;
  }

  async placeOrder(order: CanonicalOrderRequest): Promise<CanonicalOrderResult> {
    try {
      const headers = this.getAuthHeaders();
      const side = order.transactionType.toLowerCase();
      let type: string = 'market';
      if (order.orderType === 'LIMIT') type = 'limit';
      if (order.orderType === 'SL') type = 'stop_limit';

      const payload: Record<string, any> = {
        symbol: order.symbol,
        qty: order.quantity.toString(),
        side,
        type,
        time_in_force: 'day'
      };

      if (order.price && (type === 'limit' || type === 'stop_limit')) {
        payload.limit_price = order.price.toString();
      }
      if (order.triggerPrice && type === 'stop_limit') {
        payload.stop_price = order.triggerPrice.toString();
      }

      const res = await fetch(`${this._baseUrl}/v2/orders`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload)
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        return {
          orderId: '',
          symbol: order.symbol,
          status: 'REJECTED',
          message: err.message || `Order rejected (HTTP ${res.status})`
        };
      }

      const orderResp: AlpacaOrderResponse = await res.json();
      return {
        orderId: orderResp.id,
        symbol: orderResp.symbol,
        status: orderResp.status === 'filled' ? 'COMPLETE' : 'OPEN',
        averagePrice: orderResp.filled_avg_price ? parseFloat(orderResp.filled_avg_price) : undefined,
        filledQuantity: orderResp.filled_qty ? parseFloat(orderResp.filled_qty) : 0,
        rawBrokerResponse: orderResp
      };
    } catch (err: any) {
      return {
        orderId: '',
        symbol: order.symbol,
        status: 'REJECTED',
        message: err?.message || 'Failed to dispatch order to Alpaca'
      };
    }
  }

  async cancelOrder(orderId: string): Promise<{ success: boolean; message?: string }> {
    try {
      const headers = this.getAuthHeaders();
      const res = await fetch(`${this._baseUrl}/v2/orders/${orderId}`, {
        method: 'DELETE',
        headers
      });
      return { success: res.ok, message: res.ok ? 'Order cancelled' : `Cancel failed (HTTP ${res.status})` };
    } catch (err: any) {
      return { success: false, message: err?.message || 'Network error' };
    }
  }

  async fetchPositions(): Promise<CanonicalPosition[]> {
    try {
      const headers = this.getAuthHeaders();
      const res = await fetch(`${this._baseUrl}/v2/positions`, { headers });
      if (!res.ok) return [];
      const positions: AlpacaPosition[] = await res.json();
      return positions.map(pos => ({
        symbol: pos.symbol,
        tradingsymbol: pos.symbol,
        exchange: pos.exchange || 'NASDAQ',
        product: 'CNC',
        quantity: parseFloat(pos.qty),
        buyQuantity: pos.side === 'long' ? parseFloat(pos.qty) : 0,
        sellQuantity: pos.side === 'short' ? parseFloat(pos.qty) : 0,
        averagePrice: parseFloat(pos.avg_entry_price),
        unrealizedPnL: parseFloat(pos.unrealized_pl),
        rawBrokerMetadata: pos
      }));
    } catch {
      return [];
    }
  }

  async fetchOrders(): Promise<CanonicalOrderResult[]> {
    try {
      const headers = this.getAuthHeaders();
      const res = await fetch(`${this._baseUrl}/v2/orders?status=all&limit=50`, { headers });
      if (!res.ok) return [];
      const orders: AlpacaOrderResponse[] = await res.json();
      return orders.map(ord => ({
        orderId: ord.id,
        symbol: ord.symbol,
        status: ord.status === 'filled' ? 'COMPLETE' : ord.status === 'canceled' ? 'CANCELLED' : 'OPEN',
        averagePrice: ord.filled_avg_price ? parseFloat(ord.filled_avg_price) : undefined,
        filledQuantity: ord.filled_qty ? parseFloat(ord.filled_qty) : 0,
        rawBrokerResponse: ord
      }));
    } catch {
      return [];
    }
  }

  async fetchMargins(): Promise<CanonicalMargin> {
    try {
      const headers = this.getAuthHeaders();
      const res = await fetch(`${this._baseUrl}/v2/account`, { headers });
      if (!res.ok) throw new Error('Account fetch failed');
      const acct: AlpacaAccount = await res.json();
      return {
        availableCash: parseFloat(acct.cash || '0'),
        usedMargin: parseFloat(acct.maintenance_margin || '0'),
        totalEquity: parseFloat(acct.equity || acct.portfolio_value || '0'),
        rawBrokerMetadata: acct
      };
    } catch {
      return {
        availableCash: 0,
        usedMargin: 0,
        totalEquity: 0
      };
    }
  }
}
