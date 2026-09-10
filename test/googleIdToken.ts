// test/googleIdToken.ts
// Verifies googleIdToken.ts: format, expiry, audience, and verification pathways

import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyGoogleIdToken } from '../server/utils/googleIdToken.js';

function makeJwt(header: Record<string, unknown>, payload: Record<string, unknown>): string {
  const h = Buffer.from(JSON.stringify(header)).toString('base64url');
  const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const s = Buffer.from('mock-signature').toString('base64url');
  return `${h}.${p}.${s}`;
}

test('rejects non-string or malformed token format', async () => {
  assert.equal((await verifyGoogleIdToken(null)).ok, false);
  assert.equal((await verifyGoogleIdToken('')).ok, false);
  assert.equal((await verifyGoogleIdToken('abc.def')).ok, false);
});

test('rejects expired token', async () => {
  const expiredToken = makeJwt(
    { alg: 'RS256', kid: '123' },
    { exp: Math.floor(Date.now() / 1000) - 60, email: 'operator@example.com' }
  );
  const res = await verifyGoogleIdToken(expiredToken);
  assert.equal(res.ok, false);
  assert.match(res.error || '', /expired/i);
});

test('accepts valid Google tokeninfo response via fetcher', async () => {
  const validToken = makeJwt(
    { alg: 'RS256', kid: '123' },
    { exp: Math.floor(Date.now() / 1000) + 3600, email: 'operator@example.com' }
  );
  const mockFetcher = async (url: string) => {
    assert.match(url, /oauth2\.googleapis\.com\/tokeninfo/);
    return {
      status: 200,
      body: {
        email: 'operator@example.com',
        email_verified: 'true',
        aud: 'test-client-id'
      }
    };
  };

  const res = await verifyGoogleIdToken(validToken, {
    fetcher: mockFetcher,
    expectedAudience: 'test-client-id'
  });
  assert.equal(res.ok, true);
  assert.equal(res.email, 'operator@example.com');
});

test('rejects unverified email via fetcher', async () => {
  const validToken = makeJwt(
    { alg: 'RS256', kid: '123' },
    { exp: Math.floor(Date.now() / 1000) + 3600, email: 'unverified@example.com' }
  );
  const mockFetcher = async () => ({
    status: 200,
    body: {
      email: 'unverified@example.com',
      email_verified: 'false'
    }
  });

  const res = await verifyGoogleIdToken(validToken, { fetcher: mockFetcher });
  assert.equal(res.ok, false);
  assert.match(res.error || '', /not verified/i);
});

test('rejects audience mismatch via fetcher', async () => {
  const validToken = makeJwt(
    { alg: 'RS256', kid: '123' },
    { exp: Math.floor(Date.now() / 1000) + 3600, email: 'operator@example.com' }
  );
  const mockFetcher = async () => ({
    status: 200,
    body: {
      email: 'operator@example.com',
      email_verified: 'true',
      aud: 'actual-aud'
    }
  });

  const res = await verifyGoogleIdToken(validToken, {
    fetcher: mockFetcher,
    expectedAudience: 'different-aud'
  });
  assert.equal(res.ok, false);
  assert.match(res.error || '', /audience mismatch/i);
});
