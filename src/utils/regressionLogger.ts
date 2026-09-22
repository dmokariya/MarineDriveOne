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

function isIgnorableNoise(msg: string): boolean {
  return (
    msg.includes('WebSocket closed without opened') ||
    msg.includes('failed to connect to websocket') ||
    msg.includes('concurrent rendering') ||
    msg.includes('Quota limit exceeded') ||
    msg.includes('resource-exhausted') ||
    msg.includes('Free daily write units') ||
    msg.includes('firestore.googleapis.com') ||
    msg.includes('@firebase/firestore') ||
    msg.includes('Using maximum backoff delay')
  );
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
    if (body?.error?.id && !isIgnorableNoise(body.error.message || '')) {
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
  if (isIgnorableNoise(error.message || '')) return;
  if (!(await send(error))) queuePending(error);
}

export async function flushPendingRegressionErrors(): Promise<void> {
  if (!isSessionAuthenticated()) return;
  const pending = readPending().filter(e => !isIgnorableNoise(e.message || ''));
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
    const msg = event.message || 'Uncaught browser error';
    // Filter benign platform noise and quota errors
    if (isIgnorableNoise(msg)) return;
    void reportRegressionError({
      source: 'BROWSER',
      severity: 'ERROR',
      message: msg,
      context: `${event.filename || 'unknown'}:${event.lineno || 0}:${event.colno || 0}\n${event.error?.stack || ''}`
    });
  };
  const onRejection = (event: PromiseRejectionEvent) => {
    const reason = event.reason;
    const msg = reason?.message || String(reason || 'Unhandled promise rejection');
    // Filter benign platform noise and quota errors
    if (isIgnorableNoise(msg)) return;
    void reportRegressionError({
      source: 'BROWSER',
      severity: 'ERROR',
      message: msg,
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
