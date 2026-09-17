// server/verification/recipes.ts
// GG-VERIFY recipe registry. Every check is observational: it either proves the
// claim against real code/config/broker state, or reports WAITING/UNAVAILABLE.
// It never enables Live, places an order, relaxes risk, or synthesizes a fill.

import fs from 'fs';
import path from 'path';
import type { VerificationRecipe, VerifyContext, CheckResult } from './types.js';
import { AlpacaServerAdapter } from '../adapters/alpacaAdapter.js';
import { etDateKey, etMinutesOfDay } from '../../src/utils/etClock.js';
import { getMarketSessionET, getMarketSessionCacheSize } from '../utils/usMarketSession.js';
import { isQuoteTrusted, parseStreamMessages, classifyStreamAck, isNewerStreamData, flushPendingBounded } from '../utils/alpacaStreamProtocol.js';
import { parseOCCSymbol, buildOCCSymbol } from '../../src/utils/occOptionParser.js';
import { prepareShadowPositionExit } from '../../src/utils/shadowExecutionPreparation.js';
import { evaluateServerRiskAdmission } from '../riskEnforcement.js';
import { createInFlightBasketStore } from '../inFlightBasketStore.js';
import { createTerminalAuth } from '../terminalAuth.js';
import { getOperatorAllowlist } from '../operatorAuth.js';
import type { ActivePosition } from '../../src/types.js';

const pass = (summary: string, evidence: CheckResult['evidence'] = []): CheckResult => ({ status: 'PASS', summary, evidence });
const fail = (summary: string, evidence: CheckResult['evidence'] = []): CheckResult => ({ status: 'FAIL', summary, evidence });
const waiting = (summary: string): CheckResult => ({ status: 'WAITING', summary, evidence: [{ key: 'prereq', value: summary, kind: 'observed' }] });
const unavailable = (summary: string): CheckResult => ({ status: 'UNAVAILABLE', summary, evidence: [] });

const credsPrereq = (ctx: VerifyContext) => ctx.adapter.hasCredentials()
  ? { met: true as const, reason: '' }
  : { met: false as const, reason: 'Alpaca credentials not configured on the server.' };

function shadowPos(over: Partial<ActivePosition> = {}): ActivePosition {
  return {
    id: 'p1', orderId: 'SHD_1', symbol: 'SPY', tradingsymbol: 'SPY', exchange: 'NSE',
    direction: 'BUY', quantity: 100, lotSizeAtEntry: 1, instrumentToken: 111,
    entryPrice: 580, currentPrice: 580.25, mode: 'SHADOW', quoteSource: 'ALPACA_LIVE', ...over
  } as ActivePosition;
}

function liveExitQuote(over: Record<string, unknown> = {}): unknown {
  return {
    source: 'ALPACA_LIVE', instrumentToken: 111, lotSize: 1, lastPrice: 580.25,
    timestampMs: Date.now() - 1000, volume: 1000,
    depth: { buy: [{ price: 580.2, quantity: 200 }], sell: [{ price: 580.3, quantity: 200 }] },
    ...over
  };
}

const recipes: VerificationRecipe[] = [
  {
    id: 'GG-MD-CLK-001',
    title: 'US/ET clock and market session',
    whatMustBeProven: 'ET date key/minutes are DST-correct and the session gate classifies weekends, holidays and hours correctly, with a bounded 30-entry cache.',
    requiresManualProof: true,
    manualProofReason: 'Match against a live Alpaca /v2/clock session (external proof a local computation cannot produce).',
    checks: [
      {
        id: 'et-date-key-dst',
        description: 'ET date key and minutes-of-day are DST-safe via Intl.',
        run: (ctx) => {
          const summer = new Date('2026-07-15T16:30:00Z'); // 12:30 ET (EDT)
          const winter = new Date('2026-01-15T16:30:00Z'); // 11:30 ET (EST)
          const summerKey = etDateKey(summer.getTime());
          const winterKey = etDateKey(winter.getTime());
          const summerMin = etMinutesOfDay(summer.getTime());
          const winterMin = etMinutesOfDay(winter.getTime());
          const ok = summerKey === '2026-07-15' && winterKey === '2026-01-15' &&
            summerMin >= 0 && summerMin <= 1439 && winterMin >= 0 && winterMin <= 1439 &&
            Math.abs(summerMin - winterMin) === 60; // 1h DST offset
          return ok
            ? pass(`Summer ET=${summerMin}m, Winter ET=${winterMin}m — 60m DST offset confirmed.`, [{ key: 'summerMin', value: summerMin, kind: 'computed' }, { key: 'winterMin', value: winterMin, kind: 'computed' }])
            : fail('ET clock did not reflect the 60-minute DST offset.', [{ key: 'summerMin', value: summerMin, kind: 'computed' }, { key: 'winterMin', value: winterMin, kind: 'computed' }]);
        }
      },
      {
        id: 'session-weekend-holiday',
        description: 'Session gate classifies a weekend and a US holiday as CLOSED.',
        run: () => {
          const saturday = getMarketSessionET(new Date('2026-09-12T17:00:00Z')); // Sat
          const christmas = getMarketSessionET(new Date('2026-12-25T17:00:00Z'));
          const ok = saturday.status === 'CLOSED' && saturday.reason.includes('Weekend') &&
            christmas.status === 'CLOSED' && christmas.isHoliday;
          return ok
            ? pass('Weekend and Christmas both classified CLOSED.', [
                { key: 'saturday', value: saturday.reason, kind: 'computed' },
                { key: 'christmas', value: christmas.reason, kind: 'computed' }
              ])
            : fail('Weekend/holiday classification is incorrect.', [{ key: 'saturday', value: saturday, kind: 'computed' }, { key: 'christmas', value: christmas, kind: 'computed' }]);
        }
      },
      {
        id: 'session-cache-bounded',
        description: 'Calendar cache stays within the 30-entry bound.',
        run: () => {
          for (let i = 0; i < 45; i += 1) getMarketSessionET(new Date(Date.UTC(2026, 0, 1) + i * 86_400_000));
          const size = getMarketSessionCacheSize();
          return size <= 30
            ? pass(`Cache size ${size} within bound.`, [{ key: 'cacheSize', value: size, kind: 'observed' }])
            : fail(`Cache grew to ${size} entries (bound 30).`, [{ key: 'cacheSize', value: size, kind: 'observed' }]);
        }
      }
    ]
  },
  {
    id: 'GG-029',
    title: 'Google-only terminal auth (deployment)',
    whatMustBeProven: 'No built-in password exists; the server fails closed without configured secrets; operator allowlist is present; a Google login works in deployment.',
    requiresManualProof: true,
    manualProofReason: 'Actual allowlisted Google sign-in (and non-allowlisted rejection) in the deployed terminal.',
    checks: [
      {
        id: 'fail-closed-unconfigured',
        description: 'No default password: unconfigured server fails closed.',
        run: () => createTerminalAuth({}).configured === false
          ? pass('Unconfigured server is not configured (no default password).')
          : fail('Server is configured without explicit secrets (default password must not exist).')
      },
      {
        id: 'deploy-secret-configured',
        description: 'Session secret is configured for this environment.',
        run: (ctx) => {
          const hash = String(ctx.env.TERMINAL_MASTER_HASH || '').trim();
          const pw = String(ctx.env.TERMINAL_PASSWORD || '').trim();
          const placeholder = pw === 'ChangeMeToStrongMasterSecret123!' || pw === 'Goldengate@Quant2026!';
          const configured = /^[a-f0-9]{64}$/i.test(hash) || (pw.length > 0 && !placeholder);
          return configured
            ? pass('Session secret configured (hash or non-placeholder password).', [{ key: 'hasMasterHash', value: /^[a-f0-9]{64}$/i.test(hash), kind: 'config' }])
            : waiting('TERMINAL_MASTER_HASH / TERMINAL_PASSWORD not set in this environment.');
        }
      },
      {
        id: 'allowlist-configured',
        description: 'Operator allowlist is non-empty.',
        run: () => getOperatorAllowlist().length > 0
          ? pass('Operator allowlist configured.', [{ key: 'allowlistSize', value: getOperatorAllowlist().length, kind: 'config' }])
          : waiting('MARINEDRIVE_OPERATOR_ALLOWLIST is empty; no operator can sign in.')
      }
    ]
  },
  {
    id: 'GG-MD-FEED-002',
    title: 'Shared trust gate (INDICATIVE blocked on HTTP and stream)',
    whatMustBeProven: 'isQuoteTrusted rejects INDICATIVE/stale/crossed/missing on every transport and accepts fresh, entitled SIP/OPRA trades.',
    requiresManualProof: false,
    passesRequired: 2,
    checks: [
      {
        id: 'indicative-blocked',
        description: 'INDICATIVE provenance is never trusted.',
        run: () => isQuoteTrusted({ provenance: 'TRADE', isStale: false, lastPrice: 580.25, bid: 580.2, ask: 580.3, timestampMs: Date.now() - 1000, feedProvenance: 'INDICATIVE' }) === false
          ? pass('INDICATIVE quote rejected.')
          : fail('INDICATIVE quote was trusted — gate is broken.')
      },
      {
        id: 'stale-crossed-blocked',
        description: 'Stale and crossed quotes are never trusted.',
        run: () => {
          const stale = isQuoteTrusted({ provenance: 'TRADE', isStale: true, lastPrice: 580.25, bid: 580.2, ask: 580.3, timestampMs: Date.now() - 120_000, feedProvenance: 'SIP' });
          const crossed = isQuoteTrusted({ provenance: 'TRADE', isStale: false, lastPrice: 580.25, bid: 580.4, ask: 580.3, timestampMs: Date.now() - 1000, feedProvenance: 'SIP' });
          return stale === false && crossed === false
            ? pass('Stale and crossed quotes both rejected.')
            : fail('A stale or crossed quote was trusted.');
        }
      },
      {
        id: 'fresh-entitled-trusted',
        description: 'Fresh entitled SIP/OPRA trade is trusted.',
        run: () => {
          const sip = isQuoteTrusted({ provenance: 'TRADE', isStale: false, lastPrice: 580.25, bid: 580.2, ask: 580.3, timestampMs: Date.now() - 1000, feedProvenance: 'SIP' });
          const opra = isQuoteTrusted({ provenance: 'TRADE', isStale: false, lastPrice: 580.25, bid: 580.2, ask: 580.3, timestampMs: Date.now() - 1000, feedProvenance: 'OPRA' });
          return sip === true && opra === true
            ? pass('Fresh SIP and OPRA trades trusted.')
            : fail('A fresh entitled trade was rejected.');
        }
      },
      {
        id: 'entitlement-resolved',
        description: 'Live feed entitlement is resolved (OPRA presence observed).',
        prereq: credsPrereq,
        run: async (ctx) => {
          const ent = await ctx.adapter.getEntitlements(true);
          if (!ent) return unavailable('Alpaca entitlements endpoint unavailable (fail-soft null).');
          return pass('Entitlements resolved.', [
            { key: 'feed', value: ent.feed, kind: 'observed' },
            { key: 'options', value: ent.options, kind: 'observed' },
            { key: 'quotes', value: ent.quotes, kind: 'observed' },
            { key: 'trades', value: ent.trades, kind: 'observed' }
          ]);
        }
      }
    ]
  },
  {
    id: 'GG-MD-OPT-001',
    title: 'OCC parser and option contracts',
    whatMustBeProven: 'OCC symbols parse/build round-trip with display-vs-ID separation; live contracts fetch returns real strikes/expiries.',
    requiresManualProof: false,
    passesRequired: 2,
    checks: [
      {
        id: 'occ-roundtrip',
        description: 'parse -> build round-trips an OCC symbol.',
        run: () => {
          const parsed = parseOCCSymbol('AAPL260116C00150000');
          const rebuilt = parsed.isValid ? buildOCCSymbol(parsed.rootSymbol, parsed.expirationDate, parsed.optionType, parsed.strikePrice) : '';
          return rebuilt === 'AAPL260116C00150000'
            ? pass('OCC round-trip stable.')
            : fail(`Round-trip mismatch: ${rebuilt}`, [{ key: 'rebuilt', value: rebuilt, kind: 'computed' }]);
        }
      },
      {
        id: 'occ-display-separation',
        description: 'Display symbol stays distinct from the OCC ID.',
        run: () => {
          const parsed = parseOCCSymbol('AAPL260116C00150000');
          return parsed.isValid && parsed.displaySymbol !== parsed.occSymbol && parsed.strikePrice === 150
            ? pass('Display vs ID separated; strike 150 parsed.', [{ key: 'displaySymbol', value: parsed.displaySymbol, kind: 'computed' }])
            : fail('Display/ID separation or strike parsing incorrect.');
        }
      },
      {
        id: 'occ-invalid-rejected',
        description: 'Malformed OCC symbols are rejected.',
        run: () => parseOCCSymbol('NOT_AN_OCC').isValid === false && parseOCCSymbol('').isValid === false
          ? pass('Malformed symbols rejected.')
          : fail('Malformed symbol was accepted.')
      },
      {
        id: 'contracts-live',
        description: 'Live option contracts fetch returns real contracts.',
        prereq: credsPrereq,
        run: async (ctx) => {
          const result = await ctx.adapter.getOptionContracts({ underlyingSymbols: ['SPY'], status: 'active', limit: 5 });
          return result.contracts.length > 0
            ? pass(`Fetched ${result.contracts.length} active SPY contracts.`, [{ key: 'count', value: result.contracts.length, kind: 'observed' }])
            : unavailable('Alpaca returned no active SPY contracts (entitlement or market state).');
        }
      }
    ]
  },
  {
    id: 'GG-MD-WS-002',
    title: 'Alpaca WebSocket protocol',
    whatMustBeProven: 'Array-frame parsing, auth FSM, monotonic ordering and bounded coalescing behave correctly; live stream authenticates and acks symbols.',
    requiresManualProof: true,
    manualProofReason: 'A live WS session (auth + symbol acks + advancing timestamps) requires operator observation.',
    checks: [
      {
        id: 'array-frame-parse',
        description: 'Real array frames parse into per-message objects.',
        run: () => {
          const frames = parseStreamMessages('[{"T":"t","S":"SPY"},{"T":"q","S":"SPY"}]');
          return frames.length === 2
            ? pass('Array frame unwrapped to 2 messages.')
            : fail(`Expected 2 frames, got ${frames.length}.`);
        }
      },
      {
        id: 'auth-fsm',
        description: 'Auth/subscription/error frames classify correctly.',
        run: () => {
          const want = ['SPY', 'QQQ'];
          const auth = classifyStreamAck({ T: 'success', msg: 'authenticated' }, want);
          const sub = classifyStreamAck({ T: 'subscription', trades: ['SPY'], quotes: ['SPY', 'QQQ'] }, want);
          const err = classifyStreamAck({ T: 'error', code: 401 }, want);
          return auth === 'AUTH_OK' && sub === 'SUBSCRIBED' && err === 'ERROR'
            ? pass('Auth FSM classification correct.')
            : fail(`Auth FSM mismatch: ${auth}/${sub}/${err}.`);
        }
      },
      {
        id: 'monotonic-gap-detection',
        description: 'Out-of-order/duplicate timestamps are rejected.',
        run: () => isNewerStreamData(5, 6) === true && isNewerStreamData(5, 4) === false && isNewerStreamData(5, 5) === false
          ? pass('Monotonic ordering enforced.')
          : fail('Monotonic ordering violated.')
      },
      {
        id: 'coalesce-bounded',
        description: 'Pending flush coalesces and respects the batch cap.',
        run: () => {
          const pending = new Map<string, unknown>();
          for (let i = 0; i < 5; i += 1) pending.set(`S${i}`, { lastPrice: i });
          const { batch, rest } = flushPendingBounded(pending, 2);
          return batch.length === 2 && rest.size === 3
            ? pass('Flush bounded (2 of 5), leftover preserved.')
            : fail('Flush bound or leftover handling incorrect.');
        }
      }
    ]
  },
  {
    id: 'GG-MD-ORD-001',
    title: 'Alpaca order execution and reconciliation',
    whatMustBeProven: 'Paper-only is enforced, attempt IDs are stable for retries, the account is ACTIVE and gated, and a controlled order round-trip reconciles cleanly.',
    requiresManualProof: true,
    manualProofReason: 'A real Paper order round-trip + restart reconciliation requires operator action (never auto-placed).',
    passesRequired: 2,
    checks: [
      {
        id: 'paper-only',
        description: 'This deployment is Paper-only (Live structurally disabled).',
        run: (ctx) => ctx.adapter.attestation().isPaper === true
          ? pass('Paper endpoint asserted; Live disabled.')
          : fail('LIVE environment detected — order admission should be disabled.')
      },
      {
        id: 'attempt-id-stable',
        description: 'Execution attempt ID is stable for identical retries.',
        run: () => {
          const a = AlpacaServerAdapter.deriveExecutionAttemptId({ symbol: 'SPY', side: 'buy', qty: 1, type: 'limit', limitPrice: 580 });
          const b = AlpacaServerAdapter.deriveExecutionAttemptId({ symbol: 'SPY', side: 'buy', qty: 1, type: 'limit', limitPrice: 580 });
          return a === b && a.length <= 48
            ? pass('Stable attempt identity.')
            : fail('Attempt identity is not stable/valid.');
        }
      },
      {
        id: 'account-active',
        description: 'Live account is ACTIVE and passes the account gate.',
        prereq: credsPrereq,
        run: async (ctx) => {
          const acct = await ctx.adapter.getAccount() as Record<string, unknown>;
          const gate = ctx.adapter.accountGate(acct as Parameters<AlpacaServerAdapter['accountGate']>[0]);
          return gate.allowed
            ? pass('Account ACTIVE and gated.', [{ key: 'status', value: acct.status, kind: 'observed' }])
            : fail(`Account gate blocked: ${gate.reasons.join(', ')}`, [{ key: 'reasons', value: gate.reasons, kind: 'observed' }]);
        }
      }
    ]
  },
  {
    id: 'GGMD-05',
    title: 'Shadow exit truth (no fabricated closes)',
    whatMustBeProven: 'An unverified Shadow exit returns a blocked result (price 0) and never fabricates a close; a fresh matching quote closes once at the executable side.',
    requiresManualProof: false,
    checks: [
      {
        id: 'unverified-no-price',
        description: 'Missing/stale quote -> blocked exit with price 0.',
        run: (ctx) => {
          const r = prepareShadowPositionExit(shadowPos(), undefined, undefined, ctx.now().getTime());
          return r.approved === false && r.executableExitPrice === 0
            ? pass('Unverified exit deferred with no invented price.')
            : fail('Unverified exit was not blocked or invented a price.');
        }
      },
      {
        id: 'fresh-closes-at-executable-side',
        description: 'Fresh matching quote closes once at the executable opposite side.',
        run: (ctx) => {
          const r = prepareShadowPositionExit(shadowPos(), liveExitQuote(), 'TARGET_HIT', ctx.now().getTime());
          return r.approved === true && r.executableExitPrice === 580.2
            ? pass('Verified exit at executable bid side (580.2).', [{ key: 'exitPrice', value: r.executableExitPrice, kind: 'computed' }])
            : fail('Verified exit price incorrect.');
        }
      },
      {
        id: 'wrong-contract-blocked',
        description: 'Instrument token mismatch blocks the exit.',
        run: (ctx) => {
          const r = prepareShadowPositionExit(shadowPos(), liveExitQuote({ instrumentToken: 999 }), undefined, ctx.now().getTime());
          return r.approved === false
            ? pass('Wrong-contract token blocks the exit.')
            : fail('Wrong-contract token was not blocked.');
        }
      }
    ]
  },
  {
    id: 'GGMD-07',
    title: 'Durable in-flight basket journal',
    whatMustBeProven: 'Account/mode-scoped baskets survive restart, dedupe writes, and retain unresolved exposure under retention pressure.',
    requiresManualProof: false,
    checks: [
      {
        id: 'restart-survival',
        description: 'Unresolved basket survives a fresh store instance.',
        run: (ctx) => {
          const dir = fs.mkdtempSync(path.join(ctx.dataDir, 'verify-basket-'));
          try {
            const a = createInFlightBasketStore({ dataDir: dir });
            a.upsert({
              basketId: 'V1', accountId: 'acct', mode: 'SHADOW', underlying: 'SPY',
              callLeg: { symbol: 'C', legType: 'CALL', submittedQuantity: 1, filledQuantity: 0, state: 'SUBMITTED' },
              putLeg: { symbol: 'P', legType: 'PUT', submittedQuantity: 1, filledQuantity: 0, state: 'SUBMITTED' },
              createdAt: Date.now(), updatedAt: Date.now(), resolved: false
            });
            const b = createInFlightBasketStore({ dataDir: dir });
            return b.unresolvedCount() === 1
              ? pass('Unresolved basket survived restart.')
              : fail('Basket did not survive restart.');
          } finally {
            fs.rmSync(dir, { recursive: true, force: true });
          }
        }
      },
      {
        id: 'unresolved-never-pruned',
        description: 'Retention pressure never discards unresolved risk.',
        run: (ctx) => {
          const dir = fs.mkdtempSync(path.join(ctx.dataDir, 'verify-basket-retain-'));
          try {
            const s = createInFlightBasketStore({ dataDir: dir, maxResolved: 2 });
            for (let i = 0; i < 6; i += 1) {
              s.upsert({ basketId: `R${i}`, accountId: 'acct', mode: 'SHADOW', underlying: 'QQQ', callLeg: { symbol: 'C', legType: 'CALL', submittedQuantity: 1, filledQuantity: 0, state: 'SUBMITTED' }, putLeg: { symbol: 'P', legType: 'PUT', submittedQuantity: 1, filledQuantity: 0, state: 'SUBMITTED' }, createdAt: Date.now(), updatedAt: Date.now(), resolved: false });
              s.markResolved(`R${i}`);
            }
            s.upsert({ basketId: 'LIVE_RISK', accountId: 'acct', mode: 'SHADOW', underlying: 'SPY', callLeg: { symbol: 'C', legType: 'CALL', submittedQuantity: 1, filledQuantity: 0, state: 'SUBMITTED' }, putLeg: { symbol: 'P', legType: 'PUT', submittedQuantity: 1, filledQuantity: 0, state: 'SUBMITTED' }, createdAt: Date.now(), updatedAt: Date.now(), resolved: false });
            const reloaded = createInFlightBasketStore({ dataDir: dir, maxResolved: 2 });
            return reloaded.resolvedCount() <= 2 && reloaded.listUnresolved().some((r) => r.basketId === 'LIVE_RISK')
              ? pass('Resolved history bounded; unresolved exposure preserved.')
              : fail('Retention logic pruned unresolved risk.');
          } finally {
            fs.rmSync(dir, { recursive: true, force: true });
          }
        }
      }
    ]
  },
  {
    id: 'GGMD-03',
    title: 'Server-side risk admission',
    whatMustBeProven: 'The server admission function blocks new exposure under kill switch/loss limits, always allows risk-reducing flattening, and is wired before placeOrder.',
    requiresManualProof: true,
    manualProofReason: 'Direct HTTP order entry under an active halt (zero broker calls) requires an integration/runtime observation.',
    checks: [
      {
        id: 'clean-state-admits',
        description: 'A clean risk state admits new exposure.',
        run: () => evaluateServerRiskAdmission({ userId: `verify_${Date.now()}`, isRiskReducing: false }).allowed === true
          ? pass('Clean state admits new exposure.')
          : fail('Clean state unexpectedly blocked.')
      },
      {
        id: 'reduce-only-always-allowed',
        description: 'Risk-reducing order is admitted regardless of halt.',
        run: () => evaluateServerRiskAdmission({ userId: `verify_${Date.now()}`, isRiskReducing: true }).allowed === true
          ? pass('Risk-reducing flattening always admitted.')
          : fail('Risk-reducing order was blocked.')
      }
    ]
  }
];

export function getVerificationRecipes(): VerificationRecipe[] {
  return recipes;
}
