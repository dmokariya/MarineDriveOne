// src/config/marketProfile.ts
// MarineDrive Market Profile Configuration
// Authoritative seam for US Equities & Options market characteristics

export interface MarketHours {
  open: string; // "09:30"
  close: string; // "16:00"
  preMarketOpen?: string; // "04:00"
  postMarketClose?: string; // "20:00"
}

export interface MarketProfile {
  name: string;
  country: string;
  currencySymbol: string;
  currencyCode: string;
  timezone: string;
  marketHours: MarketHours;
  defaultUniverse: string[];
  volatilityProxy: string;
  brokerName: string;
  defaultExchange: string;
  supportsFractional: boolean;
  standardLotSize: number; // 100 for US options, 1 for equities
}

export const US_MARKET_PROFILE: MarketProfile = {
  name: 'MarineDrive US Equities & Options',
  country: 'US',
  currencySymbol: '$',
  currencyCode: 'USD',
  timezone: 'America/New_York',
  marketHours: {
    open: '09:30',
    close: '16:00',
    preMarketOpen: '04:00',
    postMarketClose: '20:00'
  },
  defaultUniverse: ['SPY', 'QQQ', 'NVDA', 'AAPL', 'TSLA', 'MSFT', 'AMZN', 'IWM'],
  volatilityProxy: 'VIX',
  brokerName: 'Alpaca',
  defaultExchange: 'NASDAQ',
  supportsFractional: true,
  standardLotSize: 1
};

export const CURRENT_MARKET_PROFILE: MarketProfile = US_MARKET_PROFILE;

/**
 * Format currency with US Dollar formatting
 */
export function formatCurrency(amount: number, options?: { showCents?: boolean; compact?: boolean }): string {
  const showCents = options?.showCents !== false;
  if (options?.compact && Math.abs(amount) >= 1_000_000) {
    return `${CURRENT_MARKET_PROFILE.currencySymbol}${(amount / 1_000_000).toFixed(2)}M`;
  }
  if (options?.compact && Math.abs(amount) >= 1_000) {
    return `${CURRENT_MARKET_PROFILE.currencySymbol}${(amount / 1_000).toFixed(1)}k`;
  }
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: CURRENT_MARKET_PROFILE.currencyCode,
    minimumFractionDigits: showCents ? 2 : 0,
    maximumFractionDigits: showCents ? 2 : 0,
  }).format(amount);
}

/**
 * Format time in the market's local timezone (America/New_York)
 */
export function formatMarketTime(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: CURRENT_MARKET_PROFILE.timezone,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  }).format(date);
}

/**
 * Format date in the market's local timezone
 */
export function formatMarketDate(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: CURRENT_MARKET_PROFILE.timezone,
    month: 'short',
    day: '2-digit',
    year: 'numeric'
  }).format(date);
}

export interface MarketSessionInfo {
  isOpen: boolean;
  session: 'PRE_MARKET' | 'REGULAR' | 'POST_MARKET' | 'CLOSED';
  timeUntilOpenMinutes: number;
  timeUntilCloseMinutes: number;
  marketTimeStr: string;
  timezoneLabel: string;
}

/**
 * Computes current market session state for US markets
 */
export function getMarketSessionState(date: Date = new Date()): MarketSessionInfo {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: CURRENT_MARKET_PROFILE.timezone,
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
    weekday: 'short',
    hour12: false
  });
  
  const parts = formatter.formatToParts(date);
  const hour = parseInt(parts.find(p => p.type === 'hour')?.value || '0', 10);
  const minute = parseInt(parts.find(p => p.type === 'minute')?.value || '0', 10);
  const weekday = parts.find(p => p.type === 'weekday')?.value || '';
  
  const isWeekend = weekday === 'Sat' || weekday === 'Sun';
  const totalMinutes = hour * 60 + minute;
  const regularOpenMinutes = 9 * 60 + 30; // 09:30 = 570
  const regularCloseMinutes = 16 * 60; // 16:00 = 960
  const preOpenMinutes = 4 * 60; // 04:00 = 240
  const postCloseMinutes = 20 * 60; // 20:00 = 1200
  
  const timeStr = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')} ET`;

  if (isWeekend) {
    return {
      isOpen: false,
      session: 'CLOSED',
      timeUntilOpenMinutes: -1,
      timeUntilCloseMinutes: -1,
      marketTimeStr: timeStr,
      timezoneLabel: 'ET'
    };
  }

  if (totalMinutes >= regularOpenMinutes && totalMinutes < regularCloseMinutes) {
    return {
      isOpen: true,
      session: 'REGULAR',
      timeUntilOpenMinutes: 0,
      timeUntilCloseMinutes: regularCloseMinutes - totalMinutes,
      marketTimeStr: timeStr,
      timezoneLabel: 'ET'
    };
  } else if (totalMinutes >= preOpenMinutes && totalMinutes < regularOpenMinutes) {
    return {
      isOpen: false,
      session: 'PRE_MARKET',
      timeUntilOpenMinutes: regularOpenMinutes - totalMinutes,
      timeUntilCloseMinutes: -1,
      marketTimeStr: timeStr,
      timezoneLabel: 'ET'
    };
  } else if (totalMinutes >= regularCloseMinutes && totalMinutes < postCloseMinutes) {
    return {
      isOpen: false,
      session: 'POST_MARKET',
      timeUntilOpenMinutes: -1,
      timeUntilCloseMinutes: 0,
      marketTimeStr: timeStr,
      timezoneLabel: 'ET'
    };
  } else {
    return {
      isOpen: false,
      session: 'CLOSED',
      timeUntilOpenMinutes: -1,
      timeUntilCloseMinutes: -1,
      marketTimeStr: timeStr,
      timezoneLabel: 'ET'
    };
  }
}
