import fs from 'node:fs';
import path from 'node:path';

export type RegressionErrorSource = 'BROWSER' | 'SERVER' | 'API';

export interface RegressionErrorRecord {
  id: string;
  occurredAt: string;
  source: RegressionErrorSource;
  severity: 'WARNING' | 'ERROR';
  message: string;
  context?: string;
  route?: string;
  statusCode?: number;
  userAgent?: string;
}

const DATA_DIR = (process.env.MARINEDRIVE_DATA_DIR || process.env.GOLDENGATE_DATA_DIR || path.join(process.cwd(), 'data'));
const REGRESSION_FILE = path.join(DATA_DIR, 'regression_errors.jsonl');
const MAX_FIELD_LENGTH = 2000;
const MAX_RECORDS_RETURNED = 500;

function clean(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  return String(value)
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/access[_-]?token["'=:\s]+[^\s,"'}]+/gi, 'access_token=[REDACTED]')
    .slice(0, MAX_FIELD_LENGTH);
}

export function recordRegressionError(input: Partial<RegressionErrorRecord> & { message: unknown }): RegressionErrorRecord {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const record: RegressionErrorRecord = {
    id: input.id || `ERR_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    occurredAt: input.occurredAt || new Date().toISOString(),
    source: input.source || 'SERVER',
    severity: input.severity || 'ERROR',
    message: clean(input.message) || 'Unknown regression error',
    context: clean(input.context),
    route: clean(input.route),
    statusCode: Number(input.statusCode) || undefined,
    userAgent: clean(input.userAgent)
  };
  fs.appendFileSync(REGRESSION_FILE, `${JSON.stringify(record)}\n`, 'utf8');
  return record;
}

export function getRegressionErrors(limit = 100): RegressionErrorRecord[] {
  if (!fs.existsSync(REGRESSION_FILE)) return [];
  const safeLimit = Math.min(Math.max(1, Math.floor(limit)), MAX_RECORDS_RETURNED);
  return fs.readFileSync(REGRESSION_FILE, 'utf8')
    .split('\n')
    .filter(Boolean)
    .slice(-safeLimit)
    .reverse()
    .flatMap((line) => {
      try { return [JSON.parse(line) as RegressionErrorRecord]; } catch { return []; }
    });
}

export function getRegressionErrorFilePath(): string {
  return REGRESSION_FILE;
}
