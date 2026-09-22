import { collection, doc, getDocs, limit, orderBy, query, setDoc } from 'firebase/firestore';
import { db, ensureFirebaseAuth } from './firebase';
import { isClientQuotaTripped, isQuotaError, tripClientQuotaCircuitBreaker } from './firestoreDurableStore';

export interface RegressionErrorSummary {
  id: string;
  occurredAt: string;
  source: 'BROWSER' | 'SERVER' | 'API';
  severity: 'WARNING' | 'ERROR';
  message: string;
  route?: string;
  statusCode?: number;
}

const COLLECTION = 'regression_errors';
const MAX_RECORDS = 100;

function redact(value: unknown, maxLength: number): string | undefined {
  if (value === undefined || value === null) return undefined;
  return String(value)
    .replace(/Bearer\s+[^\s]+/gi, 'Bearer [REDACTED]')
    .replace(/(?:access[_-]?token|api[_-]?key|secret|password)["'=:\s]+[^\s,"'}]+/gi, '[REDACTED]')
    .slice(0, maxLength);
}

export function toSafeRegressionSummary(input: RegressionErrorSummary): RegressionErrorSummary {
  return {
    id: redact(input.id, 160) || `ERR_${Date.now()}`,
    occurredAt: input.occurredAt || new Date().toISOString(),
    source: input.source || 'SERVER',
    severity: input.severity || 'ERROR',
    message: redact(input.message, 500) || 'Unknown regression error',
    route: redact(input.route, 250),
    statusCode: Number(input.statusCode) || undefined
  };
}

async function errorCollection() {
  const user = await ensureFirebaseAuth();
  return collection(db, 'users', user.uid, COLLECTION);
}

export async function saveRegressionErrorSummary(input: RegressionErrorSummary): Promise<void> {
  if (isClientQuotaTripped()) return;
  try {
    const safe = toSafeRegressionSummary(input);
    const errors = await errorCollection();
    await setDoc(doc(errors, safe.id), safe, { merge: true });
  } catch (err: any) {
    if (isQuotaError(err)) {
      tripClientQuotaCircuitBreaker();
    }
  }
}

export async function loadDurableRegressionErrors(): Promise<RegressionErrorSummary[]> {
  if (isClientQuotaTripped()) return [];
  try {
    const errors = await errorCollection();
    const snapshot = await getDocs(query(errors, orderBy('occurredAt', 'desc'), limit(MAX_RECORDS)));
    return snapshot.docs.map((item) => item.data() as RegressionErrorSummary);
  } catch (err: any) {
    if (isQuotaError(err)) {
      tripClientQuotaCircuitBreaker();
    }
    return [];
  }
}

export async function mirrorMissingRegressionSummaries(inputs: RegressionErrorSummary[]): Promise<RegressionErrorSummary[]> {
  if (isClientQuotaTripped() || inputs.length === 0) return [];
  try {
    const durable = await loadDurableRegressionErrors();
    if (isClientQuotaTripped()) return durable;
    const existingIds = new Set(durable.map((error) => error.id));
    const missing = inputs.slice(0, MAX_RECORDS).filter((error) => error.id && !existingIds.has(error.id));
    for (const error of missing) {
      if (isClientQuotaTripped()) break;
      await saveRegressionErrorSummary(error);
    }
    return missing.length > 0 && !isClientQuotaTripped() ? await loadDurableRegressionErrors() : durable;
  } catch {
    return [];
  }
}
