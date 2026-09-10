# GG-029 — Google-only terminal auth (default password removed)

- **Priority**: HIGH (security)
- **Owner**: SHARED
- **Status**: FIXED_UNVERIFIED

## What is claimed (FIXED_UNVERIFIED)

> No built-in master password exists. The server fails closed without an
> operator-configured session secret, mints terminal sessions ONLY from a
> Google-verified ID token for an allowlisted operator, and the lock screen
> offers Google sign-in only. Password login, the default credential, and
> password-key storage protection are removed.

Key files: `server/terminalAuth.ts`, `server/utils/googleIdToken.ts`,
`server/operatorAuth.ts` (lazy allowlist reload),
`src/components/TerminalSecurityLock.tsx`, `src/utils/safeStorage.ts`,
`src/components/ErrorBoundary.tsx`.

## 1. Automated checks (repo)

- [x] `npm run lint` -> 0 errors
- [x] `npm run build` -> success (vite + server bundle)
- [x] `test/terminalAuthentication.ts` passes (Google mint, forged/foreign/empty-allowlist/unconfigured rejections, legacy password route 404)
- [x] `test/safeStorageAndErrorBoundary.ts` passes (master-password key no longer protected)
- [ ] `npm test` full suite -> 81/82 (pre-existing `test/shadowLifecycle.ts`
      "Active open position today is not an orphan" fails on the CLEAN tree
      too; unrelated, recorded as GG-REG-01)

Observed evidence:
```
lint (tsc --noEmit): 0 errors
build: both bundles, exit 0
terminalAuthentication + safeStorageAndErrorBoundary: 6/6 pass
```

## 2. Runtime / deployment checks (Cloud Run + browser)

- [ ] Deploy with `TERMINAL_MASTER_HASH` (or `TERMINAL_PASSWORD`) plus
      `MARINEDRIVE_OPERATOR_ALLOWLIST` set; no password values in logs.
- [ ] Open the app signed out: lock screen shows Google sign-in only, no
      password field.
- [ ] Sign in with an allowlisted Google account: terminal unlocks, protected
      routes succeed.
- [ ] Sign in with a non-allowlisted Google account: 403, terminal stays locked.
- [ ] Unset secrets on a staging instance: protected routes 503 with
      `TERMINAL_AUTH_NOT_CONFIGURED`.
- [ ] Negative guard: `POST /api/auth/verify` returns 404 (route removed).

Observed runtime evidence:
```
<live deployment session required>
```

## 3. Result

- Status after this run: `FIXED_UNVERIFIED`
- Next action if incomplete: run the deployment checks above and capture
  redacted responses.
- Date / session: ____
