// Bounded alert pipeline: dedup, bounded queue, honest status, and a real
// delivery attempt through the generic email webhook transport (fetch mocked).

import assert from 'node:assert/strict';
import test from 'node:test';

import { IncidentTracker } from '../server/alertIncidentTracker.js';

// Configure only the webhook email transport, and stub fetch before importing the
// pipeline so no real network call is attempted.
process.env.ALERTS_ENABLED = 'true';
delete process.env.TELEGRAM_BOT_TOKEN;
delete process.env.TELEGRAM_CHAT_ID;
delete process.env.RESEND_API_KEY;
process.env.ALERT_EMAIL_WEBHOOK_URL = 'https://alerts.invalid/hook';
process.env.ALERT_EMAIL_TO = 'ops@example.com';
delete process.env.ALERT_EMAIL_FROM;

let fetchCalls = 0;
let fetchStatus = 200;
const realFetch = globalThis.fetch;
(globalThis as Record<string, unknown>).fetch = async () => {
  fetchCalls += 1;
  return new Response('{}', { status: fetchStatus });
};

const {
  alertsEnabled,
  formatAlertText,
  getAlertPipelineStatus,
  publishAlert,
  sendTestAlert,
  resetAlertPipeline
} = await import('../server/alertPipeline.js');

function makeEvent(overrides: Record<string, unknown> = {}) {
  return {
    severity: 'WARNING' as const,
    component: 'TEST',
    eventCode: 'EVENT',
    title: 'Test incident',
    whatHappened: 'something happened',
    impact: 'minor',
    automaticActionTaken: 'none',
    humanActionRequired: 'check it',
    suggestedFix: 'none',
    occurredAtMs: Date.now(),
    ...overrides
  };
}

test('alert pipeline: reports enabled + channel config without secrets', () => {
  const status = getAlertPipelineStatus();
  assert.equal(alertsEnabled(), true);
  const email = status.channels.find((c) => c.channel === 'email');
  assert.equal(email?.configured, true);
  const serialized = JSON.stringify(status);
  assert.ok(!serialized.includes('ops@example.com'), 'recipient address must not be echoed');
});

test('alert pipeline: dedup — first occurrence sends, repeat within cooldown is suppressed', () => {
  resetAlertPipeline();
  assert.equal(publishAlert(makeEvent()), 'SENT');
  assert.equal(publishAlert(makeEvent()), 'SUPPRESSED');
});

test('alert pipeline: a recovery resolves the incident, then a new event sends again', () => {
  resetAlertPipeline();
  assert.equal(publishAlert(makeEvent({ severity: 'CRITICAL' })), 'SENT');
  assert.equal(publishAlert(makeEvent({ severity: 'RECOVERY' })), 'SENT');
  assert.equal(getAlertPipelineStatus().activeIncidents, 0);
  assert.equal(publishAlert(makeEvent({ severity: 'WARNING' })), 'SENT');
});

test('alert pipeline: INFO severity is a normal incident, never a recovery', () => {
  resetAlertPipeline();
  assert.equal(publishAlert(makeEvent({ severity: 'INFO' })), 'SENT');
  // An INFO event must NOT clear the incident the way RECOVERY does.
  assert.equal(getAlertPipelineStatus().activeIncidents, 1);
});

test('alert pipeline: delivery actually runs through the webhook transport', async () => {
  resetAlertPipeline();
  fetchCalls = 0;
  assert.equal(publishAlert(makeEvent({ eventCode: 'DELIVER' })), 'SENT');
  const deadline = Date.now() + 2000;
  while (getAlertPipelineStatus().delivered < 1 && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.equal(fetchCalls, 1, 'one delivery attempt per event');
  assert.ok(getAlertPipelineStatus().delivered >= 1);
});

test('alert pipeline: a delivery failure is recorded, not swallowed silently', async () => {
  resetAlertPipeline();
  fetchCalls = 0;
  fetchStatus = 500;
  const result = await sendTestAlert('email');
  assert.equal(result.ok, false);
  assert.ok(result.error && result.error.includes('500'));
  assert.ok(getAlertPipelineStatus().lastError);
  fetchStatus = 200;
});

test('alert pipeline: formatter emits the operator-relevant fields', () => {
  const text = formatAlertText(makeEvent() as never);
  for (const needle of ['Test incident', 'TEST / EVENT', 'What happened', 'Operator action', 'Suggested fix']) {
    assert.ok(text.includes(needle), `formatter must include "${needle}"`);
  }
});

test('incident tracker: escalation bypasses cooldown', () => {
  const tracker = new IncidentTracker({ cooldownMs: 60_000 });
  const now = Date.now();
  assert.equal(tracker.onEvent(makeEvent({ occurredAtMs: now }) as never).action, 'SEND');
  assert.equal(tracker.onEvent(makeEvent({ occurredAtMs: now + 100 }) as never).action, 'NONE');
  assert.equal(tracker.onEvent(makeEvent({ severity: 'CRITICAL', occurredAtMs: now + 200 }) as never).action, 'ESCALATE');
});

// Restore AFTER the tests run — doing this at module top-level would run before
// node:test executes any callback and silently undo the mock.
test.after(() => {
  (globalThis as Record<string, unknown>).fetch = realFetch;
});
