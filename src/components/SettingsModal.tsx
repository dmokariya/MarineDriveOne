import React, { useState } from 'react';
import { X, Settings, Check, RotateCcw, AlertTriangle } from 'lucide-react';
import {
  SETTING_TABS,
  SETTINGS_BY_GROUP,
  TerminalSettingMeta,
  SettingTabId,
  SettingLevel
} from '../config/terminalSettings.js';
import {
  getSettingsSnapshot,
  writeSetting,
  SettingValue,
  defaultSettingValue
} from '../utils/terminalSettingsStore.js';
import type { ShadowCapacityReport } from '../utils/autoTraderCapacityReport.js';
import { isWiredSetting } from '../config/terminalSettings.js';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onFeedback?: (msg: string, isError?: boolean) => void;
  capacity?: ShadowCapacityReport | null;
}

const LEVEL_STYLES: Record<SettingLevel, { dot: string; badge: string; label: string }> = {
  GREEN: { dot: 'bg-emerald-400', badge: 'text-emerald-300 border-emerald-500/40', label: 'SAFE' },
  AMBER: { dot: 'bg-amber-400', badge: 'text-amber-300 border-amber-500/50', label: 'CONFIRM' },
  RED: { dot: 'bg-rose-500', badge: 'text-rose-300 border-rose-600/50', label: 'LOCKED' }
};

const OPTION_LISTS: Record<string, string[]> = {
  'ui.notificationPosition': ['top', 'bottom-right', 'compact'],
  'diag.blockedReasonToast': ['always', 'important-only', 'muted'],
  'shadow.expiredRefresh': ['recalibrate', 'discard', 'block'],
  'shadow.explorationBucket': ['CORE', 'EXPLORATION', 'CHALLENGER'],
  'live.eodSquareOff': ['auto-square-off', 'manual-on-approval', 'market-on-close']
};

function renderControl(meta: TerminalSettingMeta, value: SettingValue, onChange: (key: string, v: SettingValue) => void) {
  const options = OPTION_LISTS[meta.key];
  if (typeof value === 'boolean') {
    return (
      <button
        onClick={() => onChange(meta.key, !value)}
        className={`shrink-0 w-10 h-5 rounded-full relative transition-colors ${value ? 'bg-emerald-500' : 'bg-slate-600'}`}
        title={value ? 'On' : 'Off'}
      >
        <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white transition-all ${value ? 'left-5' : 'left-0.5'}`} />
      </button>
    );
  }
  if (options) {
    return (
      <select
        value={String(value)}
        onChange={(e) => onChange(meta.key, e.target.value)}
        className="bg-[#0B0F19] border border-[#2A3441] text-gray-200 text-[11px] rounded px-2 py-1"
      >
        {options.map((o) => (
          <option key={o} value={o}>{o}</option>
        ))}
      </select>
    );
  }
  if (typeof value === 'number') {
    return (
      <input
        type="number"
        value={value}
        min={0}
        onChange={(e) => onChange(meta.key, Number(e.target.value))}
        className="bg-[#0B0F19] border border-[#2A3441] text-gray-200 text-[11px] rounded px-2 py-1 w-20"
      />
    );
  }
  if (Array.isArray(value)) {
    return (
      <div className="flex flex-wrap justify-end gap-1 max-w-[220px]">
        {value.map((v) => (
          <span key={v} className="text-[9.5px] px-1.5 py-0.5 bg-slate-800 border border-slate-700 text-gray-300 rounded">{v}</span>
        ))}
      </div>
    );
  }
  return <span className="text-gray-400 text-[11px]">{String(value)}</span>;
}

interface SettingRowProps {
  key?: string;
  meta: TerminalSettingMeta;
  value?: SettingValue;
  onChange: (key: string, v: SettingValue) => void;
}

function SettingRow({ meta, value, onChange }: SettingRowProps) {
  const level = LEVEL_STYLES[meta.level];
  const isLocked = !meta.editable || meta.level === 'RED';
  const wired = isWiredSetting(meta.key);
  return (
    <div className={`flex items-start justify-between gap-3 py-2 px-3 rounded border border-[#1F2937] ${isLocked ? 'bg-rose-950/20' : 'hover:bg-white/5'}`}>
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className={`w-2.5 h-2.5 rounded-full ${level.dot} shrink-0`} title={level.label} />
          <span className="text-gray-200 text-[12px] font-semibold">{meta.label}</span>
          <span className={`text-[8.5px] px-1.5 py-0.5 rounded border font-bold ${level.badge}`}>{level.label}</span>
          {!isLocked && (
            <span className={`text-[8.5px] px-1.5 py-0.5 rounded border font-bold ${wired ? 'text-sky-300 border-sky-500/40' : 'text-slate-400 border-slate-600/50'}`}>
              {wired ? 'WIRED' : 'STAGED'}
            </span>
          )}
        </div>
        <p className="text-gray-400 text-[10.5px] mt-0.5 leading-snug">{meta.description}</p>
      </div>
      <div className="shrink-0 flex items-center gap-2">
        {isLocked ? (
          <span className="text-[10px] text-rose-400 font-bold whitespace-nowrap">CONSTITUTIONAL</span>
        ) : (
          renderControl(meta, value === undefined ? defaultSettingValue(meta.key) : value, onChange)
        )}
      </div>
    </div>
  );
}

export function SettingsModal({ isOpen, onClose, onFeedback, capacity }: SettingsModalProps) {
  const [activeTab, setActiveTab] = useState<SettingTabId>('ui');
  const [draft, setDraft] = useState<Record<string, SettingValue>>(() => {
    const s = getSettingsSnapshot();
    return { ...s.values };
  });

  if (!isOpen) return null;

  const change = (key: string, v: SettingValue) => setDraft((d) => ({ ...d, [key]: v }));

  const isDirty = (key: string): boolean => JSON.stringify(getSettingsSnapshot().get(key)) !== JSON.stringify(draft[key]);

  const saveAll = () => {
    let written = 0;
    const dirtyKeys = Object.keys(draft).filter((key) => isDirty(key));
    for (const key of dirtyKeys) {
      if (writeSetting(key, draft[key] as SettingValue)) written++;
    }
    // MD-CFG-02: be honest about staged settings that are persisted but not yet
    // read by the runtime — do not imply they took effect.
    const staged = dirtyKeys.filter((key) => !isWiredSetting(key)).length;
    window.dispatchEvent(new CustomEvent('marinedrive-settings-changed'));
    onFeedback?.(staged > 0
      ? `⚙️ Saved ${written} preference(s). ${staged} are STAGED — persisted but not yet applied at runtime.`
      : `⚙️ Settings saved (${written} preferences).`);
  };

  const resetAll = () => {
    const s = getSettingsSnapshot();
    setDraft({ ...s.values });
    window.dispatchEvent(new CustomEvent('marinedrive-settings-changed'));
    onFeedback?.('⚙️ Settings reset to defaults.');
  };

  const dirtyCount = Object.keys(draft).filter(isDirty).length;

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 p-3" onClick={onClose}>
      <div
        className="bg-[#0B0F19] border border-[#2A3441] rounded-xl shadow-2xl w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#1F2937] bg-[#111827]">
          <div className="flex items-center gap-2">
            <Settings className="w-4 h-4 text-amber-400" />
            <h2 className="text-sm font-black text-white uppercase tracking-wider">Terminal Settings</h2>
          </div>
          <button
            onClick={onClose}
            className="flex items-center gap-1 bg-slate-800 hover:bg-slate-700 text-gray-200 px-2.5 py-1.5 rounded text-[11px]"
            title="Close Settings"
          >
            <X className="w-3.5 h-3.5" /> Close
          </button>
        </div>

        {/* Tabs */}
        <div className="flex flex-wrap gap-1.5 px-4 py-2 border-b border-[#1F2937] bg-[#0E1420]">
          {SETTING_TABS.map((tab) => {
            const isActive = tab.id === activeTab;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`px-2.5 py-1.5 rounded text-[11px] font-bold transition-colors ${isActive ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40' : 'bg-slate-800/60 text-gray-400 border border-transparent hover:text-gray-200'}`}
              >
                <span className="mr-1">{tab.icon}</span>
                {tab.title}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
          {(() => {
            const tab = SETTING_TABS.find((t) => t.id === activeTab)!;
            const tabItems = tab.id === 'storage'
              ? [...(SETTINGS_BY_GROUP['storage'] || []), ...(SETTINGS_BY_GROUP['observability'] || [])]
              : SETTINGS_BY_GROUP[tab.id] || [];
            return (
              <>
                <p className="text-gray-400 text-[11px] italic">{tab.description}</p>
                {activeTab === 'shadow' && capacity && (
                  <div className={`rounded border p-2.5 text-[11px] leading-relaxed ${capacity.capacityEligible ? 'border-emerald-600/50 bg-emerald-950/30' : 'border-rose-700/60 bg-rose-950/30'}`}>
                    <div className="font-bold uppercase tracking-wide mb-1.5 text-white">Shadow Capacity Status</div>
                    <div className="flex flex-wrap gap-x-5 gap-y-1 text-gray-200">
                      <span>Open Shadow <b>{capacity.openShadowTotal}</b>/<b>{capacity.maxShadowBook}</b></span>
                      <span>Open Auto <b>{capacity.openAutomatedShadow}</b>/<b>{capacity.configuredCapacity}</b></span>
                      <span>Auto slots left <b>{capacity.remainingAutoSlots}</b></span>
                      <span>Session {capacity.remainingQuota === null ? 'unlimited' : `${capacity.remainingQuota} left`}</span>
                      <span>Heat <b>{capacity.heatPct === null ? '—' : `${capacity.heatPct.toFixed(1)}%`}</b></span>
                    </div>
                    {capacity.capacityReason && (
                      <div className="mt-1.5 text-rose-300 font-semibold">
                        ⛔ {capacity.capacityReason}
                      </div>
                    )}
                    {capacity.capacityEligible && (
                      <div className="mt-1.5 text-emerald-300 font-semibold">✓ Capacity-eligible. New Shadow candidates may proceed.</div>
                    )}
                    <div className="mt-1 text-gray-500">Configured capacity cannot be raised here; edit the guarded AutoTrader panel (navbar) or code review.</div>
                  </div>
                )}
                {tabItems.length === 0 && (
                  <p className="text-gray-400 text-[12px]">No settings in this section yet.</p>
                )}
                <div className="space-y-2">
                  {tabItems.map((meta) => (
                    <SettingRow
                      key={meta.key}
                      meta={meta}
                      value={meta.key in draft ? draft[meta.key] : undefined}
                      onChange={change}
                    />
                  ))}
                </div>
              </>
            );
          })()}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-4 py-3 border-t border-[#1F2937] bg-[#111827]">
          <div className="flex items-center gap-2 text-[10.5px] text-gray-400">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
            <span>Wire = applied to UI now · Staged = stored safely, execution wiring planned · RED = constitutional, read-only.</span>
          </div>
          <div className="flex items-center gap-2">
            {dirtyCount > 0 && (
              <span className="text-[10.5px] text-amber-300 font-bold">{dirtyCount} unsaved</span>
            )}
            <button
              onClick={resetAll}
              className="flex items-center gap-1 bg-slate-800 hover:bg-slate-700 text-gray-200 px-3 py-1.5 rounded text-[11px]"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Reset
            </button>
            <button
              onClick={saveAll}
              className="flex items-center gap-1 bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-1.5 rounded text-[11px] font-bold"
            >
              <Check className="w-3.5 h-3.5" /> Save
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
