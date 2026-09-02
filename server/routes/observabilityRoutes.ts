import type { Express, RequestHandler } from 'express';
import { getTelemetryHealth } from '../telemetry.js';
import { observabilityRateLimiter } from '../utils/rateLimiter.js';

export function registerObservabilityRoutes(app: Express, requireTerminalAuth: RequestHandler): void {
  app.get('/api/observability/health', requireTerminalAuth, observabilityRateLimiter, (_req, res) => {
    res.json({
      success: true,
      observability: getTelemetryHealth(),
      tradingEngine: {
        status: 'UNAFFECTED',
        note: 'Trading execution does not depend on OpenTelemetry exporter availability.'
      }
    });
  });
}
