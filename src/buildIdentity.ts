// src/buildIdentity.ts
// Build Identity & Version Metadata for MarineDrive Terminal
// Provides Git SHA, build timestamp, and version info for runtime verification.

export interface BuildIdentity {
  gitSha: string;
  gitShortSha: string;
  buildTimestamp: string;
  buildTimestampMs: number;
  version: string;
  environment: 'development' | 'production' | 'test';
  nodeVersion: string;
  platform: string;
}

let cachedIdentity: BuildIdentity | null = null;

/** Reads a browser-side build-injected value safely. */
function readBrowserEnv(key: string): string | null {
  try {
    const meta = import.meta as unknown as { env?: Record<string, string | undefined> };
    const val = meta.env?.[key];
    return typeof val === 'string' && val.length > 0 ? val : null;
  } catch {
    return null;
  }
}

/** Reads a server-side env var safely. */
function readProcessEnv(key: string): string | null {
  try {
    const val = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.[key];
    return typeof val === 'string' && val.length > 0 ? val : null;
  } catch {
    return null;
  }
}

/**
 * Generates build identity from environment variables and process info.
 * In production, Git SHA should be injected at build time via Vite define or CI.
 */
export function getBuildIdentity(): BuildIdentity {
  if (cachedIdentity) return cachedIdentity;

  // Try to get Git SHA from various sources (Vite define, env, or fallback)
  const gitSha = (
    readBrowserEnv('VITE_GIT_SHA') ||
    readBrowserEnv('GIT_SHA') ||
    readProcessEnv('GIT_SHA') ||
    readProcessEnv('VERCEL_GIT_COMMIT_SHA') ||
    'unknown'
  ).toString();

  const gitShortSha = gitSha.length >= 8 ? gitSha.slice(0, 8) : gitSha;
  const buildTimestampMs = Date.now();
  const buildTimestamp = new Date(buildTimestampMs).toISOString();
  const version = (readBrowserEnv('VITE_APP_VERSION') || '0.0.0-dev').toString();
  const isNode = typeof process !== 'undefined' && !!(globalThis as { process?: unknown }).process;

  cachedIdentity = {
    gitSha,
    gitShortSha,
    buildTimestamp,
    buildTimestampMs,
    version,
    environment: ((readBrowserEnv('MODE') || readProcessEnv('NODE_ENV') || 'development') as 'development' | 'production' | 'test'),
    nodeVersion: isNode ? process.version : 'browser',
    platform: typeof navigator !== 'undefined' ? navigator.platform : 'server',
  };

  return cachedIdentity;
}

/**
 * Server-side build identity (uses process.env directly).
 * Call this on server startup to get consistent identity.
 */
export function getServerBuildIdentity(): BuildIdentity {
  if (cachedIdentity) return cachedIdentity;

  const gitSha = (
    readProcessEnv('GIT_SHA') ||
    readProcessEnv('VERCEL_GIT_COMMIT_SHA') ||
    readProcessEnv('COMMIT_SHA') ||
    readProcessEnv('GITHUB_SHA') ||
    'unknown'
  ).toString();

  const gitShortSha = gitSha.length >= 8 ? gitSha.slice(0, 8) : gitSha;
  const buildTimestampMs = Date.now();
  const buildTimestamp = new Date(buildTimestampMs).toISOString();
  const version = readProcessEnv('npm_package_version') || '0.0.0-dev';

  cachedIdentity = {
    gitSha,
    gitShortSha,
    buildTimestamp,
    buildTimestampMs,
    version,
    environment: ((readProcessEnv('NODE_ENV') || 'development') as 'development' | 'production' | 'test'),
    nodeVersion: process.version,
    platform: process.platform,
  };

  return cachedIdentity;
}

/**
 * Returns a minimal identity object for quick health checks.
 */
export function getMinimalIdentity(): Pick<BuildIdentity, 'gitShortSha' | 'version' | 'buildTimestamp'> {
  const identity = typeof navigator !== 'undefined' ? getBuildIdentity() : getServerBuildIdentity();
  return {
    gitShortSha: identity.gitShortSha,
    version: identity.version,
    buildTimestamp: identity.buildTimestamp,
  };
}
