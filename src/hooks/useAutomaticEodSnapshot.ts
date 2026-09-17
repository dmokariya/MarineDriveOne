import { useEffect, useRef } from 'react';
import { getTerminalAuthHeaders } from '../utils/authSession';
import { isUsTradingDay } from '../utils/usTradingCalendar';

export const EOD_COMPLETION_KEY = 'marinedrive_eod_snapshot_completed';

export function getEtSessionClock(date = new Date()): { sessionDate: string; weekday: string; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
    weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value || '';
  return {
    sessionDate: `${value('year')}-${value('month')}-${value('day')}`,
    weekday: value('weekday'),
    minutes: Number(value('hour')) * 60 + Number(value('minute'))
  };
}

export function isAutomaticEodDue(date = new Date(), completedSession?: string | null): boolean {
  const clock = getEtSessionClock(date);
  // US regular session closes 16:00 ET; trigger only on actual US trading days
  // (weekends + US market holidays excluded) so a holiday never emits a snapshot.
  return isUsTradingDay(clock.sessionDate) && clock.minutes >= 16 * 60 && completedSession !== clock.sessionDate;
}

export function markEodCompletedForSession(sessionDate: string): void {
  try {
    localStorage.setItem(EOD_COMPLETION_KEY, sessionDate);
  } catch (err) {
    console.warn('[EOD Snapshot] Failed to write completion marker:', err);
  }
}

export function getEodCompletedSession(): string | null {
  try {
    return localStorage.getItem(EOD_COMPLETION_KEY);
  } catch {
    return null;
  }
}

export function useAutomaticEodSnapshot(enabled: boolean, onCompleted: () => void): void {
  const inFlightRef = useRef(false);
  const onCompletedRef = useRef(onCompleted);
  onCompletedRef.current = onCompleted;

  useEffect(() => {
    if (!enabled) return;
    const attemptSnapshot = async () => {
      const clock = getEtSessionClock(new Date());
      if (inFlightRef.current || !isAutomaticEodDue(new Date(), getEodCompletedSession())) return;
      inFlightRef.current = true;
      try {
        const response = await fetch('/api/trade-evidence/eod-snapshot', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...getTerminalAuthHeaders() },
          body: JSON.stringify({ customDate: clock.sessionDate })
        });
        if (!response.ok) return;
        markEodCompletedForSession(clock.sessionDate);
        onCompletedRef.current();
      } catch (e) {
        console.warn('[EOD Snapshot] Error triggering automatic EOD snapshot:', e);
      } finally {
        inFlightRef.current = false;
      }
    };
    void attemptSnapshot();
    const intervalId = window.setInterval(() => void attemptSnapshot(), 60_000);
    return () => window.clearInterval(intervalId);
  }, [enabled]);
}
