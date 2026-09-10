// server/utils/googleIdToken.ts
// Google-only terminal login (GG-029): verifies a Firebase/Google ID token with
// Google's tokeninfo endpoint — no new npm dependency, verification happens on
// every login exchange (never cached, never trusted from the client alone).
//
// Trust chain: Google's signature check (tokeninfo 200) + expiry + verified
// email + operator allowlist. A forged payload can never pass because only
// Google can sign for the token's audience.

export interface GoogleIdVerification {
  ok: boolean;
  email?: string;
  error?: string;
}

export type TokenInfoFetcher = (url: string) => Promise<{ status: number; body: unknown }>;

const defaultFetcher: TokenInfoFetcher = async (url: string) => {
  const res = await fetch(url);
  let body: unknown = null;
  try { body = await res.json(); } catch { body = null; }
  return { status: res.status, body };
};

export async function verifyGoogleIdToken(
  idToken: unknown,
  opts: { fetcher?: TokenInfoFetcher; expectedAudience?: string } = {}
): Promise<GoogleIdVerification> {
  if (typeof idToken !== 'string' || idToken.split('.').length !== 3) {
    return { ok: false, error: 'Invalid ID token format' };
  }
  let status: number;
  let body: unknown;
  try {
    const res = await (opts.fetcher || defaultFetcher)(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`
    );
    status = res.status;
    body = res.body;
  } catch {
    return { ok: false, error: 'Google verification unavailable' };
  }
  if (status !== 200 || !body || typeof body !== 'object') {
    return { ok: false, error: 'Google rejected the ID token' };
  }
  const info = body as Record<string, unknown>;
  const email = typeof info.email === 'string' ? info.email.toLowerCase().trim() : '';
  if (!email) return { ok: false, error: 'ID token has no email claim' };
  if (String(info.email_verified) !== 'true') return { ok: false, error: 'Email not verified by Google' };
  const exp = Number(info.exp);
  if (!Number.isFinite(exp) || Date.now() >= exp * 1000) return { ok: false, error: 'ID token expired' };
  if (opts.expectedAudience && info.aud !== opts.expectedAudience) {
    return { ok: false, error: 'ID token audience mismatch' };
  }
  return { ok: true, email };
}
