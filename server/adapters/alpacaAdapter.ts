// server/adapters/alpacaAdapter.ts
// MarineDrive Server-Side Alpaca Broker Adapter
// Handles Alpaca REST API proxying, paper/live routing and WebSocket market data streams

export interface AlpacaServerConfig {
  apiKey: string;
  apiSecret: string;
  isPaper: boolean;
}

export class AlpacaServerAdapter {
  private apiKey: string;
  private apiSecret: string;
  private baseUrl: string;
  private dataUrl: string;

  constructor(config?: Partial<AlpacaServerConfig>) {
    this.apiKey = config?.apiKey || process.env.ALPACA_API_KEY || '';
    this.apiSecret = config?.apiSecret || process.env.ALPACA_API_SECRET || '';
    const isPaper = config?.isPaper !== false && process.env.ALPACA_ENV !== 'LIVE';
    this.baseUrl = isPaper ? 'https://paper-api.alpaca.markets' : 'https://api.alpaca.markets';
    this.dataUrl = 'https://data.alpaca.markets';
  }

  getHeaders(): Record<string, string> {
    return {
      'APCA-API-KEY-ID': this.apiKey,
      'APCA-API-SECRET-KEY': this.apiSecret,
      'Accept': 'application/json',
      'Content-Type': 'application/json'
    };
  }

  async getAccount(): Promise<any> {
    const res = await fetch(`${this.baseUrl}/v2/account`, { headers: this.getHeaders() });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || `Failed to fetch account: HTTP ${res.status}`);
    }
    return res.json();
  }

  async getPositions(): Promise<any[]> {
    const res = await fetch(`${this.baseUrl}/v2/positions`, { headers: this.getHeaders() });
    if (!res.ok) throw new Error(`Failed to fetch positions: HTTP ${res.status}`);
    return res.json();
  }

  async getOrders(status: string = 'all', limit: number = 50): Promise<any[]> {
    const res = await fetch(`${this.baseUrl}/v2/orders?status=${status}&limit=${limit}`, { headers: this.getHeaders() });
    if (!res.ok) throw new Error(`Failed to fetch orders: HTTP ${res.status}`);
    return res.json();
  }

  async placeOrder(order: {
    symbol: string;
    qty: number | string;
    side: 'buy' | 'sell';
    type: 'market' | 'limit' | 'stop' | 'stop_limit';
    time_in_force?: string;
    limit_price?: number | string;
    stop_price?: number | string;
  }): Promise<any> {
    const payload: Record<string, any> = {
      symbol: order.symbol,
      qty: String(order.qty),
      side: order.side,
      type: order.type,
      time_in_force: order.time_in_force || 'day'
    };
    if (order.limit_price) payload.limit_price = String(order.limit_price);
    if (order.stop_price) payload.stop_price = String(order.stop_price);

    const res = await fetch(`${this.baseUrl}/v2/orders`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify(payload)
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || `Order placement rejected: HTTP ${res.status}`);
    }
    return res.json();
  }

  async cancelOrder(orderId: string): Promise<boolean> {
    const res = await fetch(`${this.baseUrl}/v2/orders/${orderId}`, {
      method: 'DELETE',
      headers: this.getHeaders()
    });
    return res.ok;
  }

  async getStockSnapshot(symbol: string): Promise<any> {
    const res = await fetch(`${this.dataUrl}/v2/stocks/${encodeURIComponent(symbol)}/snapshot`, {
      headers: this.getHeaders()
    });
    if (!res.ok) throw new Error(`Failed to fetch snapshot for ${symbol}: HTTP ${res.status}`);
    return res.json();
  }

  async getStockSnapshots(symbols: string[]): Promise<Record<string, any>> {
    if (symbols.length === 0) return {};
    const syms = encodeURIComponent(symbols.join(','));
    const res = await fetch(`${this.dataUrl}/v2/stocks/snapshots?symbols=${syms}`, {
      headers: this.getHeaders()
    });
    if (!res.ok) throw new Error(`Failed to fetch snapshots: HTTP ${res.status}`);
    return res.json();
  }
}
