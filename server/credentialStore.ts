// server/credentialStore.ts
// Durable, server-side Alpaca credential storage.
//
// SECURITY MODEL (see ENGINEERING.md "Trading and evidence invariants"):
//   - Broker secrets are persisted SERVER-SIDE ONLY. They are never written to
//     the browser, localStorage/sessionStorage, or client-readable Firestore.
//   - Production uses GCP Secret Manager (encrypted at rest, IAM-scoped).
//   - The local data/alpaca_credentials.json file exists ONLY for local
//     development/tests and is disabled in production.
//
// IAM (least privilege; do NOT grant roles/secretmanager.admin to the runtime):
//   - The Cloud Run runtime service account needs, on the specific secret only:
//       roles/secretmanager.secretAccessor   (read versions)
//       roles/secretmanager.secretVersionAdder (add a new version on save/revoke)
//   - Creating the secret container, and destroying old versions, are separate
//     operator/deploy actions, not granted to the runtime. See
//     docs/DEPLOYMENT_TODO.md for exact commands.
//
// Precedence (see server/adapters/alpacaAdapter.ts): durable user credential ->
// deployment env -> local dev file -> none.

import fs from 'node:fs';
import path from 'node:path';
import { SecretManagerServiceClient } from '@google-cloud/secret-manager';

export interface StoredAlpacaCredential {
  apiKey: string;
  apiSecret: string;
  environment: 'PAPER' | 'LIVE';
  baseUrl: string;
  /** Operator (Google email) that last saved the credential; metadata only. */
  operatorEmail: string | null;
  updatedAt: string;
}

export interface AlpacaCredentialStore {
  readonly kind: 'SECRET_MANAGER' | 'LOCAL_FILE' | 'NONE';
  /** True when the store survives Cloud Run instance/revision replacement. */
  readonly durable: boolean;
  get(): Promise<StoredAlpacaCredential | null>;
  set(cred: StoredAlpacaCredential): Promise<void>;
  /** Revoke MarineDrive's stored copy. Must not be a silent no-op. */
  delete(): Promise<void>;
}

export const DEFAULT_ALPACA_SECRET_NAME = 'marinedrive-alpaca-credentials';
const LOCAL_FILE_RELATIVE = path.join('data', 'alpaca_credentials.json');

export function localCredentialFilePath(): string {
  return path.join(process.cwd(), LOCAL_FILE_RELATIVE);
}

/**
 * The local JSON file is a LOCAL DEVELOPMENT/TEST convenience only. In
 * production it is disabled unless the operator explicitly opts in
 * (`ALPACA_ALLOW_LOCAL_FILE=true`), so an old ephemeral file can never act as
 * production durability.
 */
export function isLocalFileStoreAllowed(): boolean {
  if (process.env.NODE_ENV === 'production') {
    return process.env.ALPACA_ALLOW_LOCAL_FILE === 'true';
  }
  return true;
}

export function resolveSecretManagerProjectId(): string | null {
  const raw = (
    process.env.ALPACA_CREDENTIALS_PROJECT ||
    process.env.GOOGLE_CLOUD_PROJECT ||
    process.env.GCLOUD_PROJECT ||
    process.env.FIREBASE_PROJECT_ID ||
    ''
  ).trim();
  return raw || null;
}

export function resolveSecretName(): string {
  return (process.env.ALPACA_CREDENTIALS_SECRET || DEFAULT_ALPACA_SECRET_NAME).trim();
}

/** Normalize a raw parsed record into a stored credential, or null if invalid. */
export function normalizeStoredCredential(raw: unknown): StoredAlpacaCredential | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (obj.revoked === true) return null;
  const apiKey = String(obj.apiKey || obj.keyId || '').trim();
  const apiSecret = String(obj.apiSecret || obj.secretKey || '').trim();
  if (!apiKey || !apiSecret) return null;

  const rawBaseUrl = typeof obj.baseUrl === 'string' ? obj.baseUrl.trim().replace(/\/+$/, '') : '';
  let environment: 'PAPER' | 'LIVE';
  let baseUrl: string;
  if (rawBaseUrl === 'https://api.alpaca.markets') {
    environment = 'LIVE';
    baseUrl = rawBaseUrl;
  } else if (rawBaseUrl === 'https://paper-api.alpaca.markets') {
    environment = 'PAPER';
    baseUrl = rawBaseUrl;
  } else {
    environment = String(obj.environment || '').toUpperCase() === 'LIVE' ? 'LIVE' : 'PAPER';
    baseUrl = environment === 'LIVE' ? 'https://api.alpaca.markets' : 'https://paper-api.alpaca.markets';
  }

  return {
    apiKey,
    apiSecret,
    environment,
    baseUrl,
    operatorEmail: typeof obj.operatorEmail === 'string' && obj.operatorEmail.trim() ? obj.operatorEmail.trim().toLowerCase() : null,
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : new Date(0).toISOString()
  };
}

/** Read the local dev file (does not consider production gating). */
export function readLocalCredentialFile(): StoredAlpacaCredential | null {
  try {
    const target = localCredentialFilePath();
    if (!fs.existsSync(target)) return null;
    return normalizeStoredCredential(JSON.parse(fs.readFileSync(target, 'utf8')));
  } catch {
    return null;
  }
}

export function writeLocalCredentialFile(cred: StoredAlpacaCredential): void {
  const dir = path.join(process.cwd(), 'data');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const payload = {
    apiKey: cred.apiKey,
    apiSecret: cred.apiSecret,
    environment: cred.environment,
    isPaper: cred.environment !== 'LIVE',
    baseUrl: cred.baseUrl,
    operatorEmail: cred.operatorEmail,
    updatedAt: cred.updatedAt
  };
  fs.writeFileSync(localCredentialFilePath(), JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
}

export function deleteLocalCredentialFile(): boolean {
  try {
    const target = localCredentialFilePath();
    if (fs.existsSync(target)) {
      fs.unlinkSync(target);
      return true;
    }
  } catch {
    /* ignore */
  }
  return false;
}

function isNotFoundOrDenied(err: unknown): boolean {
  const code = (err as { code?: unknown })?.code;
  return code === 5 || code === 7 || code === 'NOT_FOUND' || code === 'PERMISSION_DENIED';
}

/** Secret Manager-backed store: the production durable store. */
export class SecretManagerCredentialStore implements AlpacaCredentialStore {
  readonly kind = 'SECRET_MANAGER' as const;
  readonly durable = true;
  private readonly secretPath: string;
  private readonly client: SecretManagerServiceClient;

  constructor(projectId: string, secretName: string, client?: SecretManagerServiceClient) {
    this.secretPath = `projects/${projectId}/secrets/${secretName}`;
    this.client = client ?? new SecretManagerServiceClient();
  }

  private get secretResourceName(): string {
    return this.secretPath;
  }

  async get(): Promise<StoredAlpacaCredential | null> {
    try {
      const [version] = await this.client.accessSecretVersion({
        name: `${this.secretResourceName}/versions/latest`
      });
      const data = version.payload?.data;
      if (!data) return null;
      const text = Buffer.isBuffer(data) ? data.toString('utf8') : Buffer.from(data as Uint8Array).toString('utf8');
      return normalizeStoredCredential(JSON.parse(text));
    } catch (err) {
      // No secret / no permission => "no stored credential", not a crash.
      if (isNotFoundOrDenied(err)) return null;
      throw err;
    }
  }

  async set(cred: StoredAlpacaCredential): Promise<void> {
    const payload = JSON.stringify({ version: 1, ...cred });
    // Requires roles/secretmanager.secretVersionAdder on THIS secret only.
    // The container must already exist (a separate, narrowly-scoped action).
    await this.client.addSecretVersion({
      parent: this.secretResourceName,
      payload: { data: Buffer.from(payload, 'utf8') }
    });
  }

  async delete(): Promise<void> {
    // Revocation tombstone supersedes the credential without requiring
    // secretmanager.versions.destroy (secretVersionManager). The resolver
    // treats a revoked record as absent.
    const payload = JSON.stringify({ version: 1, revoked: true, updatedAt: new Date().toISOString() });
    await this.client.addSecretVersion({
      parent: this.secretResourceName,
      payload: { data: Buffer.from(payload, 'utf8') }
    });
  }
}

/** Local-dev file store. Never used as production durability. */
export class LocalFileCredentialStore implements AlpacaCredentialStore {
  readonly kind = 'LOCAL_FILE' as const;
  readonly durable = false;

  async get(): Promise<StoredAlpacaCredential | null> {
    return readLocalCredentialFile();
  }

  async set(cred: StoredAlpacaCredential): Promise<void> {
    writeLocalCredentialFile(cred);
  }

  async delete(): Promise<void> {
    deleteLocalCredentialFile();
  }
}

export class NoopCredentialStore implements AlpacaCredentialStore {
  readonly kind = 'NONE' as const;
  readonly durable = false;
  async get(): Promise<StoredAlpacaCredential | null> {
    return null;
  }
  async set(_cred: StoredAlpacaCredential): Promise<void> {
    throw new Error('No durable credential store is configured on this deployment.');
  }
  async delete(): Promise<void> {
    /* nothing stored */
  }
}

/**
 * Select the durable store. Secret Manager is used only when
 * `ALPACA_CREDENTIALS_SECRET` (the secret NAME) is explicitly configured, so a
 * deployment never silently starts writing secrets somewhere unexpected.
 */
export function createAlpacaCredentialStore(): AlpacaCredentialStore {
  const secretName = (process.env.ALPACA_CREDENTIALS_SECRET || '').trim();
  const projectId = resolveSecretManagerProjectId();
  if (secretName && projectId) {
    return new SecretManagerCredentialStore(projectId, secretName);
  }
  if (isLocalFileStoreAllowed()) {
    return new LocalFileCredentialStore();
  }
  return new NoopCredentialStore();
}

let cachedStore: AlpacaCredentialStore | null = null;

export function getAlpacaCredentialStore(): AlpacaCredentialStore {
  if (!cachedStore) cachedStore = createAlpacaCredentialStore();
  return cachedStore;
}

/** Test seam: reset the memoized store (e.g. after changing env). */
export function resetAlpacaCredentialStoreCache(): void {
  cachedStore = null;
}
