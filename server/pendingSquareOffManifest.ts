// server/pendingSquareOffManifest.ts
// Disconnect orphan guard: persist open LIVE positions for square-off on reconnect
// Bounded in-memory store with optional disk persistence

import fs from 'fs';
import path from 'path';

const DATA_DIR = process.env.MARINEDRIVE_DATA_DIR || process.env.GOLDENGATE_DATA_DIR || path.join(process.cwd(), 'data');
const MANIFEST_PATH = path.join(DATA_DIR, 'pending_squareoff_manifest.json');

export interface PendingSquareOffEntry {
  symbol: string;
  tradingsymbol: string;
  quantity: number;
  side: 'buy' | 'sell';
  entryPrice: number;
  stopLossPrice: number;
  targetPrice: number;
  orderId?: string;
  positionId?: string;
  mode: 'LIVE';
  timestampMs: number;
  reason: 'EMERGENCY_STOP' | 'DISCONNECT' | 'MANUAL' | 'RECONCILIATION_MISMATCH';
}

const MAX_ENTRIES = 200;

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function loadManifest(): PendingSquareOffEntry[] {
  ensureDataDir();
  try {
    if (fs.existsSync(MANIFEST_PATH)) {
      const raw = fs.readFileSync(MANIFEST_PATH, 'utf-8');
      return JSON.parse(raw);
    }
  } catch {
    // Ignore parse errors, start fresh
  }
  return [];
}

function saveManifest(entries: PendingSquareOffEntry[]): void {
  ensureDataDir();
  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(entries.slice(-MAX_ENTRIES), null, 2), 'utf-8');
}

export function addPendingSquareOff(entry: PendingSquareOffEntry): void {
  const manifest = loadManifest();
  // Avoid duplicates by positionId or symbol+side
  const existingIdx = manifest.findIndex(e =>
    (entry.positionId && e.positionId === entry.positionId) ||
    (e.symbol === entry.symbol && e.side === entry.side)
  );
  if (existingIdx >= 0) {
    manifest[existingIdx] = entry;
  } else {
    manifest.push(entry);
  }
  saveManifest(manifest);
}

export function getPendingSquareOffs(): PendingSquareOffEntry[] {
  return loadManifest();
}

export function clearPendingSquareOff(positionId: string): void {
  const manifest = loadManifest();
  const filtered = manifest.filter(e => e.positionId !== positionId);
  saveManifest(filtered);
}

export function clearAllPendingSquareOffs(): void {
  saveManifest([]);
}

export function getPendingSquareOffCount(): number {
  return loadManifest().length;
}