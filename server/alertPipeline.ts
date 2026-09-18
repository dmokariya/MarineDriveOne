// server/alertPipeline.ts
// ONE bounded, server-side alert pipeline for Telegram AND email.
//
// Delivery used to end at a console.log. This module owns:
//   - the shared IncidentTracker (dedup / cooldown / escalation / recovery), so
//     the same incident never storms the operator on either channel;
//   - a bounded outbox (fixed cap) with bounded exponential-backoff retries;
//   - two transports: Telegram Bot API and email (Resend HTTP API, or a generic
//     JSON webhook) — both over HTTPS with `fetch`, no new dependencies;
//   - honest delivery status (counts + lastError) for the monitoring surface.
//
// Free-tier rules: fixed caps everywhere, timers are `unref`'d, and delivery is
// fire-and-forget so it can never block trading, exits or risk admission.

import { IncidentTracker, type AlertEvent, type AlertSeverity, type IncidentState } from './alertIncidentTracker.js';

export type AlertChannel = 'telegram' | 'email';

export interface AlertChannelStatus {
  channel: AlertChannel;
  configured: boolean;
  detail: string;
}

export interface AlertPipelineStatus {
  enabled: boolean;
  channels: AlertChannelStatus[];
  queued: number;
  delivered: number;
  failed: number;
  dropped: number;
  lastDeliveryAtMs: number | null;
  lastError: string | null;
  activeIncidents: number;
}

interface OutboxItem {
  event: AlertEvent;
  attempts: number;
}

const MAX_QUEUE = 200;
const MAX_ATTEMPTS = 3;
const DELIVERY_TIMEOUT_MS = 10_000;
const RETRY_BASE_MS = 5_000;
const MAX_RETRY_DELAY_MS = 60_000;

function resolveCooldownMs(): number | undefined {
  const raw = Number(process.env.ALERT_COOLDOWN_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : undefined;
}

const tracker = new IncidentTracker({ cooldownMs: resolveCooldownMs() });
const outbox: OutboxItem[] = [];

let delivered = 0;
let failed = 0;
let dropped = 0;
let lastDeliveryAtMs: number | null = null;
let lastError: string | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;

export function telegramConfig(): { token: string; chatId: string } {
  return {
    token: (process.env.TELEGRAM_BOT_TOKEN || '').trim(),
    chatId: (process.env.TELEGRAM_CHAT_ID || '').trim()
  };
}

export function emailConfig(): { provider: 'resend' | 'webhook' | 'none'; apiKey: string; from: string; to: string; webhookUrl: string } {
  const apiKey = (process.env.RESEND_API_KEY || '').trim();
  const webhookUrl = (process.env.ALERT_EMAIL_WEBHOOK_URL || '').trim();
  return {
    provider: apiKey ? 'resend' : webhookUrl ? 'webhook' : 'none',
    apiKey,
    from: (process.env.ALERT_EMAIL_FROM || '').trim(),
    to: (process.env.ALERT_EMAIL_TO || '').trim(),
    webhookUrl
  };
}

/** True when alerts should be attempted at all. */
export function alertsEnabled(): boolean {
  if ((process.env.ALERTS_ENABLED || '').toLowerCase() === 'false') return false;
  const tg = telegramConfig();
  const em = emailConfig();
  return (tg.token.length > 0 && tg.chatId.length > 0) || em.provider !== 'none';
}

function channelStatus(): AlertChannelStatus[] {
  const tg = telegramConfig();
  const em = emailConfig();
  return [
    {
      channel: 'telegram',
      configured: tg.token.length > 0 && tg.chatId.length > 0,
      detail: tg.token.length > 0 && tg.chatId.length > 0 ? 'Bot token + chat id present (values not exposed).' : 'Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID.'
    },
    {
      channel: 'email',
      configured: em.provider !== 'none' && em.to.length > 0,
      detail: em.provider === 'none'
        ? 'Set RESEND_API_KEY (+ ALERT_EMAIL_FROM/TO) or ALERT_EMAIL_WEBHOOK_URL.'
        : em.to.length === 0
          ? 'Set ALERT_EMAIL_TO.'
          : `Email via ${em.provider} (addresses not exposed).`
    }
  ];
}

export function formatAlertText(event: AlertEvent): string {
  return [
    `[${event.severity}] ${event.title}`,
    `Component: ${event.component} / ${event.eventCode}`,
    ``,
    `What happened: ${event.whatHappened}`,
    `Impact: ${event.impact}`,
    `Automatic action: ${event.automaticActionTaken}`,
    `Operator action: ${event.humanActionRequired}`,
    `Suggested fix: ${event.suggestedFix}`
  ].join('\n');
}

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DELIVERY_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function deliverTelegram(event: AlertEvent): Promise<void> {
  const { token, chatId } = telegramConfig();
  if (!token || !chatId) throw new Error('telegram not configured');
  const res = await fetchWithTimeout(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text: formatAlertText(event), disable_web_page_preview: true })
  });
  if (!res.ok) throw new Error(`telegram HTTP ${res.status}`);
}

async function deliverEmail(event: AlertEvent): Promise<void> {
  const em = emailConfig();
  if (em.to.length === 0) throw new Error('email recipient not configured');
  if (em.provider === 'resend') {
    if (!em.from) throw new Error('ALERT_EMAIL_FROM not configured');
    const res = await fetchWithTimeout('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${em.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: em.from, to: [em.to], subject: `[MarineDrive] ${event.title}`, text: formatAlertText(event) })
    });
    if (!res.ok) throw new Error(`email HTTP ${res.status}`);
    return;
  }
  if (em.provider === 'webhook') {
    const res = await fetchWithTimeout(em.webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subject: `[MarineDrive] ${event.title}`, text: formatAlertText(event), event })
    });
    if (!res.ok) throw new Error(`email webhook HTTP ${res.status}`);
    return;
  }
  throw new Error('email not configured');
}

/** Deliver one event to every configured channel. Rejects only if ALL fail. */
async function deliver(event: AlertEvent): Promise<void> {
  const attempts: Array<Promise<void>> = [];
  const tg = telegramConfig();
  if (tg.token && tg.chatId) attempts.push(deliverTelegram(event));
  const em = emailConfig();
  if (em.provider !== 'none') attempts.push(deliverEmail(event));
  if (attempts.length === 0) throw new Error('no alert channel configured');
  const results = await Promise.allSettled(attempts);
  const ok = results.some((r) => r.status === 'fulfilled');
  const firstError = results.find((r) => r.status === 'rejected') as PromiseRejectedResult | undefined;
  if (!ok) {
    throw new Error(firstError?.reason instanceof Error ? firstError.reason.message : 'all channels failed');
  }
  if (firstError) {
    // Partial delivery is honest: record the failure without failing the alert.
    lastError = firstError.reason instanceof Error ? firstError.reason.message : 'partial delivery failure';
  }
}

function scheduleRetry(): void {
  if (retryTimer) return;
  const next = outbox[0];
  if (!next) return;
  const delay = Math.min(RETRY_BASE_MS * 2 ** (next.attempts - 1), MAX_RETRY_DELAY_MS);
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void flushOutbox();
  }, delay);
  // Never keep the process alive for a retry.
  if (typeof (retryTimer as { unref?: () => void }).unref === 'function') {
    (retryTimer as { unref: () => void }).unref();
  }
}

let isFlushing = false;

async function flushOutbox(): Promise<void> {
  if (isFlushing) return;
  isFlushing = true;
  try {
    while (outbox.length > 0) {
      const item = outbox[0];
      try {
        await deliver(item.event);
        outbox.shift();
        delivered += 1;
        lastDeliveryAtMs = Date.now();
      } catch (err) {
        item.attempts += 1;
        lastError = err instanceof Error ? err.message : 'delivery failed';
        if (item.attempts >= MAX_ATTEMPTS) {
          outbox.shift();
          failed += 1;
        }
      }
      if (outbox.length > 0 && outbox[0].attempts > 0) break; // back off, retry later
    }
    if (outbox.length > 0 && outbox[0].attempts > 0) scheduleRetry();
  } finally {
    isFlushing = false;
  }
}

/**
 * Publish an incident. Dedup/cooldown decides whether it is queued at all.
 * Fire-and-forget: never throws, never blocks the caller.
 */
export function publishAlert(event: AlertEvent): 'SENT' | 'SUPPRESSED' | 'DISABLED' {
  try {
    if (!alertsEnabled()) return 'DISABLED';
    const decision = tracker.onEvent(event);
    if (decision.action === 'NONE') return 'SUPPRESSED';
    if (outbox.length >= MAX_QUEUE) {
      dropped += 1;
      lastError = 'alert queue full; oldest delivery dropped';
      return 'SUPPRESSED';
    }
    outbox.push({ event, attempts: 0 });
    void flushOutbox();
    return 'SENT';
  } catch {
    return 'DISABLED';
  }
}

/** Convenience constructor for a publishable incident. */
export function notify(input: {
  severity: AlertSeverity;
  component: string;
  eventCode: string;
  title: string;
  whatHappened: string;
  impact?: string;
  automaticActionTaken?: string;
  humanActionRequired?: string;
  suggestedFix?: string;
  diagnostics?: Record<string, unknown>;
}): void {
  publishAlert({
    severity: input.severity,
    component: input.component,
    eventCode: input.eventCode,
    title: input.title,
    whatHappened: input.whatHappened,
    impact: input.impact || 'Operational visibility.',
    automaticActionTaken: input.automaticActionTaken || 'None.',
    humanActionRequired: input.humanActionRequired || 'Informational.',
    suggestedFix: input.suggestedFix || 'No action required.',
    occurredAtMs: Date.now(),
    diagnostics: input.diagnostics
  });
}

/** Bounded, immediate test delivery that bypasses dedup. */
export async function sendTestAlert(channel: AlertChannel): Promise<{ ok: boolean; error?: string }> {
  const event: AlertEvent = {
    severity: 'RECOVERY',
    component: 'ALERTS',
    eventCode: 'TEST',
    title: `MarineDrive test alert (${channel})`,
    whatHappened: 'Operator requested a delivery test.',
    impact: 'None.',
    automaticActionTaken: 'None.',
    humanActionRequired: 'Confirm the message arrived.',
    suggestedFix: 'If it did not arrive, check the channel configuration.',
    occurredAtMs: Date.now()
  };
  try {
    if (channel === 'telegram') await deliverTelegram(event);
    else await deliverEmail(event);
    lastDeliveryAtMs = Date.now();
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'delivery failed';
    lastError = message;
    failed += 1;
    return { ok: false, error: message };
  }
}

export function getAlertPipelineStatus(): AlertPipelineStatus {
  return {
    enabled: alertsEnabled(),
    channels: channelStatus(),
    queued: outbox.length,
    delivered,
    failed,
    dropped,
    lastDeliveryAtMs,
    lastError,
    activeIncidents: tracker.getActiveIncidents().length
  };
}

export function getActiveIncidents(): IncidentState[] {
  return tracker.getActiveIncidents();
}

/** Test/dev helper. */
export function resetAlertPipeline(): void {
  tracker.reset();
  outbox.length = 0;
  delivered = 0;
  failed = 0;
  dropped = 0;
  lastDeliveryAtMs = null;
  lastError = null;
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
}
