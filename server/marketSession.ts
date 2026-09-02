export interface ISTMarketSession {
  isOpen: boolean;
  state: 'OPEN' | 'PREOPEN' | 'CLOSING' | 'CLOSED';
  timeFormatted: string;
  reason: string;
}

export function getISTMarketSession(now = new Date()): ISTMarketSession {
  const istString = now.toLocaleTimeString('en-US', {
    timeZone: 'Asia/Kolkata',
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
  const [hStr, mStr] = istString.split(':');
  const timeNum = parseInt(hStr, 10) * 100 + parseInt(mStr, 10);
  const istDayStr = now.toLocaleDateString('en-US', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short'
  });

  if (istDayStr === 'Sat' || istDayStr === 'Sun') {
    return {
      isOpen: false,
      state: 'CLOSED',
      timeFormatted: `${istString} IST (${istDayStr})`,
      reason: 'Exchange Closed for Weekend'
    };
  }
  if (timeNum >= 900 && timeNum < 915) {
    return { isOpen: false, state: 'PREOPEN', timeFormatted: `${istString} IST`, reason: 'Pre-Open Discovery Session (09:00 - 09:15 IST)' };
  }
  if (timeNum >= 915 && timeNum < 1515) {
    return { isOpen: true, state: 'OPEN', timeFormatted: `${istString} IST`, reason: 'Regular Trading Session Active' };
  }
  if (timeNum >= 1515 && timeNum < 1530) {
    return { isOpen: false, state: 'CLOSING', timeFormatted: `${istString} IST`, reason: 'Closing & MIS Auto-Squareoff Session (15:15 - 15:30 IST)' };
  }
  return { isOpen: false, state: 'CLOSED', timeFormatted: `${istString} IST`, reason: 'Market Closed (After-Market Hours)' };
}
