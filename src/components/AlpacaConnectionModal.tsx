import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  ShieldCheck,
  AlertTriangle,
  RefreshCw,
  Key,
  CheckCircle2,
  ExternalLink,
  Activity,
  Server,
  Zap,
  Clock,
  Trash2
} from 'lucide-react';
import { getTerminalAuthHeaders, getOperatorAuthHeaders, getTerminalIdentityStatus, ensureOperatorIdentity } from '../utils/authSession';

/**
 * Turn a failed /api/alpaca/diagnose response into a plain-English reason the
 * operator can act on. Never surfaces raw error codes or parse errors.
 */
export function describeDiagnosticHttpError(status: number, data: unknown): string {
  const body = (data || {}) as { message?: unknown; error?: unknown; errorType?: unknown };
  const serverMessage = typeof body.message === 'string' ? body.message : (typeof body.error === 'string' ? body.error : '');
  const errorType = typeof body.errorType === 'string' ? body.errorType : '';

  if (status === 401 || errorType === 'UNAUTHORIZED_API_CALL') {
    return 'Your terminal session is invalid or expired. Sign in again, then re-run the check.';
  }
  if (status === 403) {
    return 'This operator is not authorized. Check the MARINEDRIVE_OPERATOR_ALLOWLIST on the server.';
  }
  if (status === 503 || errorType === 'TERMINAL_AUTH_NOT_CONFIGURED') {
    return 'Terminal authentication is not configured on the server. Set TERMINAL_MASTER_HASH (or TERMINAL_PASSWORD) plus the operator allowlist, then restart.';
  }
  if (serverMessage) {
    return `Alpaca diagnostic could not run: ${serverMessage}`;
  }
  return `Alpaca diagnostic could not run (server returned HTTP ${status}). Check the server logs.`;
}

/**
 * Turn an operator-auth failure (401/403 on the operator-gated credential routes)
 * into an actionable message instead of surfacing the raw header error.
 */
export function describeOperatorAuthError(status: number, data: unknown): string | null {
  const body = (data || {}) as { error?: unknown; message?: unknown };
  const detail = typeof body.error === 'string' ? body.error : (typeof body.message === 'string' ? body.message : '');
  if (status === 401 && /missing google id token/i.test(detail)) {
    return 'Your browser did not send a Google identity — the Google sign-in session was lost (common inside the preview environment preview iframe, which blocks Google cookies). Sign in with Google again, or open the app in a standalone browser tab and retry there.';
  }
  if (status === 401 && /invalid or expired google id token|audience mismatch|email claim|not verified/i.test(detail)) {
    return `Your Google sign-in was rejected by the server (${detail}). Sign in with Google again; if it persists, check FIREBASE_PROJECT_ID / GOOGLE_CLIENT_ID on the server.`;
  }
  if (status === 403) {
    return 'This operator is not authorized. Check MARINEDRIVE_OPERATOR_ALLOWLIST on the server.';
  }
  return null;
}

export interface AlpacaConnectionModalProps {
  isOpen: boolean;
  onClose: () => void;
  config: {
    configured?: boolean;
    env?: string;
    paper?: boolean;
    baseUrl?: string;
    wsUrl?: string;
    dataFeed?: string;
    feedTier?: string;
    optionEntitlement?: string;
    credentialSource?: string;
    maskedKey?: string;
  } | null;
  account: {
    id?: string;
    status?: string;
    currency?: string;
    buying_power?: string;
    portfolio_value?: string;
    cash?: string;
  } | null;
  heartbeatDisplay: {
    label: string;
    detail: string;
    tone: string;
    reason: string;
    streamLabel: string;
    streamDetail: string;
  } | null;
  sessionDisplay: {
    label: string;
    detail: string;
    tone: string;
    isRegularOpen: boolean;
  };
  onSuccessRefresh?: () => void;
}

interface DiagnosticResult {
  overall: 'HEALTHY' | 'DEGRADED' | 'NOT_CONFIGURED' | 'FAILED';
  layers: Array<{
    layer: string;
    status: 'PASS' | 'WARN' | 'FAIL' | 'SKIPPED';
    detail: string;
    latencyMs?: number;
  }>;
  hints: string[];
}

export function AlpacaConnectionModal({
  isOpen,
  onClose,
  config,
  account,
  heartbeatDisplay,
  sessionDisplay,
  onSuccessRefresh
}: AlpacaConnectionModalProps): React.JSX.Element | null {
  const [activeTab, setActiveTab] = useState<'status' | 'setup' | 'diagnostics'>('status');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [apiSecretInput, setApiSecretInput] = useState('');
  const [envChoice, setEnvChoice] = useState<'PAPER' | 'LIVE'>('PAPER');
  const [baseUrlInput, setBaseUrlInput] = useState('https://paper-api.alpaca.markets');
  const [saving, setSaving] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<{ ok: boolean; msg: string } | null>(null);
  const [diagRunning, setDiagRunning] = useState(false);
  const [diagResult, setDiagResult] = useState<DiagnosticResult | null>(null);
  const [diagError, setDiagError] = useState<string | null>(null);
  const [googleActive, setGoogleActive] = useState<boolean>(() => getTerminalIdentityStatus().googleIdentityActive);
  const userTouchedRef = useRef(false);
  const prevOpenRef = useRef(false);

  const GOOGLE_IDENTITY_REQUIRED_MSG = 'Saving broker keys requires a Google sign-in, but the sign-in window was blocked. Open the app in a standalone browser tab (not the preview environment preview iframe), sign in with Google, then retry.';

  const handleGoogleSignIn = async () => {
    setSaveFeedback(null);
    const ok = await ensureOperatorIdentity();
    setGoogleActive(ok);
    if (!ok) setSaveFeedback({ ok: false, msg: GOOGLE_IDENTITY_REQUIRED_MSG });
  };

  // Reset operator intent only when the modal transitions closed → open, and
  // clear feedback then (never on a background config poll, which would wipe a
  // just-shown save error and snap the selection back to the server's env).
  useEffect(() => {
    if (isOpen && !prevOpenRef.current) {
      userTouchedRef.current = false;
      setSaveFeedback(null);
      setGoogleActive(getTerminalIdentityStatus().googleIdentityActive);
    }
    if (!isOpen) userTouchedRef.current = false;
    prevOpenRef.current = isOpen;
  }, [isOpen]);

  // Seed the form from server state ONLY until the operator touches it. The
  // header replaces `config` with a new object on every 30s poll; without this
  // guard that poll silently switches the form back to the server's PAPER env.
  useEffect(() => {
    if (!isOpen || userTouchedRef.current || !config) return;
    const env = config.env === 'LIVE' ? 'LIVE' : 'PAPER';
    setEnvChoice(env);
    setBaseUrlInput(config.baseUrl || (env === 'LIVE' ? 'https://api.alpaca.markets' : 'https://paper-api.alpaca.markets'));
  }, [isOpen, config]);

  if (!isOpen) return null;

  const isConnected = account && account.status === 'ACTIVE';
  const isEnvSource = ['ENV_ALPACA', 'ENV_APCA', 'ENV_KEY_ID'].includes(config?.credentialSource || '');
  // Browser-saved keys resolve as DURABLE (durable store), not FILE. Both must
  // expose a clear action so the operator can forget keys and re-enter them.
  const canClearStoredKeys = config?.credentialSource === 'FILE' || config?.credentialSource === 'DURABLE';

  const selectEnvironment = (env: 'PAPER' | 'LIVE') => {
    userTouchedRef.current = true;
    setEnvChoice(env);
    setBaseUrlInput(env === 'LIVE' ? 'https://api.alpaca.markets' : 'https://paper-api.alpaca.markets');
  };

  const handleSaveCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!apiKeyInput.trim() || !apiSecretInput.trim()) {
      setSaveFeedback({ ok: false, msg: 'Both API Key ID and Secret Key are required.' });
      return;
    }

    setSaveFeedback(null);
    // Re-establish the Google operator identity first: this route is
    // operator-gated, and inside the preview environment preview iframe the Firebase
    // session can be lost, which previously produced a confusing 401. If the
    // sign-in cannot be completed we still dispatch — the server then returns
    // its explicit reason instead of hiding it behind a client-side block.
    setGoogleActive(await ensureOperatorIdentity());

    setSaving(true);

    try {
      const res = await fetch('/api/alpaca/credentials', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(await getOperatorAuthHeaders())
        },
        body: JSON.stringify({
          apiKey: apiKeyInput.trim(),
          apiSecret: apiSecretInput.trim(),
          environment: envChoice,
          baseUrl: baseUrlInput.trim()
        })
      });

      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(describeOperatorAuthError(res.status, data) || data.error || data.message || 'Failed to authenticate and save Alpaca credentials');
      }

      // Use the SERVER's resolved environment, not the client radio choice: the
      // supplied endpoint is authoritative and can differ from the radio.
      const resolvedEnv = data.environment === 'LIVE' || data.environment === 'PAPER'
        ? data.environment
        : (String(data.baseUrl || '').includes('api.alpaca.markets') && !String(data.baseUrl || '').includes('paper') ? 'LIVE' : 'PAPER');
      setSaveFeedback({
        ok: true,
        msg: `Saved and active — ${resolvedEnv} account ${data.account?.status || 'ACTIVE'} · key ${data.maskedKey || 'saved'}. The server is now using these credentials.`
      });
      // Keep the typed keys in the form so the operator can see they were
      // retained (masked); clearing them made a successful save look like it
      // was lost.
      if (onSuccessRefresh) onSuccessRefresh();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setSaveFeedback({ ok: false, msg });
    } finally {
      setSaving(false);
    }
  };

  /**
   * Re-probe the credentials already configured on the server (env vars on Cloud
   * Run/preview environment, or the saved file) WITHOUT requiring the operator to re-type
   * keys. This is the durable path: server env credentials survive restarts.
   */
  const handleTestSavedConnection = async () => {
    setSaving(true);
    setSaveFeedback(null);
    try {
      let res: Response;
      try {
        res = await fetch('/api/alpaca/account', { headers: { ...getTerminalAuthHeaders() } });
      } catch {
        throw new Error('Cannot reach the MarineDrive API. Confirm the server is running and you are on the correct URL.');
      }
      let data: any;
      try {
        data = await res.json();
      } catch {
        throw new Error(`MarineDrive API returned an unreadable response (HTTP ${res.status}). Check the server logs.`);
      }
      if (!res.ok) {
        if (res.status === 401) {
          throw new Error('Your terminal session is invalid or expired. Sign in again, then retry.');
        }
        throw new Error(data.error || data.message || `Alpaca account check failed (HTTP ${res.status}).`);
      }
      const status = data.account?.status || 'UNKNOWN';
      setSaveFeedback({
        ok: true,
        msg: `Connected using server credentials (${config?.credentialSource || 'UNKNOWN'}). Account status: ${status}.`
      });
      if (onSuccessRefresh) onSuccessRefresh();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setSaveFeedback({ ok: false, msg });
    } finally {
      setSaving(false);
    }
  };

  const handleClearCredentials = async () => {
    if (!confirm('Clear the saved Alpaca credentials? You can then enter new keys (e.g. to switch PAPER ↔ LIVE).')) return;
    setGoogleActive(await ensureOperatorIdentity());
    setSaving(true);
    try {
      const res = await fetch('/api/alpaca/credentials', {
        method: 'DELETE',
        headers: {
          ...(await getOperatorAuthHeaders())
        }
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok === false) {
        throw new Error(describeOperatorAuthError(res.status, data) || data.error || data.message || `Failed to clear credentials (HTTP ${res.status})`);
      }
      setSaveFeedback({ ok: true, msg: data.message || 'Credentials removed.' });
      if (onSuccessRefresh) onSuccessRefresh();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setSaveFeedback({ ok: false, msg });
    } finally {
      setSaving(false);
    }
  };

  const runDiagnostics = async () => {
    setDiagRunning(true);
    setDiagError(null);
    try {
      let res: Response;
      try {
        res = await fetch('/api/alpaca/diagnose', {
          headers: {
            ...getTerminalAuthHeaders()
          }
        });
      } catch {
        throw new Error('Cannot reach the MarineDrive API. Confirm the server is running and you are on the correct URL.');
      }

      let data: unknown;
      try {
        data = await res.json();
      } catch {
        throw new Error(`MarineDrive API returned an unreadable response (HTTP ${res.status}). Check the server logs.`);
      }

      if (!res.ok) {
        throw new Error(describeDiagnosticHttpError(res.status, data));
      }
      setDiagResult(data as DiagnosticResult);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setDiagError(msg);
    } finally {
      setDiagRunning(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-xl border border-slate-700 bg-[#0F172A] shadow-2xl text-slate-200">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600/20 text-indigo-400 ring-1 ring-indigo-500/30">
              <Activity className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                Alpaca Broker Connection & Diagnostics
                <span className={`text-[10px] px-2 py-0.5 rounded font-mono font-bold uppercase border ${
                  isConnected
                    ? 'bg-emerald-950/80 text-emerald-300 border-emerald-500/40'
                    : 'bg-amber-950/80 text-amber-300 border-amber-500/40'
                }`}>
                  {isConnected ? `${config?.env || 'PAPER'} CONNECTED` : 'KEYS / SETUP REQUIRED'}
                </span>
              </h2>
              <p className="text-[11px] text-slate-400">
                Authoritative server-side US Equity & Options connection state
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Tab Selection */}
        <div className="flex border-b border-slate-800 px-5 text-xs font-semibold">
          <button
            onClick={() => setActiveTab('status')}
            className={`flex items-center gap-1.5 border-b-2 py-3 px-3 transition-colors ${
              activeTab === 'status'
                ? 'border-indigo-500 text-indigo-400'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Server className="h-3.5 w-3.5" />
            Connection Status
          </button>
          <button
            onClick={() => setActiveTab('setup')}
            className={`flex items-center gap-1.5 border-b-2 py-3 px-3 transition-colors ${
              activeTab === 'setup'
                ? 'border-indigo-500 text-indigo-400'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Key className="h-3.5 w-3.5" />
            Configure Keys
          </button>
          <button
            onClick={() => {
              setActiveTab('diagnostics');
              if (!diagResult && !diagRunning) runDiagnostics();
            }}
            className={`flex items-center gap-1.5 border-b-2 py-3 px-3 transition-colors ${
              activeTab === 'diagnostics'
                ? 'border-indigo-500 text-indigo-400'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            Live Diagnostics
          </button>
        </div>

        {/* Body Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
          {activeTab === 'status' && (
            <div className="space-y-4">
              {/* Informative Off-Hours Banner */}
              <div className="rounded-lg border border-slate-700/60 bg-slate-900/60 p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-200 flex items-center gap-1.5">
                    <Clock className="h-3.5 w-3.5 text-indigo-400" />
                    Market Session & 24/7 Always-On Connection
                  </span>
                  <span className={`text-[10px] px-2 py-0.5 rounded font-mono font-bold ${
                    sessionDisplay.isRegularOpen
                      ? 'bg-emerald-950 text-emerald-300 border border-emerald-500/40'
                      : 'bg-slate-800 text-slate-300 border border-slate-700'
                  }`}>
                    {sessionDisplay.label}: {sessionDisplay.detail}
                  </span>
                </div>
                <p className="text-slate-400 leading-relaxed text-[11px]">
                  <strong>Always-On REST API:</strong> The Alpaca REST trading API is online 24/7. Account balances, open positions, order histories, and order submission queues remain active regardless of market hours.
                </p>
                <p className="text-slate-400 leading-relaxed text-[11px]">
                  <strong>Off-Hours Market Stream:</strong> When US equity and options markets are closed (regular hours 09:30 - 16:00 ET, weekends, holidays), market-data streams naturally show <span className="text-slate-300 font-mono">STREAM: IDLE</span>. This is normal and expected — it is <em>not</em> a broker disconnection.
                </p>
              </div>

              {/* Server State Matrix */}
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-lg border border-slate-800 bg-[#0A101D] p-3 space-y-1">
                  <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
                    REST API Host
                  </div>
                  <div className="font-mono text-slate-200 truncate" title={config?.baseUrl}>
                    {config?.baseUrl || 'https://paper-api.alpaca.markets'}
                  </div>
                  <div className="text-[10px] text-emerald-400 flex items-center gap-1">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    24/7 REST Endpoint Ready
                  </div>
                </div>

                <div className="rounded-lg border border-slate-800 bg-[#0A101D] p-3 space-y-1">
                  <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
                    Credential Custody
                  </div>
                  <div className="font-mono text-slate-200">
                    {config?.credentialSource || 'NOT_SET'} ({config?.maskedKey || 'No keys'})
                  </div>
                  <div className="text-[10px] text-slate-400">
                    Checked: env vars (ALPACA_API_KEY, APCA_API_KEY_ID) & server data
                  </div>
                </div>

                <div className="rounded-lg border border-slate-800 bg-[#0A101D] p-3 space-y-1">
                  <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
                    Account Status
                  </div>
                  <div className="font-mono text-slate-200 flex items-center gap-2">
                    <span className={isConnected ? 'text-emerald-400' : 'text-amber-400'}>
                      {account?.status || (config?.configured ? 'CHECKING...' : 'UNCONFIGURED')}
                    </span>
                    {account?.currency && <span className="text-slate-500">({account.currency})</span>}
                  </div>
                  <div className="text-[10px] text-slate-400">
                    Cash: ${account?.cash ? parseFloat(account.cash).toLocaleString() : '0.00'} · BP: ${account?.buying_power ? parseFloat(account.buying_power).toLocaleString() : '0.00'}
                  </div>
                </div>

                <div className="rounded-lg border border-slate-800 bg-[#0A101D] p-3 space-y-1">
                  <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
                    Data Feed & Entitlements
                  </div>
                  <div className="font-mono text-slate-200">
                    {config?.dataFeed || 'IEX'} ({config?.feedTier || 'IEX_FREE'})
                  </div>
                  <div className="text-[10px] text-slate-400">
                    Options: {config?.optionEntitlement || 'UNKNOWN'}
                  </div>
                </div>
              </div>

              {/* Quick Action Buttons */}
              <div className="flex gap-2 pt-2">
                <button
                  onClick={() => setActiveTab('setup')}
                  className="flex-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold py-2 px-3 flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Key className="h-3.5 w-3.5" />
                  {config?.configured ? 'Update API Keys' : 'Configure API Keys Now'}
                </button>
                <button
                  onClick={() => {
                    setActiveTab('diagnostics');
                    runDiagnostics();
                  }}
                  className="rounded-lg border border-slate-700 hover:bg-slate-800 text-slate-200 py-2 px-4 flex items-center gap-1.5 transition-colors"
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                  Run Diagnostics
                </button>
              </div>
            </div>
          )}

          {activeTab === 'setup' && (
            <form onSubmit={handleSaveCredentials} className="space-y-4">
              <div className="rounded-lg border border-slate-800 bg-[#0A101D] p-3.5 space-y-2">
                <span className="font-bold text-slate-200 flex items-center gap-1.5">
                  <Zap className="h-3.5 w-3.5 text-amber-400" />
                  Universal Alpaca Credential Setup
                </span>
                <p className="text-slate-400 text-[11px] leading-relaxed">
                  Enter your Alpaca credentials below. <strong>Test &amp; Save Keys</strong> probes Alpaca first and stores the
                  keys server-side (mode 0600) <strong>only if the test succeeds</strong>. On Cloud Run the server disk is
                  ephemeral — set the keys as Cloud Run secrets for durability across restarts.
                </p>
              </div>

              {!googleActive && (
                <div className="rounded-lg border border-amber-500/40 bg-amber-950/30 p-3 text-[11px] text-amber-300 flex items-start justify-between gap-3">
                  <span className="flex items-start gap-2">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                    <span>Google identity is not active. Saving broker keys needs a Google sign-in; the preview environment preview iframe can block it. Open a standalone tab if this keeps failing.</span>
                  </span>
                  <button
                    type="button"
                    onClick={handleGoogleSignIn}
                    disabled={saving}
                    className="shrink-0 rounded border border-amber-400/60 px-2 py-1 font-bold hover:bg-amber-900/40 disabled:opacity-50"
                  >
                    Sign in with Google
                  </button>
                </div>
              )}

              {isEnvSource ? (
                <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/30 p-3 text-[11px] text-emerald-300 flex items-start gap-2">
                  <Server className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                  <span>
                    Server environment credentials are currently active because <strong>no credential has been saved here
                    yet</strong>. Saving below stores a durable credential that becomes the active one (and is restored on
                    restart); the environment credential is then only a fallback. To keep env-only management, leave this
                    screen untouched and remove <span className="font-mono">ALPACA_API_KEY</span> /{' '}
                    <span className="font-mono">ALPACA_API_SECRET</span> from the server environment.
                  </span>
                </div>
              ) : config?.credentialSource === 'FILE' ? (
                <div className="rounded-lg border border-amber-500/40 bg-amber-950/30 p-3 text-[11px] text-amber-300 flex items-start gap-2">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                  <span>
                    Keys are saved to the server's disk, which is ephemeral on Cloud Run / preview environment and is cleared when the
                    instance restarts. For durability, set <span className="font-mono">ALPACA_API_KEY</span> and{' '}
                    <span className="font-mono">ALPACA_API_SECRET</span> as Cloud Run secrets.
                  </span>
                </div>
              ) : null}

              {/* Environment Choice */}
              <div className="space-y-1.5">
                <label className="text-[11px] font-semibold text-slate-300">
                  Trading Environment
                </label>
                <div className="flex gap-3">
                  <label className={`flex-1 flex items-center justify-between p-3 rounded-lg border cursor-pointer transition-colors ${
                    envChoice === 'PAPER'
                      ? 'border-emerald-500/60 bg-emerald-950/20 text-emerald-300'
                      : 'border-slate-800 bg-slate-900/40 text-slate-400 hover:border-slate-700'
                  }`}>
                    <div className="flex items-center gap-2">
                      <input
                        type="radio"
                        name="alpaca_env"
                        value="PAPER"
                        checked={envChoice === 'PAPER'}
                        onChange={() => selectEnvironment('PAPER')}
                        className="text-emerald-500 focus:ring-0"
                      />
                      <div>
                        <div className="font-bold text-xs">Paper Trading (Recommended)</div>
                        <div className="text-[10px] text-slate-400">paper-api.alpaca.markets</div>
                      </div>
                    </div>
                  </label>

                  <label className={`flex-1 flex items-center justify-between p-3 rounded-lg border cursor-pointer transition-colors ${
                    envChoice === 'LIVE'
                      ? 'border-rose-500/60 bg-rose-950/20 text-rose-300'
                      : 'border-slate-800 bg-slate-900/40 text-slate-400 hover:border-slate-700'
                  }`}>
                    <div className="flex items-center gap-2">
                      <input
                        type="radio"
                        name="alpaca_env"
                        value="LIVE"
                        checked={envChoice === 'LIVE'}
                        onChange={() => selectEnvironment('LIVE')}
                        className="text-rose-500 focus:ring-0"
                      />
                      <div>
                        <div className="font-bold text-xs">Live Brokerage</div>
                        <div className="text-[10px] text-slate-400">api.alpaca.markets (Real Capital)</div>
                      </div>
                    </div>
                  </label>
                </div>
              </div>

              {/* REST API Host — allow-listed to the two genuine Alpaca hosts */}
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-300 flex items-center justify-between">
                  <span>REST API Host</span>
                  <span className="text-[10px] text-slate-500 font-mono">
                    {envChoice === 'LIVE' ? 'real capital' : 'paper'}
                  </span>
                </label>
                <input
                  type="text"
                  placeholder="https://paper-api.alpaca.markets"
                  value={baseUrlInput}
                  onChange={(e) => { userTouchedRef.current = true; setBaseUrlInput(e.target.value); }}
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-mono text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                  autoComplete="off"
                  spellCheck="false"
                />
                <p className="text-[10px] text-slate-500">
                  Allowed: <span className="font-mono">https://paper-api.alpaca.markets</span> or <span className="font-mono">https://api.alpaca.markets</span>. The host decides PAPER vs LIVE and is verified by the connection check before saving.
                </p>
              </div>

              {/* API Key ID */}
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-300 flex items-center justify-between">
                  <span>Alpaca API Key ID (ALPACA_API_KEY / APCA_API_KEY_ID)</span>
                  {config?.maskedKey && (
                    <span className="text-[10px] text-slate-500 font-mono">Current: {config.maskedKey}</span>
                  )}
                </label>
                <input
                  type="password"
                  placeholder="PK... or AK..."
                  value={apiKeyInput}
                  onChange={(e) => setApiKeyInput(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-mono text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                  autoComplete="off"
                  spellCheck="false"
                />
              </div>

              {/* API Secret Key */}
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-300">
                  Alpaca Secret Key (ALPACA_API_SECRET / APCA_API_SECRET_KEY)
                </label>
                <input
                  type="password"
                  placeholder="Enter your Alpaca API Secret Key"
                  value={apiSecretInput}
                  onChange={(e) => setApiSecretInput(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-mono text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                  autoComplete="off"
                />
              </div>

              {/* Feedback banner */}
              {saveFeedback && (
                <div className={`rounded-lg p-3 text-xs flex items-center gap-2 ${
                  saveFeedback.ok
                    ? 'bg-emerald-950/60 border border-emerald-500/40 text-emerald-300'
                    : 'bg-rose-950/60 border border-rose-500/40 text-rose-300'
                }`}>
                  {saveFeedback.ok ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertTriangle className="h-4 w-4 shrink-0" />}
                  <span>{saveFeedback.msg}</span>
                </div>
              )}

              {/* Action Buttons */}
              <div className="flex items-center justify-between gap-2 pt-2">
                <div className="flex items-center gap-2">
                  {config?.configured && (
                    <button
                      type="button"
                      onClick={handleTestSavedConnection}
                      disabled={saving}
                      className="flex items-center gap-1.5 rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800 disabled:opacity-50 px-3 py-2 transition-colors text-xs"
                    >
                      <Activity className="h-3.5 w-3.5" />
                      Test Saved Connection
                    </button>
                  )}
                  {canClearStoredKeys && (
                    <button
                      type="button"
                      onClick={handleClearCredentials}
                      disabled={saving}
                      className="flex items-center gap-1.5 rounded-lg border border-rose-900/60 text-rose-400 hover:bg-rose-950/40 px-3 py-2 transition-colors text-xs"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Clear Stored Keys
                    </button>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={saving || !apiKeyInput.trim() || !apiSecretInput.trim()}
                  className="flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-semibold px-4 py-2 text-xs transition-colors"
                >
                  {saving ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                  {saving ? 'Testing with Alpaca...' : 'Test & Save Keys'}
                </button>
              </div>
            </form>
          )}

          {activeTab === 'diagnostics' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-300">
                  Layer-by-Layer Alpaca System Health
                </span>
                <button
                  onClick={runDiagnostics}
                  disabled={diagRunning}
                  className="flex items-center gap-1 rounded bg-slate-800 hover:bg-slate-700 px-2.5 py-1 text-[11px] text-slate-300 transition-colors"
                >
                  <RefreshCw className={`h-3 w-3 ${diagRunning ? 'animate-spin' : ''}`} />
                  Re-run Check
                </button>
              </div>

              {diagError && (
                <div className="rounded-lg border border-rose-500/40 bg-rose-950/40 p-3 text-rose-300 text-xs flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>{diagError}</span>
                </div>
              )}

              {diagRunning && !diagResult && (
                <div className="py-8 text-center text-slate-400 space-y-2">
                  <RefreshCw className="h-6 w-6 animate-spin mx-auto text-indigo-400" />
                  <p>Probing Alpaca REST, WebSocket stream, and account gate...</p>
                </div>
              )}

              {diagResult && (
                <div className="space-y-2">
                  <div className={`p-2.5 rounded-lg font-bold text-xs flex items-center justify-between border ${
                    diagResult.overall === 'HEALTHY'
                      ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300'
                      : diagResult.overall === 'DEGRADED'
                        ? 'bg-amber-950/40 border-amber-500/40 text-amber-300'
                        : 'bg-rose-950/40 border-rose-500/40 text-rose-300'
                  }`}>
                    <span>OVERALL DIAGNOSTIC STATUS</span>
                    <span className="font-mono">{diagResult.overall}</span>
                  </div>

                  <div className="space-y-1.5">
                    {diagResult.layers.map((layer) => (
                      <div
                        key={layer.layer}
                        className="rounded border border-slate-800 bg-[#0A101D] p-2.5 flex items-start justify-between gap-3"
                      >
                        <div className="space-y-0.5">
                          <div className="font-mono text-[11px] font-bold text-slate-200">
                            {layer.layer}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {layer.detail}
                          </div>
                        </div>
                        <span className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[9.5px] font-bold border ${
                          layer.status === 'PASS'
                            ? 'bg-emerald-950/80 text-emerald-300 border-emerald-500/40'
                            : layer.status === 'WARN'
                              ? 'bg-amber-950/80 text-amber-300 border-amber-500/40'
                              : layer.status === 'FAIL'
                                ? 'bg-rose-950/80 text-rose-300 border-rose-500/40'
                                : 'bg-slate-800 text-slate-400 border-slate-700'
                        }`}>
                          {layer.status}
                          {layer.latencyMs !== undefined && ` (${layer.latencyMs}ms)`}
                        </span>
                      </div>
                    ))}
                  </div>

                  {diagResult.hints.length > 0 && (
                    <div className="rounded-lg border border-amber-500/30 bg-amber-950/20 p-3 space-y-1">
                      <div className="font-bold text-amber-300 text-[11px] flex items-center gap-1">
                        <AlertTriangle className="h-3 w-3" />
                        Remediation Hints
                      </div>
                      <ul className="list-disc list-inside text-amber-200/80 text-[10.5px] space-y-0.5">
                        {diagResult.hints.map((hint, i) => (
                          <li key={i}>{hint}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="border-t border-slate-800 px-5 py-3 flex items-center justify-between text-[11px] text-slate-400 bg-slate-900/40">
          <span className="flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-indigo-400" />
            Secrets are handled server-side only with zero browser leakage.
          </span>
          <button
            onClick={onClose}
            className="rounded-lg border border-slate-700 hover:bg-slate-800 px-3 py-1 text-slate-300 hover:text-white transition-colors"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
