import React from 'react';

interface KillSwitchBannerProps {
  active: boolean;
  reason?: string | null;
}

/**
 * Persistent, high-visibility emergency latch banner. Rendered whenever the
 * server-authoritative kill switch is latched, so the operator can never mistake
 * "square-off done" for "automatic trading may resume". The latch blocks ALL new
 * automatic entries (SHADOW and LIVE) until an explicit authorized reset.
 */
export const KillSwitchBanner: React.FC<KillSwitchBannerProps> = ({ active, reason }) => {
  if (!active) return null;
  return (
    <div
      id="kill-switch-banner"
      role="alert"
      aria-live="assertive"
      className="bg-red-700 border-b-2 border-red-300 text-white px-3 sm:px-6 py-2 text-center relative z-40"
    >
      <div className="max-w-7xl mx-auto font-black uppercase tracking-wider text-xs sm:text-sm">
        KILL SWITCH ACTIVE — AUTO ENTRY BLOCKED
      </div>
      {reason ? (
        <div className="max-w-7xl mx-auto text-red-100 text-[11px] font-medium mt-0.5 normal-case tracking-normal">
          {reason}
        </div>
      ) : null}
    </div>
  );
};
