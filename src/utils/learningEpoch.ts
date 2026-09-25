export const LEARNING_EPOCH_ID = 'US_ALPACA_LEARNING_EPOCH_2026_09_25';
export const DEFAULT_LEARNING_EPOCH_STARTED_AT_MS = Date.parse('2026-09-25T15:40:00.000Z');

let overrideStartMs: number | null | undefined;

function envStartMs(): number | null {
  try {
    if (typeof process === 'undefined' || !process.env) return null;
    const raw = process.env.MARINEDRIVE_LEARNING_EPOCH_MS;
    if (raw === undefined || raw === '') return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function activeLearningEpochStartMs(): number {
  if (overrideStartMs !== undefined) return overrideStartMs ?? DEFAULT_LEARNING_EPOCH_STARTED_AT_MS;
  return envStartMs() ?? DEFAULT_LEARNING_EPOCH_STARTED_AT_MS;
}

export function setLearningEpochForTests(ms: number | null): void {
  overrideStartMs = ms;
}

export function resetLearningEpochForTests(): void {
  overrideStartMs = undefined;
}

export function isAfterLearningEpoch(timestampMs: unknown): boolean {
  const ts = Number(timestampMs);
  return Number.isFinite(ts) && ts >= activeLearningEpochStartMs();
}
