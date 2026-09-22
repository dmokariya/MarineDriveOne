import React, { useCallback, useEffect, useState } from 'react';
import { Activity, Bell, Cpu, Loader2, PlugZap, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { getTerminalAuthHeaders, getTerminalIdentityStatus } from '../utils/authSession';

type OpsLevel = 'OK' | 'WARN' | 'FAIL' | 'UNKNOWN';

interface OpsLine {
  key: string;
  label: string;
  value: string;
  level: OpsLevel;
  reason?: string;
  recovery?: 'AUTOMATIC' | 'OPERATOR' | 'NONE';
}

interface DiagnosticLayer {
  layer: string;
  status: 'PASS' | 'FAIL' | 'WARN' | 'SKIPPED';
  detail: string;
}

interface RuntimeStatus {
  liveExitMonitor: {
    placementEnabled: boolean;
    placementImplemented: boolean;
    lastCycleAtMs: number | null;
    lastResult: { evaluated: number; breaches: number; alerted: boolean; placed: number } | null;
  };
  learningScheduler: {
    running: boolean;
    lastRunMs: number | null;
    lastRunResult: { success: boolean; outcomesCount: number; error?: string; timestamp: number } | null;
    nextRunMs: number | null;
  };
  guardian: {
    overall: string;
    components: Array<{ component: string; status: string; lastError: string | null }>;
    lastCycleAtMs: number | null;
    summary: string;
  } | null;
  guardianError: string | null;
  observability: {
    telemetryEnabled: boolean;
    exporterConfigured: boolean;
    status: string;
    exporterFailureCount: number;
    tradingEngineStatus: string;
  };
}

const LEVEL_CLASS: Record<OpsLevel, string> = {
  OK: 'text-emerald-300 border-emerald-600/50 bg-emerald-950/40',
  WARN: 'text-amber-300 border-amber-600/50 bg-amber-950/40',
  FAIL: 'text-rose-300 border-rose-600/50 bg-rose-950/40',
  UNKNOWN: 'text-slate-300 border-slate-600/50 bg-slate-900/60'
};

const RECOVERY_LABEL: Record<string, string> = {
  AUTOMATIC: 'Recovery: automatic',
  OPERATOR: 'Recovery: operator action needed',
  NONE: 'Recovery: nothing required'
};

interface OperationsCenterModalProps {
  isOpen: boolean;
  onClose: () => void;
  onFeedback?: (msg: string, isError?: boolean) => void;
  tradingMode: 'SHADOW' | 'LIVE';
  isAutoTrading: boolean;
}

export const OperationsCenterModal: React.FC<OperationsCenterModalProps> = ({
  isOpen,
  onClose,
  onFeedback,
  tradingMode,
  isAutoTrading
}) => {
  const [tab, setTab] = useState<'OPERATIONS' | 'CONNECTIONS' | 'RUNTIME'>('OPERATIONS');
  const [lines, setLines] = useState<OpsLine[]>([]);
  const [buildSha, setBuildSha] = useState<string>('unknown');
  const [overall, setOverall] = useState<OpsLevel>('UNKNOWN');
  const [isLoading, setIsLoading] = useState(false);
  const [alerts, setAlerts] = useState<any>(null);
  const [diagnostic, setDiagnostic] = useState<any>(null);
  const [diagBusy, setDiagBusy] = useState(false);
  const [testBusy, setTestBusy] = useState<string | null>(null);
  const [runtime, setRuntime] = useState<RuntimeStatus | null>(null);

  const loadOps = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetch('/api/operations/status', { headers: { ...getTerminalAuthHeaders() } });
      const data = res.ok ? await res.json() : null;
      if (data?.ok) {
        setLines(Array.isArray(data.lines) ? data.lines : []);
        setBuildSha(String(data.buildSha || 'unknown'));
        setOverall((data.overall as OpsLevel) || 'UNKNOWN');
      }
    } catch {
      // leave the previous readout
    } finally {
      setIsLoading(false);
    }
  }, []);

  const loadAlerts = useCallback(async () => {
    try {
      const res = await fetch('/api/alerts/status', { headers: { ...getTerminalAuthHeaders() } });
      if (res.ok) setAlerts(await res.json());
    } catch {
      // ignore
    }
  }, []);

  const loadRuntime = useCallback(async () => {
    try {
      const res = await fetch('/api/operations/runtime', { headers: { ...getTerminalAuthHeaders() } });
      const data = res.ok ? await res.json() : null;
      if (data?.ok) setRuntime(data as RuntimeStatus);
    } catch {
      // leave the previous readout
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    loadOps();
    loadAlerts();
    loadRuntime();
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      loadOps();
      loadRuntime();
    }, 10_000);
    return () => clearInterval(timer);
  }, [isOpen, loadOps, loadAlerts, loadRuntime]);

  const runDiagnostic = async () => {
    setDiagBusy(true);
    setDiagnostic(null);
    try {
      const res = await fetch('/api/alpaca/diagnose', { headers: { ...getTerminalAuthHeaders() } });
      const data = res.ok ? await res.json() : null;
      if (data?.ok) {
        setDiagnostic(data);
        onFeedback?.(`Alpaca diagnostic: ${data.overall}`);
      } else {
        onFeedback?.(`Diagnostic failed (HTTP ${res.status}).`, true);
      }
    } catch (err: any) {
      onFeedback?.(`Diagnostic error: ${err?.message || 'unknown'}`, true);
    } finally {
      setDiagBusy(false);
    }
  };

  const runTest = async (channel: 'telegram' | 'email') => {
    setTestBusy(channel);
    try {
      const res = await fetch(`/api/alerts/test-${channel}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getTerminalAuthHeaders() }
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) onFeedback?.(`${channel} test alert sent.`);
      else onFeedback?.(`${channel} test failed: ${data?.error || `HTTP ${res.status}`}`, true);
      loadAlerts();
    } catch (err: any) {
      onFeedback?.(`${channel} test error: ${err?.message || 'unknown'}`, true);
    } finally {
      setTestBusy(null);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black/90 backdrop-blur-md z-50 flex items-start sm:items-center justify-center p-2 sm:p-5 font-mono text-xs overflow-y-auto">
      <div className="bg-[#0A101D] border-2 border-cyan-800/70 rounded-md w-full max-w-3xl shadow-2xl overflow-hidden text-gray-200 my-4">
        <div className="bg-[#0D1526] p-3 sm:p-4 border-b border-cyan-900/60 flex items-center justify-between">
          <div className="flex items-center space-x-2.5 min-w-0">
            <div className="p-2 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-600/50">
              <Activity className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-black text-cyan-100 uppercase tracking-wider truncate">Operations Center</h2>
              <p className="text-[10px] text-cyan-300/70 truncate">
                build {buildSha} · {tradingMode} · autotrader {isAutoTrading ? 'requested ON' : 'requested OFF'}
              </p>
            </div>
          </div>
          <div className="flex items-center space-x-1.5">
            <button
              onClick={() => { loadOps(); loadAlerts(); }}
              className="p-1.5 bg-gray-800 hover:bg-gray-700 text-gray-300 rounded border border-gray-600"
              title="Refresh"
            >
              {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
            </button>
            <button onClick={onClose} className="p-1.5 bg-gray-800 hover:bg-gray-700 text-gray-300 rounded border border-gray-600">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex border-b border-cyan-900/50 bg-[#0B132B]">
          {(['OPERATIONS', 'CONNECTIONS', 'RUNTIME'] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`flex-1 px-3 py-2 text-[11px] font-black uppercase tracking-wider ${tab === t ? 'text-cyan-200 bg-cyan-950/40 border-b-2 border-cyan-400' : 'text-slate-400 hover:text-slate-200'}`}
            >
              {t === 'OPERATIONS' ? <Activity className="w-3.5 h-3.5 inline mr-1.5" /> : t === 'CONNECTIONS' ? <PlugZap className="w-3.5 h-3.5 inline mr-1.5" /> : <Cpu className="w-3.5 h-3.5 inline mr-1.5" />}
              {t}
            </button>
          ))}
        </div>

        <div className="p-3 sm:p-4 max-h-[70vh] overflow-y-auto space-y-2">
          {tab === 'OPERATIONS' && (
            <>
              <div className={`px-3 py-2 rounded border text-[11px] font-black ${LEVEL_CLASS[overall]}`}>
                SYSTEM: {overall === 'OK' ? 'ALL SYSTEMS NOMINAL' : overall === 'WARN' ? 'DEGRADED — see reasons' : overall === 'FAIL' ? 'ACTION REQUIRED — see reasons' : 'STATUS UNKNOWN'}
              </div>
              {lines.length === 0 && <div className="text-slate-400 text-[11px]">No operational readout yet.</div>}
              {lines.map((line) => (
                <div key={line.key} className={`px-3 py-2 rounded border ${LEVEL_CLASS[line.level]}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] uppercase tracking-wider text-slate-400">{line.label}</span>
                    <span className="font-black">{line.value}</span>
                  </div>
                  {line.reason && <div className="text-[10px] text-slate-400 mt-1">{line.reason}</div>}
                  {line.recovery && line.level !== 'OK' && (
                    <div className="text-[9.5px] text-slate-500 mt-0.5">{RECOVERY_LABEL[line.recovery]}</div>
                  )}
                </div>
              ))}
            </>
          )}

          {tab === 'CONNECTIONS' && (
            <>
              <div className="px-3 py-2 rounded border border-slate-700 bg-slate-900/60 space-y-1.5">
                <div className="text-[10px] uppercase tracking-wider text-slate-400">Terminal &amp; Google identity</div>
                {(() => {
                  const identity = getTerminalIdentityStatus();
                  return (
                    <>
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-400">Terminal session</span>
                        <span className={`font-black ${identity.terminalSessionActive ? 'text-emerald-300' : 'text-rose-400'}`}>
                          {identity.terminalSessionActive ? 'OK' : 'MISSING'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-400">Google identity</span>
                        <span className={`font-black ${identity.googleIdentityActive ? 'text-emerald-300' : 'text-amber-400'}`}>
                          {identity.googleIdentityActive ? 'ACTIVE' : 'INACTIVE'}
                        </span>
                      </div>
                      {identity.googleEmail && (
                        <div className="text-[10px] text-slate-500 truncate" title={identity.googleEmail}>{identity.googleEmail}</div>
                      )}
                      {!identity.googleIdentityActive && (
                        <div className="text-[10px] text-amber-400/80">Operator-gated actions (credential save, kill switch) will 401 until you sign in with Google.</div>
                      )}
                    </>
                  );
                })()}
              </div>

              <div className="px-3 py-2 rounded border border-slate-700 bg-slate-900/60 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-slate-400">Alpaca (server-side credentials)</div>
                    <div className="text-[10px] text-slate-500">Secrets never leave the server; this only runs a layered probe.</div>
                  </div>
                  <button
                    onClick={runDiagnostic}
                    disabled={diagBusy}
                    className="shrink-0 px-3 py-1.5 bg-cyan-700 hover:bg-cyan-600 disabled:opacity-50 text-white font-bold rounded text-[10.5px] border border-cyan-400/40 flex items-center space-x-1.5"
                  >
                    {diagBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
                    <span>TEST ALPACA CONNECTION</span>
                  </button>
                </div>
                {diagnostic && (
                  <div className="space-y-1 pt-1">
                    <div className="text-[10px] font-black text-slate-300">
                      RESULT: {diagnostic.overall} · {diagnostic.environment?.env} · {diagnostic.environment?.dataFeed}
                    </div>
                    {diagnostic.layers?.map((l: DiagnosticLayer) => (
                      <div key={l.layer} className="text-[10px] flex items-start gap-2">
                        <span className={
                          l.status === 'PASS' ? 'text-emerald-400' : l.status === 'FAIL' ? 'text-rose-400' : l.status === 'SKIPPED' ? 'text-slate-500' : 'text-amber-400'
                        }>{l.status}</span>
                        <span className="text-slate-400">{l.layer}</span>
                        <span className="text-slate-300 flex-1">{l.detail}</span>
                      </div>
                    ))}
                    {diagnostic.hints?.length > 0 && (
                      <ul className="text-[10px] text-amber-300 list-disc pl-4 pt-1 space-y-0.5">
                        {diagnostic.hints.map((h: string, i: number) => <li key={i}>{h}</li>)}
                      </ul>
                    )}
                  </div>
                )}
              </div>

              <div className="px-3 py-2 rounded border border-slate-700 bg-slate-900/60 space-y-2">
                <div className="text-[10px] uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                  <Bell className="w-3.5 h-3.5" /> Alerts (Telegram + email share one pipeline)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {(['telegram', 'email'] as const).map((channel) => {
                    const info = alerts?.channels?.find((c: any) => c.channel === channel);
                    return (
                      <div key={channel} className="border border-slate-700 rounded p-2 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] uppercase font-black text-slate-300">{channel}</span>
                          <span className={info?.configured ? 'text-emerald-400 text-[10px]' : 'text-amber-400 text-[10px]'}>
                            {info?.configured ? 'CONFIGURED' : 'NOT CONFIGURED'}
                          </span>
                        </div>
                        <div className="text-[9.5px] text-slate-500">{info?.detail}</div>
                        <button
                          onClick={() => runTest(channel)}
                          disabled={!info?.configured || testBusy !== null}
                          className="w-full px-2 py-1 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 font-bold rounded text-[10px] border border-slate-600 flex items-center justify-center space-x-1.5"
                        >
                          {testBusy === channel ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
                          <span>TEST {channel.toUpperCase()}</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
                <div className="text-[9.5px] text-slate-500">
                  delivered {alerts?.delivered ?? 0} · failed {alerts?.failed ?? 0} · dropped {alerts?.dropped ?? 0}
                  {alerts?.lastError ? ` · last error: ${alerts.lastError}` : ''}
                </div>
              </div>

              <div className="px-3 py-2 rounded border border-slate-700 bg-slate-900/60">
                <div className="text-[10px] uppercase tracking-wider text-slate-400">Market data entitlement & persistence</div>
                <div className="text-[10px] text-slate-400 pt-1">
                  {lines.filter((l) => ['entitlement', 'persistence', 'feed'].includes(l.key)).map((l) => (
                    <div key={l.key}>{l.label}: <span className="text-slate-200 font-bold">{l.value}</span>{l.reason ? ` — ${l.reason}` : ''}</div>
                  ))}
                </div>
              </div>
            </>
          )}

          {tab === 'RUNTIME' && (
            <>
              <div className="px-3 py-2 rounded border border-slate-700 bg-slate-900/60 space-y-2">
                <div className="text-[10px] uppercase tracking-wider text-slate-400">LIVE exit monitor (30s, no-browser observability)</div>
                {runtime?.liveExitMonitor ? (
                  <>
                    <div className="flex items-center gap-2 text-[10px]">
                      <span className={runtime.liveExitMonitor.placementImplemented ? 'text-amber-300 font-bold' : 'text-slate-400 font-bold'}>
                        {runtime.liveExitMonitor.placementImplemented ? 'AUTO-EXIT ENABLED' : 'OBSERVATION ONLY'}
                      </span>
                      <span className="text-slate-500">·</span>
                      <span className="text-slate-400">
                        last cycle {runtime.liveExitMonitor.lastCycleAtMs ? `${Math.round((Date.now() - runtime.liveExitMonitor.lastCycleAtMs) / 1000)}s ago` : 'never'}
                      </span>
                    </div>
                    {runtime.liveExitMonitor.lastResult && (
                      <div className="grid grid-cols-4 gap-1.5 text-[10px]">
                        <div className="bg-slate-950/50 rounded p-1.5"><div className="text-slate-500">EVALUATED</div><div className="font-bold text-white">{runtime.liveExitMonitor.lastResult.evaluated}</div></div>
                        <div className="bg-slate-950/50 rounded p-1.5"><div className="text-slate-500">BREACHES</div><div className={`font-bold ${runtime.liveExitMonitor.lastResult.breaches > 0 ? 'text-rose-300' : 'text-white'}`}>{runtime.liveExitMonitor.lastResult.breaches}</div></div>
                        <div className="bg-slate-950/50 rounded p-1.5"><div className="text-slate-500">ALERTED</div><div className="font-bold text-white">{runtime.liveExitMonitor.lastResult.alerted ? 'YES' : 'NO'}</div></div>
                        <div className="bg-slate-950/50 rounded p-1.5"><div className="text-slate-500">PLACED</div><div className="font-bold text-white">{runtime.liveExitMonitor.lastResult.placed}</div></div>
                      </div>
                    )}
                    {!runtime.liveExitMonitor.placementImplemented && (
                      <div className="text-[9.5px] text-slate-500">Set ALPACA_SERVER_LIVE_EXITS=true to enable automatic reduce-only exits (after a dedicated test).</div>
                    )}
                  </>
                ) : (
                  <div className="text-[10px] text-slate-500">No live-exit monitor readout yet.</div>
                )}
              </div>

              <div className="px-3 py-2 rounded border border-slate-700 bg-slate-900/60 space-y-2">
                <div className="text-[10px] uppercase tracking-wider text-slate-400">Learning scheduler (15-min, market-hours gated)</div>
                {runtime?.learningScheduler ? (
                  <>
                    <div className="flex items-center gap-2 text-[10px]">
                      <span className={runtime.learningScheduler.running ? 'text-emerald-300 font-bold' : 'text-slate-400 font-bold'}>
                        {runtime.learningScheduler.running ? 'RUNNING' : 'STOPPED'}
                      </span>
                      <span className="text-slate-500">·</span>
                      <span className="text-slate-400">
                        last run {runtime.learningScheduler.lastRunMs ? `${Math.round((Date.now() - runtime.learningScheduler.lastRunMs) / 1000)}s ago` : 'never'}
                      </span>
                      {runtime.learningScheduler.nextRunMs && (
                        <span className="text-slate-500">· next {runtime.learningScheduler.nextRunMs > Date.now() ? `in ${Math.round((runtime.learningScheduler.nextRunMs - Date.now()) / 1000)}s` : 'due'}</span>
                      )}
                    </div>
                    {runtime.learningScheduler.lastRunResult && (
                      <div className="text-[10px] flex items-center gap-2">
                        <span className={runtime.learningScheduler.lastRunResult.success ? 'text-emerald-300 font-bold' : 'text-rose-300 font-bold'}>
                          {runtime.learningScheduler.lastRunResult.success ? 'OK' : 'FAILED'}
                        </span>
                        <span className="text-slate-400">outcomes {runtime.learningScheduler.lastRunResult.outcomesCount}</span>
                        {runtime.learningScheduler.lastRunResult.error && <span className="text-rose-300 truncate">{runtime.learningScheduler.lastRunResult.error}</span>}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="text-[10px] text-slate-500">No learning-scheduler readout yet.</div>
                )}
              </div>

              <div className="px-3 py-2 rounded border border-slate-700 bg-slate-900/60 space-y-2">
                <div className="text-[10px] uppercase tracking-wider text-slate-400">Session guardian (server-side component health)</div>
                {runtime?.guardianError ? (
                  <div className="text-[10px] text-rose-300">{runtime.guardianError}</div>
                ) : runtime?.guardian ? (
                  <>
                    <div className="text-[10px] font-bold text-slate-200">OVERALL: {runtime.guardian.overall}</div>
                    <div className="grid gap-1.5">
                      {runtime.guardian.components.map((c) => {
                        const tone = c.status === 'HEALTHY' ? 'text-emerald-300' : c.status === 'DEGRADED' || c.status === 'UNKNOWN' ? 'text-amber-300' : 'text-rose-300';
                        return (
                          <div key={c.component} className="flex items-center justify-between text-[10px]">
                            <span className="text-slate-400">{c.component}</span>
                            <span className={`font-bold ${tone}`}>{c.status}</span>
                          </div>
                        );
                      })}
                    </div>
                    {runtime.guardian.components.some((c) => c.lastError) && (
                      <div className="text-[9.5px] text-slate-500 pt-1 border-t border-slate-800">
                        {runtime.guardian.components.filter((c) => c.lastError).map((c) => <div key={c.component}>{c.component}: {c.lastError}</div>)}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="text-[10px] text-slate-500">No guardian readout yet.</div>
                )}
              </div>

              <div className="px-3 py-2 rounded border border-slate-700 bg-slate-900/60 space-y-1.5">
                <div className="text-[10px] uppercase tracking-wider text-slate-400">Observability / telemetry (OTLP)</div>
                {runtime?.observability ? (
                  <>
                    <div className="flex items-center justify-between text-[10px]">
                      <span className="text-slate-400">Telemetry</span>
                      <span className={runtime.observability.telemetryEnabled ? 'text-emerald-300 font-bold' : 'text-slate-400 font-bold'}>{runtime.observability.telemetryEnabled ? 'ENABLED' : 'DISABLED'}</span>
                    </div>
                    <div className="flex items-center justify-between text-[10px]">
                      <span className="text-slate-400">Exporter</span>
                      <span className={runtime.observability.exporterConfigured ? 'text-emerald-300 font-bold' : 'text-amber-300 font-bold'}>{runtime.observability.exporterConfigured ? 'CONFIGURED' : 'NOT CONFIGURED'}</span>
                    </div>
                    <div className="flex items-center justify-between text-[10px]">
                      <span className="text-slate-400">Status</span>
                      <span className="font-bold text-slate-200">{runtime.observability.status}</span>
                    </div>
                    <div className="flex items-center justify-between text-[10px]">
                      <span className="text-slate-400">Exporter failures</span>
                      <span className={`font-bold ${runtime.observability.exporterFailureCount > 0 ? 'text-rose-300' : 'text-slate-200'}`}>{runtime.observability.exporterFailureCount}</span>
                    </div>
                    <div className="text-[9.5px] text-slate-500">{runtime.observability.tradingEngineStatus}</div>
                  </>
                ) : (
                  <div className="text-[10px] text-slate-500">No observability readout yet.</div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
