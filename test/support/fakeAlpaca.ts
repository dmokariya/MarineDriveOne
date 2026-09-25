// test/support/fakeAlpaca.ts
// Deterministic in-memory Alpaca stand-in shared by the server LIVE behavioral
// suites. It models the properties the server management code actually depends
// on: signed positions, immediate market fills that reduce the signed position,
// an over-sized reduce-only exit that can never flip the position, terminal
// order states, working-order visibility, and injectable loss/timeout/rejection.
// No network, no real orders.

export type FakeOrder = {
  id: string;
  client_order_id: string;
  symbol: string;
  qty: number | string;
  side: 'buy' | 'sell';
  status: string;
  type?: string;
  order_class?: string;
};

interface FakeAlpacaOptions {
  /** Broker positions as signed quantities (negative = short). */
  positions?: Record<string, number>;
  lastPrice?: number;
  /** 'none' | 'reject' */
  placeBehavior?: 'none' | 'reject';
  /** Throw a timeout AFTER the provider stored the order (lost response). */
  loseResponseOnce?: boolean;
  /** Throw a timeout BEFORE the provider stored the order. */
  timeoutBeforeAcceptOnce?: boolean;
  /** Make getOrders() fail (a read-back failure during cancel/replace). */
  failOpenOrdersOnce?: boolean;
}

export class FakeAlpaca {
  public orders = new Map<string, FakeOrder>();
  public byId = new Map<string, FakeOrder>();
  public positions: Record<string, number>;
  public lastPrice: number;
  public placeBehavior: 'none' | 'reject';
  public loseResponseOnce: boolean;
  public timeoutBeforeAcceptOnce: boolean;
  public failOpenOrdersOnce: boolean;
  public placeCalls = 0;
  public cancelCalls: string[] = [];
  public positionReads = 0;
  private seq = 0;
  isPaper = false;
  dataFeed = 'IEX';
  hasCredentials() { return true; }

  constructor(o: FakeAlpacaOptions = {}) {
    this.positions = { ...(o.positions ?? {}) };
    this.lastPrice = o.lastPrice ?? 100;
    this.placeBehavior = o.placeBehavior ?? 'none';
    this.loseResponseOnce = !!o.loseResponseOnce;
    this.timeoutBeforeAcceptOnce = !!o.timeoutBeforeAcceptOnce;
    this.failOpenOrdersOnce = !!o.failOpenOrdersOnce;
  }

  async placeOrder(order: any): Promise<FakeOrder> {
    this.placeCalls += 1;
    const cid = String(order.client_order_id || `auto-${this.seq}`);
    if (this.orders.has(cid)) throw new Error(`client_order_id ${cid} is not unique`);
    if (this.timeoutBeforeAcceptOnce) {
      this.timeoutBeforeAcceptOnce = false;
      throw new Error('network timeout before acceptance');
    }
    if (this.placeBehavior === 'reject') throw new Error('Order placement rejected: HTTP 422 insufficient buying power');
    const rec: FakeOrder = {
      id: `ord-${++this.seq}`,
      client_order_id: cid,
      symbol: String(order.symbol).toUpperCase(),
      qty: order.qty,
      side: order.side,
      status: 'accepted',
      type: order.type,
      order_class: order.order_class
    };
    this.orders.set(cid, rec);
    this.byId.set(rec.id, rec);
    // A market order fills immediately against the signed broker position. This is
    // what makes "already flat" observable, so idempotency can be proven honestly.
    if ((order.type ?? 'market') === 'market') {
      const fillQty = Math.abs(Number(order.qty));
      const current = this.positions[rec.symbol] ?? 0;
      const signed = (order.side === 'buy' ? 1 : -1) * fillQty;
      const nextQty = current + signed;
      // An over-sized reduce-only exit can never flip the position at the broker.
      this.positions[rec.symbol] = current !== 0 && Math.sign(nextQty) !== Math.sign(current) ? 0 : nextQty;
      if (this.positions[rec.symbol] === 0) delete this.positions[rec.symbol];
      rec.status = 'filled';
    }
    if (this.loseResponseOnce) {
      this.loseResponseOnce = false;
      throw new Error('network timeout after the provider accepted the order');
    }
    return rec;
  }

  async getOrderByClientOrderId(cid: string): Promise<FakeOrder | null> {
    return this.orders.get(cid) ?? null;
  }

  async cancelOrder(orderId: string): Promise<boolean> {
    this.cancelCalls.push(orderId);
    const o = this.byId.get(orderId);
    if (!o) return false; // already terminal / unknown
    if (['canceled', 'expired', 'filled', 'rejected'].includes(o.status)) return false;
    o.status = 'canceled';
    return true;
  }

  async getOrders(status = 'all', limit = 50): Promise<FakeOrder[]> {
    if (this.failOpenOrdersOnce) {
      this.failOpenOrdersOnce = false;
      throw new Error('open orders unavailable');
    }
    const all = [...this.orders.values()];
    return (status === 'open' ? all.filter((o) => !['canceled', 'expired', 'filled', 'rejected'].includes(o.status)) : all).slice(0, limit);
  }

  async getPositions(): Promise<any[]> {
    this.positionReads += 1;
    return Object.entries(this.positions)
      .filter(([, qty]) => qty !== 0)
      .map(([symbol, qty]) => ({ symbol, qty: String(qty), side: qty > 0 ? 'long' : 'short' }));
  }

  async getStockSnapshots(symbols: string[]): Promise<Record<string, any>> {
    const nowIso = new Date().toISOString();
    const out: Record<string, any> = {};
    for (const s of symbols) {
      out[s.toUpperCase()] = {
        symbol: s,
        latestTrade: { p: this.lastPrice, t: nowIso, x: 'C' },
        latestQuote: { ap: this.lastPrice + 0.05, bp: this.lastPrice - 0.05, t: nowIso, ax: 'C' },
        prevDailyBar: { c: this.lastPrice, t: nowIso }
      };
    }
    return out;
  }

  async getEntitlements(): Promise<any> { return { equity: true, options: true }; }

  async getOptionSnapshots(symbols: string[]): Promise<Record<string, any>> {
    const nowIso = new Date().toISOString();
    const out: Record<string, any> = {};
    for (const s of symbols) {
      out[s.toUpperCase()] = {
        symbol: s,
        latestTrade: { p: this.lastPrice, t: nowIso, x: 'C' },
        latestQuote: { ap: this.lastPrice + 0.05, bp: this.lastPrice - 0.05, t: nowIso, ax: 'C' },
        dailyBar: { c: this.lastPrice, t: nowIso },
        prevDailyBar: { c: this.lastPrice, t: nowIso },
        greeks: { delta: 0.5, gamma: 0.1, theta: -0.05, vega: 0.1, rho: 0.01 }
      };
    }
    return out;
  }

  async getOpenInterest(symbols: string[]): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const s of symbols) out[s.toUpperCase()] = 1000;
    return out;
  }

  /** Working protection orders the broker still holds for a symbol. */
  workingProtection(symbol: string): FakeOrder[] {
    return [...this.orders.values()].filter(
      (o) => o.symbol === symbol.toUpperCase() && String(o.client_order_id).startsWith('md-oco-') && !['canceled', 'expired', 'filled', 'rejected'].includes(o.status)
    );
  }

  /**
   * Every market (exit/flatten) order the broker has seen for a symbol. Market
   * orders fill immediately in this fake, so "filled" still means exactly one
   * economic exit happened.
   */
  marketOrders(symbol: string): FakeOrder[] {
    return [...this.orders.values()].filter(
      (o) => o.symbol === symbol.toUpperCase() && !String(o.client_order_id).startsWith('md-oco-') && o.status !== 'canceled'
    );
  }

  workingMarkets(symbol: string): FakeOrder[] {
    return this.marketOrders(symbol);
  }
}

