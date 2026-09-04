import { useEffect, useRef } from 'react';
import { getTerminalAuthHeaders } from '../utils/authSession';

export const EOD_COMPLETION_KEY = 'marinedrive_eod_snapshot_completed';

export function getIstSessionClock(date = new Date()): { sessionDate: string; weekday: string; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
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
  const clock = getIstSessionClock(date);
  return !['Sat', 'Sun'].includes(clock.weekday) && clock.minutes >= 15 * 60 + 30 && completedSession !== clock.sessionDate;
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
      const clock = getIstSessionClock(new Date());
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
