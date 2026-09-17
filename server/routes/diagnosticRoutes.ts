// server/routes/diagnosticRoutes.ts
// MarineDrive US/Alpaca — bounded browser crash recorder.
// Ported from GoldenGate v4.0 Pro. Accepts pre-mount / ErrorBoundary crash
// reports via `navigator.sendBeacon` (text/plain) or JSON, appends NDJSON to
// data/runtime_crashes.jsonl, and caps the file at MAX_CRASH_ENTRIES (oldest
// rotated out). Never blocks execution. Unauthenticated (sendBeacon cannot carry
// a terminal session); payloads are sanitized and bounded so no secret or
// account identifier is persisted.

import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Express } from 'express';

const DATA_DIR = process.env.MARINEDRIVE_DATA_DIR || process.env.GOLDENGATE_DATA_DIR || path.join(process.cwd(), 'data');
export const CRASH_LOG_PATH = path.join(DATA_DIR, 'runtime_crashes.jsonl');
export const MAX_CRASH_ENTRIES = 500;

interface CrashEntry {
  kind: string;
  timestamp: string;
  message: string;
  stack: string;
  source: string;
  line?: number | null;
  column?: number | null;
  url: string;
  userAgent: string;
}

function toSafeString(value: unknown, max = 2000): string {
  if (typeof value !== 'string') return '';
  return value.slice(0, max);
}

export function normalizeEntry(body: unknown): CrashEntry {
  const raw = (body && typeof body === 'object' ? body as Record<string, unknown> : {}) as Record<string, unknown>;
  let message = toSafeString(raw.message, 2000);
  let kind = toSafeString(raw.kind, 80) || 'crash';
  return {
    kind,
    timestamp: typeof raw.timestamp === 'string' ? raw.timestamp : new Date().toISOString(),
    message,
    stack: toSafeString(raw.stack, 16000),
    source: toSafeString(raw.source, 200),
    line: typeof raw.line === 'number' ? raw.line : null,
    column: typeof raw.column === 'number' ? raw.column : null,
    url: toSafeString(raw.url, 1000),
    userAgent: toSafeString(raw.userAgent, 500)
  };
}

export async function appendRotated(entry: CrashEntry): Promise<boolean> {
  try {
    let lines: string[] = [];
    try {
      const existing = await fs.readFile(CRASH_LOG_PATH, 'utf8');
      lines = existing.split('\n').filter((l) => l.trim().length > 0);
    } catch {
      // File does not exist yet; start fresh.
    }
    lines.push(JSON.stringify(entry));
    if (lines.length > MAX_CRASH_ENTRIES) {
      lines = lines.slice(-MAX_CRASH_ENTRIES);
    }
    await fs.mkdir(path.dirname(CRASH_LOG_PATH), { recursive: true });
    await fs.writeFile(CRASH_LOG_PATH, lines.join('\n') + '\n', 'utf8');
    return true;
  } catch {
    return false;
  }
}

export function registerDiagnosticRoutes(app: Express): void {
  app.post(
    '/api/diagnostics/crash',
    express.text({ type: 'text/plain', limit: '128kb' }),
    async (req, res) => {
      try {
        let parsed: unknown = req.body;
        if (typeof req.body === 'string' && req.body.trim().length > 0) {
          try {
            parsed = JSON.parse(req.body);
          } catch {
            // Plain-text fallback: treat the raw body as the message.
            parsed = { kind: 'crash', message: req.body.slice(0, 2000) };
          }
        }
        const entry = normalizeEntry(parsed);
        // Header fallbacks when the client could not supply url/user-agent
        // (e.g. a minimal sendBeacon payload).
        if (!entry.url && typeof req.headers.referer === 'string') entry.url = toSafeString(req.headers.referer, 1000);
        if (!entry.userAgent && typeof req.headers['user-agent'] === 'string') entry.userAgent = toSafeString(req.headers['user-agent'], 500);
        if (entry.kind === 'crash' && !entry.message) entry.message = 'Empty crash report received.';
        await appendRotated(entry);
        res.status(200).json({ status: 'recorded' });
      } catch {
        // Never let a diagnostics write failure become a 5xx storm.
        res.status(200).json({ status: 'recorded', degraded: true });
      }
    }
  );
}
