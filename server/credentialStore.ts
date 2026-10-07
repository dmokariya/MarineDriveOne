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
import { EncryptedVaultCredentialStore, isVaultKeyConfigured } from './credentialVault.js';
import { getMarineDriveDataDir } from './dataDir.js';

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
  readonly kind: 'ENCRYPTED_VAULT' | 'SECRET_MANAGER' | 'LOCAL_FILE' | 'NONE';
  /** True when the store survives Cloud Run instance/revision replacement. */
  readonly durable: boolean;
  get(): Promise<StoredAlpacaCredential | null>;
  set(cred: StoredAlpacaCredential): Promise<void>;
  /** Revoke MarineDrive's stored copy. Must not be a silent no-op. */
  delete(): Promise<void>;
}

export const DEFAULT_ALPACA_SECRET_NAME = 'marinedrive-alpaca-credentials';
const LOCAL_FILE_NAME = 'alpaca_credentials.json';

export function localCredentialFilePath(): string {
  // Honor the canonical data directory (as every other persistence module does)
  // so tests and non-default deployments never read or write the repository's
  // `data/` file — an isolated data dir must not be shadowed by a stale repo
  // credential.
  return path.join(getMarineDriveDataDir(), LOCAL_FILE_NAME);
}

/**
 * The local JSON file is a LOCAL DEVELOPMENT/TEST convenience only. In
 * production it is disabled unless the operator explicitly opts in
 * (`ALPACA_ALLOW_LOCAL_FILE=true`), so an old ephemeral file can never act as
 * production durability.
 */
export function isLocalFileStoreAllowed(): boolean {
  // Explicit LOCAL_SINGLE_INSTANCE profile: a continuously-running local laptop
  // deployment has no Secret Manager / encrypted vault, so the local file IS its
  // durable store. This is an explicit operator opt-in (never a silent default),
  // exactly like ALPACA_ALLOW_LOCAL_FILE.
  if (process.env.MARINEDRIVE_LOCAL_SINGLE_INSTANCE === 'true') return true;
  if (process.env.NODE_ENV === 'production') {
    return process.env.ALPACA_ALLOW_LOCAL_FILE === 'true';
  }
  return true;
}

/**
 * True when a durable server store (encrypted vault or Secret Manager) is
 * configured. Used by the credential resolver to stop a stale local dev file
 * from shadowing the durable store (CRED-5).
 */
export function isDurableStoreConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(
    String(env.ALPACA_CREDENTIALS_SECRET || '').trim() ||
    String(env.MARINEDRIVE_CREDENTIAL_ENCRYPTION_KEY || '').trim() ||
    String(env.MARINEDRIVE_CREDENTIAL_ENCRYPTION_SECRET || '').trim()
  );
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
  const target = localCredentialFilePath();
  const dir = path.dirname(target);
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
  fs.writeFileSync(target, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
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
  private readonly projectId: string;
  private readonly secretName: string;
  private readonly secretPath: string;
  private readonly client: SecretManagerServiceClient;

  constructor(projectId: string, secretName: string, client?: SecretManagerServiceClient) {
    this.projectId = projectId;
    this.secretName = secretName;
    this.secretPath = `projects/${projectId}/secrets/${secretName}`;
    this.client = client ?? new SecretManagerServiceClient();
  }

  private get secretResourceName(): string {
    return this.secretPath;
  }

  /**
   * Opt-in self-provisioning: create the secret container when missing. Off by
   * default because the least-privilege runtime IAM intentionally does NOT
   * include secretmanager.secrets.create. Enable with
   * ALPACA_CREDENTIALS_AUTOCREATE=true (and grant the create permission) or run
   * scripts/setup-alpaca-secret.sh once.
   */
  private async ensureSecretExists(): Promise<void> {
    try {
      await this.client.createSecret({
        parent: `projects/${this.projectId}`,
        secretId: this.secretName,
        secret: { replication: { automatic: {} } }
      });
    } catch (err) {
      // ALREADY_EXISTS (6) is fine: another writer created it first.
      if ((err as { code?: unknown })?.code === 6 || (err as { code?: unknown })?.code === 'ALREADY_EXISTS') return;
      throw err;
    }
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
    const writeVersion = () => this.client.addSecretVersion({
      parent: this.secretResourceName,
      payload: { data: Buffer.from(payload, 'utf8') }
    });

    // Requires roles/secretmanager.secretVersionAdder on THIS secret only.
    // The container must already exist (a separate, narrowly-scoped action),
    // unless self-provisioning is explicitly enabled.
    try {
      await writeVersion();
      return;
    } catch (err) {
      if (!isNotFoundOrDenied(err)) throw err;
      if (process.env.ALPACA_CREDENTIALS_AUTOCREATE !== 'true') {
        throw new Error(
          `Secret Manager secret "${this.secretResourceName}" was not found or is not writable. ` +
          `Run scripts/setup-alpaca-secret.sh once, or set ALPACA_CREDENTIALS_AUTOCREATE=true and grant ` +
          `secretmanager.secrets.create. See docs/DEPLOYMENT_TODO.md §4a-1.`
        );
      }
    }

    // Self-provision then retry the write.
    await this.ensureSecretExists();
    await writeVersion();
  }

  async delete(): Promise<void> {
    // Revocation tombstone supersedes the credential without requiring
    // secretmanager.versions.destroy (secretVersionManager). The resolver
    // treats a revoked record as absent. A missing secret means nothing to
    // revoke, so it is not an error.
    const payload = JSON.stringify({ version: 1, revoked: true, updatedAt: new Date().toISOString() });
    try {
      await this.client.addSecretVersion({
        parent: this.secretResourceName,
        payload: { data: Buffer.from(payload, 'utf8') }
      });
    } catch (err) {
      if (isNotFoundOrDenied(err)) return;
      throw err;
    }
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
    throw new Error(
      'No durable credential store is configured on this deployment. ' +
      'On Cloud Run set ALPACA_CREDENTIALS_SECRET (and ALPACA_CREDENTIALS_PROJECT/GOOGLE_CLOUD_PROJECT) and create that ' +
      'Secret Manager secret — see docs/DEPLOYMENT_TODO.md §4a-1. ' +
      'For local development, run with NODE_ENV!=production or set ALPACA_ALLOW_LOCAL_FILE=true.'
    );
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
  // Preferred production store: AES-256-GCM encrypted vault in a browser-denied
  // Firestore collection (requires only MARINEDRIVE_CREDENTIAL_ENCRYPTION_KEY).
  if (isVaultKeyConfigured()) {
    return new EncryptedVaultCredentialStore();
  }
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
