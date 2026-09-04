# MarineDrive Observability

MarineDrive uses OpenTelemetry only for operational traces and metrics. It must never become the source of truth for trading evidence, P&L, MFE/MAE, capital efficiency, learning, or counterfactual research.

## Free-only setup

OpenTelemetry is disabled unless OTLP export environment variables are configured. If the exporter is missing, unreachable, throttled, or misconfigured, the expected failure mode is:

`OBSERVABILITY DEGRADED — TRADING ENGINE UNAFFECTED`

## Grafana Cloud values to paste later

Use Grafana Cloud's OTLP endpoint and credentials in Cloud Run environment variables or secrets:

- `OTEL_SERVICE_NAME=marinedrive-terminal`
- `OTEL_EXPORTER_OTLP_ENDPOINT=https://otlp-gateway-<grafana-zone>.grafana.net/otlp`
- `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=https://otlp-gateway-<grafana-zone>.grafana.net/otlp/v1/traces`
- `OTEL_EXPORTER_OTLP_METRICS_ENDPOINT=https://otlp-gateway-<grafana-zone>.grafana.net/otlp/v1/metrics`
- `OTEL_EXPORTER_OTLP_HEADERS=Authorization=Basic <base64(instance-id:api-token)>`
- `OTEL_METRIC_EXPORT_INTERVAL_MS=60000`
- `OTEL_SDK_DISABLED=false`

Never commit the real Grafana token, encoded authorization header, broker keys, Zerodha access token, terminal password, or user identifiers.

## Diagnostic endpoint

`GET /api/observability/health` is protected by terminal authentication and reports:

- telemetry enabled/disabled
- exporter configured/not configured
- ready/degraded status when knowable
- last redacted telemetry error
- trading engine status separately

## Instrumentation scope

Current server-side instrumentation covers coarse lifecycle points:

- broker/order submission
- broker response latency
- broker reconciliation
- evidence persistence
- EOD processing
- bounded operational counters for entries, rejections, closed trades, broker errors and reconciliation failures

MarineDrive intentionally does not trace every market tick.
