import { getTerminalAuthHeaders, isSessionAuthenticated } from './authSession';

const PENDING_KEY = 'marinedrive_pending_regression_errors';
let installed = false;

interface ClientRegressionError {
  source: 'BROWSER' | 'API';
  severity: 'WARNING' | 'ERROR';
  message: string;
  context?: string;
  route?: string;
  statusCode?: number;
}

function readPending(): ClientRegressionError[] {
  try { return JSON.parse(localStorage.getItem(PENDING_KEY) || '[]'); } catch { return []; }
}

function queuePending(error: ClientRegressionError): void {
  const pending = [...readPending(), error].slice(-50);
  localStorage.setItem(PENDING_KEY, JSON.stringify(pending));
}

async function send(error: ClientRegressionError): Promise<boolean> {
  if (!isSessionAuthenticated()) return false;
  try {
    const response = await fetch('/api/server/regression-errors', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getTerminalAuthHeaders() },
      body: JSON.stringify(error)
    });
    if (!response.ok) return false;
    const body = await response.json().catch(() => null);
    if (body?.error?.id) {
      import('../services/firestoreRegressionStore')
        .then(({ saveRegressionErrorSummary }) => saveRegressionErrorSummary(body.error))
        .catch(() => undefined);
    }
    return true;
  } catch {
    return false;
  }
}

export async function reportRegressionError(error: ClientRegressionError): Promise<void> {
  if (!(await send(error))) queuePending(error);
}

export async function flushPendingRegressionErrors(): Promise<void> {
  if (!isSessionAuthenticated()) return;
  const pending = readPending();
  const unsent: ClientRegressionError[] = [];
  for (const error of pending) {
    if (!(await send(error))) unsent.push(error);
  }
  localStorage.setItem(PENDING_KEY, JSON.stringify(unsent.slice(-50)));
}

export function installGlobalRegressionCapture(): () => void {
  if (installed || typeof window === 'undefined') return () => {};
  installed = true;
  const onError = (event: ErrorEvent) => {
    void reportRegressionError({
      source: 'BROWSER',
      severity: 'ERROR',
      message: event.message || 'Uncaught browser error',
      context: `${event.filename || 'unknown'}:${event.lineno || 0}:${event.colno || 0}\n${event.error?.stack || ''}`
    });
  };
  const onRejection = (event: PromiseRejectionEvent) => {
    const reason = event.reason;
    void reportRegressionError({
      source: 'BROWSER',
      severity: 'ERROR',
      message: reason?.message || String(reason || 'Unhandled promise rejection'),
      context: reason?.stack
    });
  };
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);
  void flushPendingRegressionErrors();
  return () => {
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
    installed = false;
  };
}
