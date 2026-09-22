import React, { useCallback, useState } from 'react';
import { Loader2, ShieldAlert, ShieldCheck } from 'lucide-react';
import { getOperatorAuthHeaders } from '../utils/authSession';
import { getCurrentFirebaseUser, signInWithGoogle } from '../services/firebase';

interface KillSwitchBannerProps {
  active: boolean;
  reason?: string | null;
  onRefresh: () => Promise<void> | void;
}

type Action = 'ENABLE' | 'DISABLE';

/**
 * Compact, inline kill-switch latch control (lives in the quota strip, not a
 * full-width banner). Shows the authoritative latch state and lets the operator
 * ENABLE/DISABLE it with a written reason. The server enforces terminal +
 * operator (Google) auth, so this control only dispatches — it never weakens
 * the gate.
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
        setError('Google sign-in cancelled');
      } else if (err?.code === 'auth/popup-blocked') {
        setError('Google popup blocked');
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
      className="flex items-center gap-1.5 shrink-0"
      title={error ?? (active && reason ? `Kill switch active: ${reason}` : undefined)}
    >
      <span
        className={`flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-black uppercase tracking-wide border ${
          active ? 'bg-red-600/90 border-red-400 text-white' : 'bg-slate-700/60 border-slate-500 text-slate-300'
        }`}
      >
        {active ? <ShieldAlert className="w-3 h-3" /> : <ShieldCheck className="w-3 h-3" />}
        {active ? 'Kill ON' : 'Kill OFF'}
      </span>

      <input
        type="text"
        value={reasonInput}
        onChange={(e) => setReasonInput(e.target.value)}
        placeholder="Reason"
        aria-label="Kill switch reason"
        className="w-24 md:w-36 px-1.5 py-0.5 rounded text-[10px] text-slate-100 bg-[#0b101d] border border-slate-600 focus:outline-none focus:border-amber-400 placeholder:text-slate-500"
      />

      <div className="inline-flex rounded overflow-hidden border border-slate-600" role="group" aria-label="Kill switch action">
        <button
          type="button"
          onClick={() => toggleAction('ENABLE')}
          className={`px-1.5 py-0.5 text-[9px] font-black uppercase ${
            action === 'ENABLE' ? 'bg-red-600 text-white' : 'bg-slate-800 text-slate-400 hover:text-slate-200'
          }`}
        >
          On
        </button>
        <button
          type="button"
          onClick={() => toggleAction('DISABLE')}
          className={`px-1.5 py-0.5 text-[9px] font-black uppercase ${
            action === 'DISABLE' ? 'bg-emerald-600 text-slate-950' : 'bg-slate-800 text-slate-400 hover:text-slate-200'
          }`}
        >
          Off
        </button>
      </div>

      <button
        type="button"
        onClick={submit}
        disabled={busy}
        className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase flex items-center gap-0.5 ${
          action === 'ENABLE' ? 'bg-red-600 hover:bg-red-500' : 'bg-emerald-600 hover:bg-emerald-500'
        } disabled:opacity-60 disabled:cursor-not-allowed`}
      >
        {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
        Submit
      </button>

      {error ? (
        <span className="text-amber-300 text-[10px] font-bold whitespace-nowrap" role="status">
          ⚠
        </span>
      ) : null}
    </div>
  );
};
