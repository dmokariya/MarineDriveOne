import { metrics, SpanStatusCode, trace, type Attributes } from '@opentelemetry/api';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-http';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics';
import { NodeSDK } from '@opentelemetry/sdk-node';

type TelemetryStatus = 'DISABLED' | 'READY' | 'DEGRADED';

type MarineDriveMetricName =
  | 'candidates_evaluated'
  | 'candidates_eligible'
  | 'trades_entered'
  | 'trades_rejected'
  | 'active_positions'
  | 'closed_trades'
  | 'broker_errors'
  | 'websocket_reconnects'
  | 'stale_data_rejections'
  | 'execution_latency_ms'
  | 'broker_response_latency_ms'
  | 'fill_latency_ms'
  | 'reconciliation_failures'
  | 'telemetry_exporter_failures';

const SAFE_METRIC_LABELS = new Set([
  'mode',
  'strategyVersion',
  'underlying',
  'instrumentClass',
  'reason',
  'status',
  'stage',
  'source',
  'result'
]);

const SENSITIVE_KEY_PATTERN = /(token|secret|password|authorization|signature|api[_-]?key|apiKey|access[_-]?token|accessToken|totp|pin|cookie|credential)/i;
const SENSITIVE_VALUE_PATTERN = /(bearer\s+|token\s+|kite[_-]?|api[_-]?key|access[_-]?token|secret)/i;
const MAX_ATTRIBUTE_LENGTH = 120;

let sdk: NodeSDK | null = null;
let initialized = false;
let telemetryEnabled = false;
let exporterConfigured = false;
let lastTelemetryError: string | null = null;
let exporterFailureCount = 0;

function cleanString(value: string): string {
  const trimmed = value.replace(/\s+/g, ' ').trim();
  if (SENSITIVE_VALUE_PATTERN.test(trimmed)) return 'REDACTED';
  return trimmed.length > MAX_ATTRIBUTE_LENGTH ? `${trimmed.slice(0, MAX_ATTRIBUTE_LENGTH)}…` : trimmed;
}

function sanitizeTelemetryValue(key: string, value: unknown): string | number | boolean | null {
  if (value === null || value === undefined) return null;
  if (SENSITIVE_KEY_PATTERN.test(key)) return 'REDACTED';
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'string') return cleanString(value);
  return cleanString(JSON.stringify(value));
}

export function sanitizeTelemetryAttributes(input: Record<string, unknown> = {}): Attributes {
  const attrs: Attributes = {};
  for (const [key, value] of Object.entries(input)) {
    const clean = sanitizeTelemetryValue(key, value);
    if (clean !== null) attrs[key] = clean;
  }
  return attrs;
}

export function boundedMetricAttributes(input: Record<string, unknown> = {}): Attributes {
  const attrs: Attributes = {};
  for (const [key, value] of Object.entries(input)) {
    if (!SAFE_METRIC_LABELS.has(key)) continue;
    const clean = sanitizeTelemetryValue(key, value);
    if (clean !== null) attrs[key] = clean;
  }
  return attrs;
}

function rememberTelemetryFailure(error: unknown): void {
  exporterFailureCount += 1;
  lastTelemetryError = error instanceof Error ? cleanString(error.message) : cleanString(String(error));
}

export function isTelemetryExporterConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(
    env.OTEL_EXPORTER_OTLP_ENDPOINT ||
    env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT ||
    env.OTEL_EXPORTER_OTLP_METRICS_ENDPOINT
  );
}

export function initializeTelemetry(env: NodeJS.ProcessEnv = process.env): void {
  if (initialized) return;
  initialized = true;
  exporterConfigured = isTelemetryExporterConfigured(env);

  if (env.OTEL_SDK_DISABLED === 'true' || !exporterConfigured) {
    telemetryEnabled = false;
    return;
  }

  try {
    const traceExporter = new OTLPTraceExporter();
    const metricExporter = new OTLPMetricExporter();
    sdk = new NodeSDK({
      serviceName: env.OTEL_SERVICE_NAME || 'marinedrive-terminal',
      traceExporter,
      metricReader: new PeriodicExportingMetricReader({
        exporter: metricExporter,
        exportIntervalMillis: Number(env.OTEL_METRIC_EXPORT_INTERVAL_MS || 60_000)
      })
    });
    sdk.start();
    telemetryEnabled = true;
  } catch (error) {
    telemetryEnabled = false;
    rememberTelemetryFailure(error);
  }
}

export async function shutdownTelemetry(): Promise<void> {
  try {
    await sdk?.shutdown();
  } catch (error) {
    rememberTelemetryFailure(error);
  }
}

export function getTelemetryHealth() {
  const status: TelemetryStatus = lastTelemetryError
    ? 'DEGRADED'
    : (!telemetryEnabled ? (exporterConfigured ? 'DEGRADED' : 'DISABLED') : 'READY');
  return {
    telemetryEnabled,
    exporterConfigured,
    status,
    lastTelemetryError,
    exporterFailureCount,
    tradingEngineStatus: 'UNAFFECTED',
    failureMode: 'OBSERVABILITY DEGRADED — TRADING ENGINE UNAFFECTED'
  };
}

export function recordTelemetryEvent(name: string, attrs: Record<string, unknown> = {}): void {
  try {
    const span = trace.getTracer('marinedrive-server').startSpan(name, {
      attributes: sanitizeTelemetryAttributes(attrs)
    });
    span.end();
  } catch (error) {
    rememberTelemetryFailure(error);
  }
}

export async function withTelemetrySpan<T>(
  name: string,
  attrs: Record<string, unknown>,
  work: () => Promise<T> | T
): Promise<T> {
  const tracer = trace.getTracer('marinedrive-server');
  let span: ReturnType<typeof tracer.startSpan> | null = null;
  try {
    span = tracer.startSpan(name, { attributes: sanitizeTelemetryAttributes(attrs) });
  } catch (error) {
    rememberTelemetryFailure(error);
  }

  try {
    const result = await work();
    try {
      span?.setStatus({ code: SpanStatusCode.OK });
      span?.end();
    } catch (error) {
      rememberTelemetryFailure(error);
    }
    return result;
  } catch (error) {
    try {
      span?.recordException(error as Error);
      span?.setStatus({ code: SpanStatusCode.ERROR, message: error instanceof Error ? cleanString(error.message) : 'error' });
      span?.end();
    } catch (telemetryError) {
      rememberTelemetryFailure(telemetryError);
    }
    throw error;
  }
}

export function recordMarineDriveMetric(name: MarineDriveMetricName, value = 1, attrs: Record<string, unknown> = {}): void {
  try {
    const meter = metrics.getMeter('marinedrive-server');
    const labels = boundedMetricAttributes(attrs);
    if (name.endsWith('_latency_ms')) {
      meter.createHistogram(`marinedrive_${name}`).record(value, labels);
    } else {
      meter.createCounter(`marinedrive_${name}`).add(value, labels);
    }
  } catch (error) {
    rememberTelemetryFailure(error);
  }
}

export function markTelemetryExporterFailureForTest(error: unknown): void {
  rememberTelemetryFailure(error);
}

export function resetTelemetryForTest(): void {
  sdk = null;
  initialized = false;
  telemetryEnabled = false;
  exporterConfigured = false;
  lastTelemetryError = null;
  exporterFailureCount = 0;
}
