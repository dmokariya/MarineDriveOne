import React, { useCallback, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { getOperatorAuthHeaders } from '../utils/authSession';
import { getCurrentFirebaseUser, signInWithGoogle } from '../services/firebase';

interface KillSwitchBannerProps {
  active: boolean;
  reason?: string | null;
  onRefresh: () => Promise<void> | void;
}

type Action = 'ENABLE' | 'DISABLE';

/**
 * Persistent, high-visibility emergency latch banner. Rendered whenever the
 * server-authoritative kill switch is latched, so the operator can never mistake
 * "square-off done" for "automatic trading may resume". The latch blocks ALL new
 * automatic entries (SHADOW and LIVE) until an explicit authorized reset.
 *
 * Also provides the single operator control to ENABLE/DISABLE the latch with a
 * written reason. The server enforces terminal + operator auth on the toggle, so
 * this control is display + dispatch only — it never weakens the gate.
 */
export const KillSwitchBanner: React.FC<KillSwitchBannerProps> = ({ active, reason, onRefresh }) => {
  const [reasonInput, setReasonInput] = useState('');
  const [action, setAction] = useState<Action>('DISABLE');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      if (!getCurrentFirebaseUser()) {
        await signInWithGoogle();
      }
      const headers = { 'Content-Type': 'application/json', ...(await getOperatorAuthHeaders()) };
      const res = await fetch('/api/server/kill-switch', {
        method: 'POST',
        headers,
        body: JSON.stringify({ active: action === 'ENABLE', reason: reasonInput.trim(), isGlobalMaster: true })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || data?.success === false) {
        throw new Error(data?.message || data?.error || `Kill switch ${action.toLowerCase()} failed (HTTP ${res.status})`);
      }
      setReasonInput('');
      await onRefresh();
    } catch (err: any) {
      if (err?.code === 'auth/popup-closed-by-user') {
        setError('Google sign-in was cancelled — sign in to arm/disarm the kill switch.');
      } else if (err?.code === 'auth/popup-blocked') {
        setError('Google sign-in popup was blocked — allow popups for this site, then try again.');
      } else {
        setError(err?.message || `Kill switch ${action.toLowerCase()} failed`);
      }
    } finally {
      setBusy(false);
    }
  }, [action, reasonInput, onRefresh]);

  const toggleAction = (next: Action) => {
    setAction(next);
    setError(null);
  };

  return (
    <div
      id="kill-switch-banner"
      role="alert"
      aria-live="assertive"
      className={`border-b-2 text-white px-3 sm:px-6 py-2 text-center relative z-40 ${
        active ? 'bg-red-700 border-red-300' : 'bg-slate-800 border-slate-600'
      }`}
    >
      <div className="max-w-7xl mx-auto font-black uppercase tracking-wider text-xs sm:text-sm">
        {active ? 'KILL SWITCH ACTIVE — AUTO ENTRY BLOCKED' : 'KILL SWITCH DISARMED — AUTO ENTRY PERMITTED'}
      </div>
      {active && reason ? (
        <div className="max-w-7xl mx-auto text-red-100 text-[11px] font-medium mt-0.5 normal-case tracking-normal">
          {reason}
        </div>
      ) : null}

      <div className="max-w-7xl mx-auto mt-1.5 flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-1.5 sm:gap-2">
        <input
          type="text"
          value={reasonInput}
          onChange={(e) => setReasonInput(e.target.value)}
          placeholder="Reason (required for operator record)"
          aria-label="Kill switch reason"
          className="flex-1 min-w-0 rounded px-2 py-1 text-xs text-slate-900 bg-white border border-slate-300 focus:outline-none focus:ring-2 focus:ring-amber-400"
        />
        <div className="inline-flex rounded overflow-hidden border border-white/40" role="group" aria-label="Kill switch action">
          <button
            type="button"
            onClick={() => toggleAction('ENABLE')}
            className={`px-3 py-1 text-[11px] font-bold uppercase tracking-wide ${
              action === 'ENABLE' ? 'bg-red-500 text-white' : 'bg-white/10 text-white/70 hover:bg-white/20'
            }`}
          >
            Enable
          </button>
          <button
            type="button"
            onClick={() => toggleAction('DISABLE')}
            className={`px-3 py-1 text-[11px] font-bold uppercase tracking-wide ${
              action === 'DISABLE' ? 'bg-emerald-600 text-white' : 'bg-white/10 text-white/70 hover:bg-white/20'
            }`}
          >
            Disable
          </button>
        </div>
        <button
          type="button"
          onClick={submit}
          disabled={busy}
          className={`px-3 py-1 text-[11px] font-bold uppercase tracking-wide rounded flex items-center justify-center gap-1 ${
            action === 'ENABLE' ? 'bg-red-600 hover:bg-red-500' : 'bg-emerald-600 hover:bg-emerald-500'
          } disabled:opacity-60 disabled:cursor-not-allowed`}
        >
          {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
          Submit
        </button>
      </div>

      {error ? (
        <div className="max-w-7xl mx-auto text-amber-300 text-[11px] font-medium mt-1 normal-case tracking-normal">
          {error}
        </div>
      ) : null}
    </div>
  );
};
