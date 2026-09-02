# GG-046 — Free-only OpenTelemetry observability

- **Priority**: MEDIUM
- **Status**: FIXED_UNVERIFIED

## What is claimed (FIXED_UNVERIFIED)

> Add free-only OpenTelemetry observability without making trading depend on
> exporter availability; local tests/lint/build passed, Cloud Run Grafana env
> setup pending.

Key files: `server/telemetry.ts`, OTLP metrics/traces wrapper.

## 1. Automated checks (repo)

- [ ] `npm ci` completes from the tracked lockfile
- [ ] `npm run lint` -> 0 errors
- [ ] `npm run build` -> success
- [ ] `npm test` -> all suites pass
- [ ] `test/openTelemetryObservability.ts` passes in isolation

Observed evidence:
```
<paste output>
```

## 2. Runtime / deployment checks

- [ ] Confirm the app starts and trades/serves requests normally when the
      OpenTelemetry exporter is unreachable (observability fails gracefully).
- [ ] `GET /api/observability/health` (auth required) returns exporter status with
      redacted details.
- [ ] In Cloud Run, verify the OTLP/Grafana env vars (e.g. OTLP endpoint / Grafana
      Cloud) are set and metrics reach the dashboard.

Observed runtime evidence:
```
<paste real output>
```

## 3. Result

- Status after this run: `FIXED_UNVERIFIED` | `VERIFIED`
- Next action if incomplete:
- Date / session: ____
