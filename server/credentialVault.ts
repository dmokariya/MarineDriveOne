// server/credentialVault.ts
// Canonical SERVER-SIDE durable Alpaca credential vault.
//
// This is the production durable store when an encryption key is configured. It
// persists an AES-256-GCM-encrypted credential payload through the server durable
// store (Firestore Admin on a deployment; atomic JSON locally). The Firestore
// collection `marinedrive_server_state` is browser-denied by firestore.rules, and
// even the ciphertext is useless without the server-only key.
//
// Secret safety:
//  - the plaintext credential exists only transiently in server memory;
//  - the ENTIRE payload (apiKey + apiSecret + environment) is encrypted, so no
//    credential material is ever written in plaintext;
//  - the key comes from MARINEDRIVE_CREDENTIAL_ENCRYPTION_KEY (direct, 32-byte
//    base64 or 64-char hex), or MARINEDRIVE_CREDENTIAL_ENCRYPTION_SECRET via
//    Secret Manager, or a local 0600 key file (dev/test only).
// Ported from GreatWall's server/deltaCredentialVault.ts (same design).

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getMarineDriveDataDir } from './dataDir.js';
import { resolveFirebaseAdminProjectId } from './firebaseAdmin.js';
import {
  deleteDurableJson,
  getDurableBackend,
  loadDurableJson,
  saveDurableJson,
  type DurableDocRef
} from './durableServerState.js';
import type { AlpacaCredentialStore, StoredAlpacaCredential } from './credentialStore.js';

export const MARINEDRIVE_CREDENTIAL_ENCRYPTION_KEY_ENV = 'MARINEDRIVE_CREDENTIAL_ENCRYPTION_KEY';
export const MARINEDRIVE_CREDENTIAL_ENCRYPTION_SECRET_ENV = 'MARINEDRIVE_CREDENTIAL_ENCRYPTION_SECRET';
const CREDENTIAL_KEY_VERSION = 1;
const KEY_FILE_NAME = '.marinedrive_credential_key';
const SECRET_MANAGER_CACHE_TTL_MS = 10 * 60 * 1000;

const VAULT_REF: DurableDocRef = {
  collection: 'marinedrive_server_state',
  docId: 'alpaca_credential',
  fileName: 'marinedrive_alpaca_credential.json'
};

interface VaultRecord {
  keyVersion: number;
  payloadCipher: string;
  payloadIv: string;
  payloadTag: string;
  updatedAt: string;
}

function parseKeyMaterial(raw: string): Buffer | null {
  const value = raw.trim();
  if (!value) return null;
  let buf: Buffer;
  if (/^[0-9a-fA-F]{64}$/.test(value)) buf = Buffer.from(value, 'hex');
  else buf = Buffer.from(value, 'base64');
  return buf.length === 32 ? buf : null;
}

function isDeployment(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.MARINEDRIVE_DURABLE_STORE === 'file' || env.NODE_ENV === 'test') return false;
  return Boolean(env.K_SERVICE || env.FUNCTION_TARGET || env.GAE_ENV);
}

interface CachedKey {
  key: Buffer;
  source: 'env' | 'file' | 'secretmanager';
  fetchedAtMs: number;
}

let cachedKey: CachedKey | null | undefined;

/** Injectable Secret Manager client factory (tests). */
let secretManagerClientFactory: (() => unknown) | null = null;

export function setSecretManagerClientFactoryForTests(factory: (() => unknown) | null): void {
  secretManagerClientFactory = factory;
  cachedKey = undefined;
}

function secretResourceName(env: NodeJS.ProcessEnv): string | null {
  const ref = String(env[MARINEDRIVE_CREDENTIAL_ENCRYPTION_SECRET_ENV] || '').trim();
  if (!ref) return null;
  if (ref.includes('/')) return ref;
  const project = resolveFirebaseAdminProjectId(env);
  if (!project) return null;
  return `projects/${project}/secrets/${ref}/versions/latest`;
}

async function fetchKeyFromSecretManager(env: NodeJS.ProcessEnv): Promise<Buffer | null> {
  const name = secretResourceName(env);
  if (!name) return null;
  if (cachedKey && cachedKey.source === 'secretmanager' && Date.now() - cachedKey.fetchedAtMs < SECRET_MANAGER_CACHE_TTL_MS) {
    return cachedKey.key;
  }
  try {
    let client: { accessSecretVersion: (req: { name: string }) => Promise<Array<{ payload?: { data?: unknown } }>> };
    if (secretManagerClientFactory) {
      client = secretManagerClientFactory() as typeof client;
    } else {
      const mod: any = await import('@google-cloud/secret-manager');
      client = new mod.SecretManagerServiceClient();
    }
    const [version] = await client.accessSecretVersion({ name });
    const payload = version?.payload?.data;
    const raw = Buffer.isBuffer(payload) ? payload.toString('utf8') : String(payload ?? '');
    const key = parseKeyMaterial(raw);
    if (!key) return null;
    cachedKey = { key, source: 'secretmanager', fetchedAtMs: Date.now() };
    return key;
  } catch {
    return null;
  }
}

/**
 * Resolve the AES-256 key, in order:
 *   1. MARINEDRIVE_CREDENTIAL_ENCRYPTION_KEY (direct value; deployments/tests);
 *   2. MARINEDRIVE_CREDENTIAL_ENCRYPTION_SECRET via Secret Manager;
 *   3. a local 0600 key file (dev/test only — never on a deployment).
 * On a deployment without (1) or (2) the vault is unconfigured and saves fail
 * closed rather than generating an ephemeral key a restart would lose.
 */
export async function resolveCredentialEncryptionKey(env: NodeJS.ProcessEnv = process.env): Promise<Buffer | null> {
  const envKey = parseKeyMaterial(String(env[MARINEDRIVE_CREDENTIAL_ENCRYPTION_KEY_ENV] || ''));
  if (envKey) return envKey;

  const secretKey = await fetchKeyFromSecretManager(env);
  if (secretKey) return secretKey;

  if (cachedKey && cachedKey.source === 'file') return cachedKey.key;
  const keyPath = path.join(getMarineDriveDataDir(), KEY_FILE_NAME);
  try {
    if (fs.existsSync(keyPath)) {
      const parsed = parseKeyMaterial(fs.readFileSync(keyPath, 'utf8'));
      if (parsed) {
        cachedKey = { key: parsed, source: 'file', fetchedAtMs: Date.now() };
        return parsed;
      }
    }
    if (isDeployment(env)) {
      cachedKey = null;
      return null;
    }
    const generated = crypto.randomBytes(32);
    fs.mkdirSync(path.dirname(keyPath), { recursive: true });
    fs.writeFileSync(keyPath, generated.toString('base64'), { encoding: 'utf8', mode: 0o600 });
    try { fs.chmodSync(keyPath, 0o600); } catch { /* best-effort */ }
    cachedKey = { key: generated, source: 'file', fetchedAtMs: Date.now() };
    return generated;
  } catch {
    cachedKey = null;
    return null;
  }
}

/**
 * Synchronous check used by the store factory (does not fetch Secret Manager).
 * A direct key that is present but malformed must NOT select the vault — that
 * would make `get()`/`set()` silently fail instead of falling through to the
 * Secret Manager/local store (CRED-3).
 */
export function isVaultKeyConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  const direct = String(env[MARINEDRIVE_CREDENTIAL_ENCRYPTION_KEY_ENV] || '').trim();
  if (direct) return parseKeyMaterial(direct) !== null;
  return Boolean(String(env[MARINEDRIVE_CREDENTIAL_ENCRYPTION_SECRET_ENV] || '').trim());
}

export function resetCredentialKeyCacheForTests(): void {
  cachedKey = undefined;
  secretManagerClientFactory = null;
}

function encryptPayload(plaintext: string, key: Buffer): { payloadCipher: string; payloadIv: string; payloadTag: string } {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return {
    payloadCipher: ciphertext.toString('base64'),
    payloadIv: iv.toString('base64'),
    payloadTag: cipher.getAuthTag().toString('base64')
  };
}

function decryptPayload(record: VaultRecord, key: Buffer): string | null {
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(record.payloadIv, 'base64'));
    decipher.setAuthTag(Buffer.from(record.payloadTag, 'base64'));
    const plain = Buffer.concat([decipher.update(Buffer.from(record.payloadCipher, 'base64')), decipher.final()]);
    return plain.toString('utf8');
  } catch {
    return null;
  }
}

function normalizeVaultPayload(parsed: unknown): StoredAlpacaCredential | null {
  if (!parsed || typeof parsed !== 'object') return null;
  const obj = parsed as Record<string, unknown>;
  const apiKey = String(obj.apiKey || '').trim();
  const apiSecret = String(obj.apiSecret || '').trim();
  if (!apiKey || !apiSecret) return null;
  const environment = String(obj.environment || '').toUpperCase() === 'LIVE' ? 'LIVE' : 'PAPER';
  const baseUrl = environment === 'LIVE'
    ? 'https://api.alpaca.markets'
    : 'https://paper-api.alpaca.markets';
  return {
    apiKey,
    apiSecret,
    environment,
    baseUrl,
    operatorEmail: typeof obj.operatorEmail === 'string' && obj.operatorEmail.trim() ? obj.operatorEmail.trim().toLowerCase() : null,
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : new Date(0).toISOString()
  };
}

/**
 * Encrypted, durable Alpaca credential store. `durable` is true only when the
 * selected backend is Firestore (survives instance replacement).
 */
export class EncryptedVaultCredentialStore implements AlpacaCredentialStore {
  readonly kind = 'ENCRYPTED_VAULT' as const;

  get durable(): boolean {
    return getDurableBackend() === 'firestore';
  }

  async get(): Promise<StoredAlpacaCredential | null> {
    const record = await loadDurableJson<VaultRecord>(VAULT_REF);
    if (!record || typeof record !== 'object' || !record.payloadCipher) return null;
    const key = await resolveCredentialEncryptionKey();
    if (!key) return null;
    let plain = decryptPayload(record, key);
    if (!plain) {
      // Key may have been rotated: re-fetch once and retry.
      cachedKey = undefined;
      const refreshed = await resolveCredentialEncryptionKey();
      if (refreshed && !refreshed.equals(key)) plain = decryptPayload(record, refreshed);
    }
    if (!plain) return null;
    try {
      return normalizeVaultPayload(JSON.parse(plain));
    } catch {
      return null;
    }
  }

  async set(cred: StoredAlpacaCredential): Promise<void> {
    const key = await resolveCredentialEncryptionKey();
    if (!key) {
      throw new Error(
        `Durable credential storage is not configured. Set ${MARINEDRIVE_CREDENTIAL_ENCRYPTION_KEY_ENV} ` +
        `(32-byte base64 or 64-char hex) on the deployment.`
      );
    }
    // On a deployment, never silently fall back to the ephemeral local file:
    // that would "succeed" yet be lost on the next instance replacement.
    if (isDeployment() && getDurableBackend() !== 'firestore') {
      throw new Error(
        'Durable credential storage is unavailable: the runtime could not reach Firestore. ' +
        'Grant the runtime service account roles/datastore.user (the default compute service account already has it), then retry.'
      );
    }
    const enc = encryptPayload(JSON.stringify(cred), key);
    const ok = await saveDurableJson(VAULT_REF, {
      keyVersion: CREDENTIAL_KEY_VERSION,
      ...enc,
      updatedAt: new Date().toISOString()
    });
    if (!ok) {
      throw new Error('Could not persist credentials durably. Retry, or check the durable store backend.');
    }
  }

  async delete(): Promise<void> {
    const ok = await deleteDurableJson(VAULT_REF);
    if (!ok) {
      // Never report a successful revoke when the durable copy may still exist
      // (it would resurrect the credential on the next instance start).
      throw new Error('Could not revoke the stored credential durably (durable store delete failed).');
    }
  }
}
