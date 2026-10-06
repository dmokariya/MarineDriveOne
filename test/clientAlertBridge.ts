import assert from 'node:assert/strict';
import {
  createClientAlertBridge,
  classifyTransportAlert,
  type AlertEvent
} from '../src/utils/clientAlertBridge.js';

// GGMD-30: bounded, non-blocking alerts; sink failure never blocks execution.

const conn: AlertEvent = { kind: 'CONNECTION', severity: 'ERROR', title: 'Stream Disconnected', message: 'Alpaca stream disconnected.' };

// 1. Duplicate burst collapses to one delivery.
const delivered: AlertEvent[] = [];
const bridge = createClientAlertBridge({ sink: (e) => delivered.push(e) });
assert.equal(bridge.emit(conn).reason, 'DELIVERED');
assert.equal(bridge.emit(conn).reason, 'DUPLICATE', 'identical message within window collapses');
assert.equal(bridge.emit(conn).reason, 'DUPLICATE');
assert.equal(delivered.length, 1);

// 2. Missing sink -> NO_SINK, never throws.
const noSink = createClientAlertBridge({});
assert.equal(noSink.emit(conn).reason, 'NO_SINK');
assert.equal(noSink.emit({ ...conn, message: '' }).reason, 'NO_SINK', 'empty message rejected');

// 3. Rate limit caps per-kind volume.
const capped: AlertEvent[] = [];
const burst = createClientAlertBridge({ sink: (e) => capped.push(e) });
for (let i = 0; i < 20; i += 1) {
  burst.emit({ kind: 'PERSISTENCE', severity: 'WARNING', title: 'Write', message: `retry ${i}` });
}
assert.ok(capped.length <= 10, 'rate limit bounds delivered alerts');

// 4. INFO alerts are mutable; ERROR never muted.
const muted: AlertEvent[] = [];
const quiet = createClientAlertBridge({ sink: (e) => muted.push(e), muteInfo: true });
assert.equal(quiet.emit({ kind: 'OTHER', severity: 'INFO', title: 'x', message: 'hello' }).reason, 'MUTED_INFO');
assert.equal(quiet.emit(conn).reason, 'DELIVERED', 'error-class alert never muted');
assert.equal(muted.length, 1);

// 5. Sink throwing is swallowed and reported NO_SINK (execution-independence).
const throwing = createClientAlertBridge({
  sink: () => { throw new Error('sink exploded'); }
});
assert.equal(throwing.emit(conn).reason, 'NO_SINK');

// 6. Reset clears dedupe state.
const r1: AlertEvent[] = [];
const rb = createClientAlertBridge({ sink: (e) => r1.push(e) });
rb.emit(conn);
rb.reset();
assert.equal(rb.emit(conn).reason, 'DELIVERED', 'reset allows re-delivery');
assert.equal(r1.length, 2);

// 7. Transport status classification covers all four states.
assert.equal(classifyTransportAlert('WS_CONNECTED')?.severity, 'INFO');
assert.equal(classifyTransportAlert('WS_DEGRADED')?.severity, 'WARNING');
assert.equal(classifyTransportAlert('HTTP_FALLBACK')?.severity, 'WARNING');
assert.equal(classifyTransportAlert('DISCONNECTED')?.severity, 'ERROR');
assert.equal(classifyTransportAlert('GARBAGE'), null);

// 8. A dropped WS with healthy REST fallback is an HTTP fallback (WARNING), not
//    a false "evidence unavailable" ERROR; an unhealthy fallback stays ERROR.
const fallback = classifyTransportAlert('DISCONNECTED', { httpFallbackHealthy: true });
assert.equal(fallback?.severity, 'WARNING');
assert.equal(fallback?.title, 'HTTP Fallback');
assert.equal(classifyTransportAlert('DISCONNECTED', { httpFallbackHealthy: false })?.severity, 'ERROR');
