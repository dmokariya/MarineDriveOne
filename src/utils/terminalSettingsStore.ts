/**
 * MarineDrive terminal settings store.
 *
 * A small, bounded localStorage-backed store for *client-side UI/diagnostic
 * display preferences only*. It never stores secrets, tokens, account
 * identifiers, or private trade data. It holds no trading, risk, or learning
 * authority — editing a value here never changes execution behavior; settings
 * that represent guarded constitutional rules are surfaced as read-only.
 *
 * Storage rules:
 *  - Single bounded key namespace `marinedrive_settings_v1`.
 *  - Only keys whose schema marks `editable:true` are ever written.
 *  - Reads parse defensively and fall back to schema defaults.
 */

import { TERMINAL_SETTINGS } from '../config/terminalSettings.js';

const STORAGE_KEY = 'marinedrive_settings_v1';
const MAX_BYTES = 16 * 1024;

export type SettingValue = boolean | number | string | string[];

/** Canonical defaultValue for a setting key (safe, non-trading defaults). */
export function defaultSettingValue(key: string): SettingValue {
  switch (key) {
    // Booleans defaulting to TRUE for display-focused preferences.
    case 'ui.clickCardOpensDetails':
    case 'ui.showResearchButtons':
    case 'ui.showQuantLab':
    case 'ui.showOptionChainMatrix':
    case 'ui.showLearningHealth':
    case 'diag.showAutoTraderPanel':
    case 'diag.showCapacityReport':
    case 'diag.showQuoteCoverage':
    case 'diag.showStaleQuoteWarnings':
    case 'diag.showExpiredSetupWarnings':
    case 'shadow.autotraderEnabled':
    case 'shadow.allowLowScore':
    case 'shadow.allowNegativeEV':
    case 'shadow.includeVerifiedManual':
    case 'quote.useWebSocket':
    case 'quote.useHttpPolling':
    case 'quote.prioritizeOpenPositions':
    case 'quote.prioritizeAutoTraderCandidates':
    case 'learning.reportsEnabled':
    case 'learning.includeRejectedInReplay':
    case 'learning.showResearchOnlyRankings':
    case 'learning.showChampionChallenger':
    case 'storage.useLocalStorage':
    case 'storage.useServerSqlite':
    case 'storage.useFirestore':
    case 'storage.retryFailedCloudWrites':
    case 'storage.exportBeforeCleanup':
    case 'storage.telemetryEnabled':
    case 'storage.localDiagnosticsEnabled':
    case 'storage.regressionCaptureEnabled':
    case 'observability.showWebSocketHealth':
      return true;

    // Booleans defaulting to FALSE (opt-in or dormant controls / actions).
    case 'ui.compactMode':
    case 'ui.mobileCompactMode':
    case 'ui.tradeCardDefaultCollapsed':
    case 'learning.exportLearningData':
    case 'learning.resetUnverifiedRecords':
    case 'security.lockTerminal':
    case 'security.changePassword':
    case 'security.requireUnlockBeforeLive':
    case 'security.requireUnlockBeforeExport':
    case 'security.clearSessionSecrets':
    case 'security.reconnectZerodha':
    case 'security.showServerIp':
    case 'live.autotraderEnabled':
    case 'live.manualApprovalBeforeOrder':
    case 'live.reconcileRequired':
    case 'live.marketSessionOnly':
    case 'storage.exportDiagnostics':
    case 'storage.clearOldDiagnostics':
      return false;

    // Numerical defaults (bounded, display/diagnostic only).
    case 'diag.refreshIntervalSec':
      return 10;
    case 'shadow.targetEvidenceCount':
      return 100;
    case 'shadow.maxTotalBook':
      return 15;
    case 'shadow.maxAutoOpen':
      return 10;
    case 'shadow.maxNewPerCycle':
      return 3;
    case 'shadow.staleTimeout':
      return 45;
    case 'shadow.duplicateCooldown':
      return 5;
    case 'quote.refreshIntervalMs':
      return 3000;
    case 'quote.maxSymbolsPerRequest':
      return 200;
    case 'learning.evidenceSampleTarget':
      return 100;
    case 'security.sessionTimeoutMin':
      return 15;
    case 'live.maxOpenPositions':
      return 5;
    case 'live.maxTradesPerDay':
      return 10;
    case 'live.maxCapitalPerTrade':
      return 50000;
    case 'live.riskPerTradePct':
      return 1;
    case 'live.dailyLossLimitPct':
      return 0.8;
    case 'storage.maxJournalRecords':
      return 300;
    case 'storage.maxRejectedRecords':
      return 300;
    case 'storage.maxTelemetryRecords':
      return 200;

    // String-typed defaults.
    case 'ui.notificationPosition':
      return 'bottom-right';
    case 'diag.blockedReasonToast':
      return 'important-only';
    case 'shadow.expiredRefresh':
      return 'recalibrate';
    case 'shadow.explorationBucket':
      return 'EXPLORATION';
    case 'live.eodSquareOff':
      return 'auto-square-off';
    case 'quote.universe':
      return ['SPY', 'QQQ', 'DIA', 'IWM', 'XLK', 'XLF'];
    default:
      return false;
  }
}

export interface SettingsSnapshot {
  values: Record<string, SettingValue>;
  isEditable: (key: string) => boolean;
  get: (key: string) => SettingValue;
}

function isEditableKey(key: string): boolean {
  return TERMINAL_SETTINGS.some((s) => s.key === key && s.editable);
}

function safeGetStorage(): Storage | null {
  try {
    if (typeof window === 'undefined') return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Read the bounded settings record defensively; strips non-editable/invalid keys. */
export function readSettings(): Record<string, SettingValue> {
  const store = safeGetStorage();
  if (!store) return {};
  try {
    const raw = store.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, SettingValue> = {};
    for (const key of Object.keys(parsed)) {
      if (!isEditableKey(key)) continue;
      const v = parsed[key];
      if (typeof v === 'boolean' || typeof v === 'number' || typeof v === 'string') out[key] = v as SettingValue;
      else if (Array.isArray(v) && v.every((x) => typeof x === 'string')) out[key] = v as string[];
    }
    return out;
  } catch {
    return {};
  }
}

/** Persist an editable key/value, bounded, never storing secrets. */
export function writeSetting(key: string, value: SettingValue): boolean {
  if (!isEditableKey(key)) return false;
  const store = safeGetStorage();
  if (!store) return false;
  const merged = { ...readSettings(), [key]: value };
  try {
    const serialized = JSON.stringify(merged);
    if (serialized.length > MAX_BYTES) return false;
    store.setItem(STORAGE_KEY, serialized);
    return true;
  } catch {
    return false;
  }
}

/** Canonical snapshot with merged defaults + a safe getter. */
export function getSettingsSnapshot(): SettingsSnapshot {
  const stored = readSettings();
  const values: Record<string, SettingValue> = {};
  for (const s of TERMINAL_SETTINGS) {
    if (!s.editable) continue;
    values[s.key] = s.key in stored ? (stored[s.key] as SettingValue) : defaultSettingValue(s.key);
  }
  return {
    values,
    isEditable: (key) => isEditableKey(key),
    get: (key) => (key in values ? values[key] : defaultSettingValue(key))
  };
}

/** Convenient typed getter for editable UI/diagnostic display flags. */
export interface UiFlags {
  compactMode: boolean;
  mobileCompactMode: boolean;
  tradeCardDefaultCollapsed: boolean;
  clickCardOpensDetails: boolean;
  showResearchButtons: boolean;
  showQuantLab: boolean;
  showOptionChainMatrix: boolean;
  showLearningHealth: boolean;
  notificationPosition: string;
  blockedReasonToast: string;
  showAutoTraderPanel: boolean;
  showCapacityReport: boolean;
  diagnosticsRefreshIntervalSec: number;
}

export function readUiFlags(): UiFlags {
  const snap = getSettingsSnapshot();
  return {
    compactMode: snap.get('ui.compactMode') === true,
    mobileCompactMode: snap.get('ui.mobileCompactMode') === true,
    tradeCardDefaultCollapsed: snap.get('ui.tradeCardDefaultCollapsed') === true,
    clickCardOpensDetails: snap.get('ui.clickCardOpensDetails') === true,
    showResearchButtons: snap.get('ui.showResearchButtons') === true,
    showQuantLab: snap.get('ui.showQuantLab') === true,
    showOptionChainMatrix: snap.get('ui.showOptionChainMatrix') === true,
    showLearningHealth: snap.get('ui.showLearningHealth') === true,
    notificationPosition: String(snap.get('ui.notificationPosition')),
    blockedReasonToast: String(snap.get('diag.blockedReasonToast')),
    showAutoTraderPanel: snap.get('diag.showAutoTraderPanel') === true,
    showCapacityReport: snap.get('diag.showCapacityReport') === true,
    diagnosticsRefreshIntervalSec: Number(snap.get('diag.refreshIntervalSec'))
  };
}
