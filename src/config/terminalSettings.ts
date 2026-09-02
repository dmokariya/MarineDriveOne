/**
 * GoldenGate Terminal Settings schema.
 *
 * This module is a declarative registry of every setting surfaced by the
 * Settings panel. It is pure data: it never changes trading behavior by
 * itself. Each setting carries a safety level (GREEN / AMBER / RED) and the
 * subset of settings that are wired into real UI behaviour carry an
 * `appliesTo` marker; everything else is surfaced read-only or planned so the
 * user can understand what the app protects.
 *
 * RED (thin constitutional) settings are never editable via this panel.
 */

export type SettingLevel = 'GREEN' | 'AMBER' | 'RED';
export type SettingApplies = 'UI' | 'DIAGNOSTICS' | 'SHADOW' | 'QUOTE' | 'LEARNING' | 'LIVE' | 'SECURITY' | 'STORAGE' | 'OBSERVABILITY';

export interface TerminalSettingMeta {
  key: string;
  label: string;
  description: string;
  level: SettingLevel;
  appliesTo: SettingApplies;
  /** True when this setting is backed by a real, safe wiring target. */
  editable: boolean;
  /** Group tag used by the storage layer + UI. */
  group: string;
}

export type SettingTabId =
  | 'shadow'
  | 'live'
  | 'diagnostics'
  | 'quote'
  | 'learning'
  | 'ui'
  | 'security'
  | 'storage'
  | 'observability';

export interface SettingTab {
  id: SettingTabId;
  title: string;
  icon: string;
  description: string;
}

export const SETTING_TABS: SettingTab[] = [
  { id: 'ui', title: 'UI / Layout', icon: '🎨', description: 'Local, browser-only display preferences. Never affects trading execution.' },
  { id: 'shadow', title: 'Shadow Trading', icon: '🟢', description: 'Shadow exploration capacity and discovery preferences.' },
  { id: 'live', title: 'Live Trading', icon: '🔴', description: 'Live-safety preferences. Edits require explicit confirmation.' },
  { id: 'diagnostics', title: 'AutoTrader Diagnostics', icon: '📊', description: 'Diagnostic panel visibility and refresh behaviour.' },
  { id: 'quote', title: 'Quote & Market Data', icon: '📈', description: 'Quote-source and refresh preferences. Execution evidence gates stay locked.' },
  { id: 'learning', title: 'Learning & Evidence', icon: '🧠', description: 'Learning report and evidence display preferences.' },
  { id: 'security', title: 'Security / Session', icon: '🔒', description: 'Session and terminal-security actions. Secrets are never exposed.' },
  { id: 'storage', title: 'Storage / Free Tier', icon: '💾', description: 'Storage and retention preferences. Cloud never blocks trading.' },
  { id: 'observability', title: 'Observability / Debug', icon: '🔭', description: 'Telemetry and diagnostics capture preferences.' }
];

/**
 * Canonical setting registry. Grouped by tab for clarity; `editable:false`
 * settings are the guarded constitutional rules that the panel renders
 * read-only so the user understands why the app refuses unsafe behavior.
 */
export const TERMINAL_SETTINGS: TerminalSettingMeta[] = [
  // ---------- UI / Layout (Phase 2; GREEN, all browser-safe) ----------
  { key: 'ui.compactMode', label: 'Compact mode', description: 'Reduce spacing and sizes across the terminal.', level: 'GREEN', appliesTo: 'UI', editable: true, group: 'ui' },
  { key: 'ui.mobileCompactMode', label: 'Mobile compact mode', description: 'Apply compact layout on mobile screens.', level: 'GREEN', appliesTo: 'UI', editable: true, group: 'ui' },
  { key: 'ui.tradeCardDefaultCollapsed', label: 'Trade card default collapsed', description: 'Open signals as collapsed cards by default.', level: 'GREEN', appliesTo: 'UI', editable: true, group: 'ui' },
  { key: 'ui.clickCardOpensDetails', label: 'Click trade card opens details', description: 'Clicking a trade card opens its detail modal (default on).', level: 'GREEN', appliesTo: 'UI', editable: true, group: 'ui' },
  { key: 'ui.showResearchButtons', label: 'Show research buttons', description: 'Show research / action buttons on trade cards.', level: 'GREEN', appliesTo: 'UI', editable: true, group: 'ui' },
  { key: 'ui.showQuantLab', label: 'Show Quant Lab', description: 'Show the Quant Lab section.', level: 'GREEN', appliesTo: 'UI', editable: true, group: 'ui' },
  { key: 'ui.showOptionChainMatrix', label: 'Show Option Chain Matrix', description: 'Show the Option Chain Matrix section.', level: 'GREEN', appliesTo: 'UI', editable: true, group: 'ui' },
  { key: 'ui.showLearningHealth', label: 'Show Learning Health', description: 'Show the Learning Health funnel card.', level: 'GREEN', appliesTo: 'UI', editable: true, group: 'ui' },
  { key: 'ui.notificationPosition', label: 'Notification position', description: 'Where notifications appear: top, bottom-right, or compact.', level: 'GREEN', appliesTo: 'UI', editable: true, group: 'ui' },

  // ---------- AutoTrader Diagnostics (Phase 2; GREEN) ----------
  { key: 'diag.showAutoTraderPanel', label: 'Show AutoTrader diagnostics panel', description: 'Show the AutoTrader capacity / diagnostics panel.', level: 'GREEN', appliesTo: 'DIAGNOSTICS', editable: true, group: 'diagnostics' },
  { key: 'diag.refreshIntervalSec', label: 'Diagnostics refresh interval (s)', description: 'How often read-only diagnostics refresh.', level: 'GREEN', appliesTo: 'DIAGNOSTICS', editable: true, group: 'diagnostics' },
  { key: 'diag.blockedReasonToast', label: 'Blocked reason toast', description: 'always / important-only / muted for blocked-candidate toasts.', level: 'GREEN', appliesTo: 'DIAGNOSTICS', editable: true, group: 'diagnostics' },
  { key: 'diag.showCapacityReport', label: 'Show capacity report', description: 'Show the Shadow/Live capacity report.', level: 'GREEN', appliesTo: 'DIAGNOSTICS', editable: true, group: 'diagnostics' },
  { key: 'diag.showQuoteCoverage', label: 'Show quote coverage report', description: 'Show the quote-coverage report.', level: 'GREEN', appliesTo: 'DIAGNOSTICS', editable: true, group: 'diagnostics' },
  { key: 'diag.showStaleQuoteWarnings', label: 'Show stale quote warnings', description: 'Surface stale-quote warnings in diagnostics.', level: 'GREEN', appliesTo: 'DIAGNOSTICS', editable: true, group: 'diagnostics' },
  { key: 'diag.showExpiredSetupWarnings', label: 'Show expired setup warnings', description: 'Surface expired-setup warnings in diagnostics.', level: 'GREEN', appliesTo: 'DIAGNOSTICS', editable: true, group: 'diagnostics' },

  // ---------- Shadow Trading (Phase 3; GREEN editable, RED locked) ----------
  { key: 'shadow.autotraderEnabled', label: 'Shadow AutoTrader on', description: 'Master toggle for Shadow autotrading (surfaces existing control).', level: 'GREEN', appliesTo: 'SHADOW', editable: true, group: 'shadow' },
  { key: 'shadow.targetEvidenceCount', label: 'Target Shadow evidence count', description: 'Desired number of trusted Shadow outcomes to accumulate.', level: 'GREEN', appliesTo: 'SHADOW', editable: true, group: 'shadow' },
  { key: 'shadow.maxTotalBook', label: 'Max total Shadow book', description: 'Maximum total open Shadow positions.', level: 'GREEN', appliesTo: 'SHADOW', editable: true, group: 'shadow' },
  { key: 'shadow.maxAutoOpen', label: 'Max Auto Shadow open positions', description: 'Maximum open automatic Shadow positions.', level: 'GREEN', appliesTo: 'SHADOW', editable: true, group: 'shadow' },
  { key: 'shadow.maxNewPerCycle', label: 'Max new Shadow trades per cycle', description: 'Maximum new Shadow entries per scan cycle.', level: 'GREEN', appliesTo: 'SHADOW', editable: true, group: 'shadow' },
  { key: 'shadow.allowLowScore', label: 'Allow low-score Shadow exploration', description: 'Permit low-score candidates in Shadow (broad exploration).', level: 'GREEN', appliesTo: 'SHADOW', editable: true, group: 'shadow' },
  { key: 'shadow.allowNegativeEV', label: 'Allow negative-EV Shadow observation', description: 'Permit negative-EV candidates as Shadow observations with valid evidence.', level: 'GREEN', appliesTo: 'SHADOW', editable: true, group: 'shadow' },
  { key: 'shadow.includeVerifiedManual', label: 'Include verified manual Shadow in learning audit', description: 'Include verified manual Shadow outcomes (retains MANUAL provenance).', level: 'GREEN', appliesTo: 'SHADOW', editable: true, group: 'shadow' },
  { key: 'shadow.staleTimeout', label: 'Shadow stale-position timeout (min)', description: 'Minutes before an open Shadow position is treated as stale.', level: 'GREEN', appliesTo: 'SHADOW', editable: true, group: 'shadow' },
  { key: 'shadow.expiredRefresh', label: 'Expired setup refresh behavior', description: 'What happens when an expired setup is refreshed.', level: 'GREEN', appliesTo: 'SHADOW', editable: true, group: 'shadow' },
  { key: 'shadow.duplicateCooldown', label: 'Duplicate symbol cooldown (min)', description: 'Cooldown to avoid re-entering the same Shadow symbol.', level: 'GREEN', appliesTo: 'SHADOW', editable: true, group: 'shadow' },
  { key: 'shadow.explorationBucket', label: 'Exploration bucket preference', description: 'CORE / EXPLORATION / CHALLENGER evidence allocation.', level: 'GREEN', appliesTo: 'SHADOW', editable: true, group: 'shadow' },

  // Locked Shadow constitutional rules (red)
  { key: 'shadow.lock.verifiedQuoteDepth', label: 'Verified quote/depth required', description: 'Trusted Shadow execution requires genuine fresh quotes and executable-side depth.', level: 'RED', appliesTo: 'SHADOW', editable: false, group: 'shadow' },
  { key: 'shadow.lock.noSyntheticFills', label: 'No synthetic fills in trusted learning', description: 'Synthetic/estimated fills never enter trusted learning calibration.', level: 'RED', appliesTo: 'SHADOW', editable: false, group: 'shadow' },
  { key: 'shadow.lock.noExpiredExecution', label: 'No expired setup execution', description: 'Expired setups are never executed.', level: 'RED', appliesTo: 'SHADOW', editable: false, group: 'shadow' },
  { key: 'shadow.lock.noStaleVerified', label: 'No stale quote as verified', description: 'A stale quote is never treated as verified evidence.', level: 'RED', appliesTo: 'SHADOW', editable: false, group: 'shadow' },
  { key: 'shadow.lock.noMissingOI', label: 'No missing OI for verified option execution', description: 'Verified option execution requires valid OI metadata.', level: 'RED', appliesTo: 'SHADOW', editable: false, group: 'shadow' },

  // ---------- Quote & Market Data (Phase 4; GREEN editable, RED locked) ----------
  { key: 'quote.useWebSocket', label: 'Use WebSocket when available', description: 'Prefer the Kite WebSocket stream when reachable.', level: 'GREEN', appliesTo: 'QUOTE', editable: true, group: 'quote' },
  { key: 'quote.useHttpPolling', label: 'Fallback to HTTP polling', description: 'Fall back to HTTP polling when the WebSocket is unavailable.', level: 'GREEN', appliesTo: 'QUOTE', editable: true, group: 'quote' },
  { key: 'quote.refreshIntervalMs', label: 'Quote refresh interval (ms)', description: 'How often quotes refresh via polling.', level: 'GREEN', appliesTo: 'QUOTE', editable: true, group: 'quote' },
  { key: 'quote.maxSymbolsPerRequest', label: 'Max symbols per quote request', description: 'Maximum symbols per single quote request (bounded).', level: 'GREEN', appliesTo: 'QUOTE', editable: true, group: 'quote' },
  { key: 'quote.prioritizeOpenPositions', label: 'Prioritize open positions', description: 'Prioritize open-position symbols in quote updates.', level: 'GREEN', appliesTo: 'QUOTE', editable: true, group: 'quote' },
  { key: 'quote.prioritizeAutoTraderCandidates', label: 'Prioritize AutoTrader candidates', description: 'Prioritize AutoTrader candidate symbols in quote updates.', level: 'GREEN', appliesTo: 'QUOTE', editable: true, group: 'quote' },
  { key: 'quote.prioritizeReplaySymbols', label: 'Prioritize replay/counterfactual symbols', description: 'Prioritize replay and counterfactual symbols when bounded cap allows.', level: 'GREEN', appliesTo: 'QUOTE', editable: true, group: 'quote' },
  { key: 'quote.universe', label: 'Instrument universes', description: 'Selected categories for quote coverage: NIFTY, BANKNIFTY, FINNIFTY, SENSEX, MIDCPNIFTY, BANKEX, index futures, stock options, stock futures, equities.', level: 'GREEN', appliesTo: 'QUOTE', editable: true, group: 'quote' },

  // Locked Quote constitutional rules (red)
  { key: 'quote.lock.noFabricateLtp', label: 'Do not fabricate LTP', description: 'Never invent last-traded price.', level: 'RED', appliesTo: 'QUOTE', editable: false, group: 'quote' },
  { key: 'quote.lock.noFabricateDepth', label: 'Do not fabricate bid/ask depth', description: 'Never invent bid/ask depth.', level: 'RED', appliesTo: 'QUOTE', editable: false, group: 'quote' },
  { key: 'quote.lock.noRelabelStale', label: 'Do not relabel stale quote as live', description: 'A stale quote is never labelled live.', level: 'RED', appliesTo: 'QUOTE', editable: false, group: 'quote' },
  { key: 'quote.lock.noFallbackForLearning', label: 'Do not trust fallback/demo quote for execution learning', description: 'Fallback/demo quotes never calibrate execution learning.', level: 'RED', appliesTo: 'QUOTE', editable: false, group: 'quote' },

  // ---------- Learning & Evidence (Phase 5; GREEN editable, RED locked) ----------
  { key: 'learning.reportsEnabled', label: 'Learning reports enabled', description: 'Enable learning report panels.', level: 'GREEN', appliesTo: 'LEARNING', editable: true, group: 'learning' },
  { key: 'learning.includeVerifiedManualShadow', label: 'Include verified manual Shadow in learning', description: 'Include verified manual Shadow outcomes in combined learning audit.', level: 'GREEN', appliesTo: 'LEARNING', editable: true, group: 'learning' },
  { key: 'learning.includeRejectedInReplay', label: 'Include rejected candidates in replay', description: 'Include rejected candidates in opportunity replay.', level: 'GREEN', appliesTo: 'LEARNING', editable: true, group: 'learning' },
  { key: 'learning.showResearchOnlyRankings', label: 'Show research-only rankings', description: 'Show research-only rankings beside current rankings.', level: 'GREEN', appliesTo: 'LEARNING', editable: true, group: 'learning' },
  { key: 'learning.showChampionChallenger', label: 'Show Champion/Challenger comparison', description: 'Show the Shadow-only Champion/Challenger comparison.', level: 'GREEN', appliesTo: 'LEARNING', editable: true, group: 'learning' },
  { key: 'learning.evidenceSampleTarget', label: 'Evidence sample target', description: 'Desired trusted outcome sample size for review.', level: 'GREEN', appliesTo: 'LEARNING', editable: true, group: 'learning' },
  { key: 'learning.exportLearningData', label: 'Export learning data', description: 'Export learning/evidence data (requires confirmation).', level: 'AMBER', appliesTo: 'LEARNING', editable: true, group: 'learning' },
  { key: 'learning.resetUnverifiedRecords', label: 'Reset local unverified/demo records', description: 'Clear local unverified or demo learning records only, after confirmation.', level: 'AMBER', appliesTo: 'LEARNING', editable: true, group: 'learning' },

  // Locked Learning constitutional rules (red)
  { key: 'learning.lock.minSample', label: 'N >= 100 before learning influence', description: 'Learning influence requires at least 100 trusted outcomes.', level: 'RED', appliesTo: 'LEARNING', editable: false, group: 'learning' },
  { key: 'learning.lock.minSessions', label: '>= 10 trading sessions', description: 'Learning influence requires at least 10 trading sessions.', level: 'RED', appliesTo: 'LEARNING', editable: false, group: 'learning' },
  { key: 'learning.lock.minCalendarSpan', label: '>= 14 calendar-day span', description: 'Learning influence requires a 14+ calendar-day span.', level: 'RED', appliesTo: 'LEARNING', editable: false, group: 'learning' },
  { key: 'learning.lock.noOneDayOverlearn', label: 'No one-day overlearning', description: 'A single day cannot dominate retraining.', level: 'RED', appliesTo: 'LEARNING', editable: false, group: 'learning' },
  { key: 'learning.lock.unverifiedExcluded', label: 'Unverified evidence excluded', description: 'Unverified evidence is never admitted to trusted learning.', level: 'RED', appliesTo: 'LEARNING', editable: false, group: 'learning' },
  { key: 'learning.lock.livePromotionApproval', label: 'Live promotion requires explicit approval', description: 'Learning can never auto-promote a strategy to Live.', level: 'RED', appliesTo: 'LEARNING', editable: false, group: 'learning' },
  { key: 'learning.lock.cannotLoosenLiveRisk', label: 'Learning cannot loosen Live risk', description: 'Learning output never loosens Live risk gates.', level: 'RED', appliesTo: 'LEARNING', editable: false, group: 'learning' },

  // ---------- Live Trading (Phase 6; AMBER editable, RED locked) ----------
  { key: 'live.autotraderEnabled', label: 'Live AutoTrader enabled', description: 'Enable Live autotrading. Requires confirmation and clear warning.', level: 'AMBER', appliesTo: 'LIVE', editable: true, group: 'live' },
  { key: 'live.maxOpenPositions', label: 'Max Live open positions', description: 'Maximum open Live positions.', level: 'AMBER', appliesTo: 'LIVE', editable: true, group: 'live' },
  { key: 'live.maxTradesPerDay', label: 'Max Live trades per day', description: 'Maximum Live trades per day.', level: 'AMBER', appliesTo: 'LIVE', editable: true, group: 'live' },
  { key: 'live.maxCapitalPerTrade', label: 'Max capital per trade', description: 'Maximum capital allocated per Live trade.', level: 'AMBER', appliesTo: 'LIVE', editable: true, group: 'live' },
  { key: 'live.riskPerTradePct', label: 'Per-trade risk %', description: 'Risk per trade as a percentage of capital.', level: 'AMBER', appliesTo: 'LIVE', editable: true, group: 'live' },
  { key: 'live.dailyLossLimitPct', label: 'Daily loss limit', description: 'Daily loss circuit-breaker threshold.', level: 'AMBER', appliesTo: 'LIVE', editable: true, group: 'live' },
  { key: 'live.reconcileRequired', label: 'Broker reconciliation required before Live', description: 'Require broker reconciliation before Live execution.', level: 'AMBER', appliesTo: 'LIVE', editable: true, group: 'live' },
  { key: 'live.manualApprovalBeforeOrder', label: 'Require manual approval before each Live order', description: 'Require manual confirmation before each Live order.', level: 'AMBER', appliesTo: 'LIVE', editable: true, group: 'live' },
  { key: 'live.marketSessionOnly', label: 'Market session only', description: 'Restrict Live execution to market hours.', level: 'AMBER', appliesTo: 'LIVE', editable: true, group: 'live' },
  { key: 'live.eodSquareOff', label: 'EOD square-off behavior', description: 'Behaviour of positions at end of day.', level: 'AMBER', appliesTo: 'LIVE', editable: true, group: 'live' },

  // Hard-locked Live constitutional rules (red)
  { key: 'live.lock.emergencyKillSwitch', label: 'Emergency kill switch', description: 'The emergency kill switch always works and can never be disabled.', level: 'RED', appliesTo: 'LIVE', editable: false, group: 'live' },
  { key: 'live.lock.noStaleQuoteTrading', label: 'No stale quote trading', description: 'Live never trades on stale quotes.', level: 'RED', appliesTo: 'LIVE', editable: false, group: 'live' },
  { key: 'live.lock.noMissingDepthTrading', label: 'No missing depth trading', description: 'Live never trades without executable-side depth.', level: 'RED', appliesTo: 'LIVE', editable: false, group: 'live' },
  { key: 'live.lock.noLearningOverride', label: 'No learning override of Live safety', description: 'Learning output never overrides Live safety gates.', level: 'RED', appliesTo: 'LIVE', editable: false, group: 'live' },
  { key: 'live.lock.noAutoChallengerPromotion', label: 'No automatic Challenger promotion', description: 'A Challenger is never auto-promoted to Live.', level: 'RED', appliesTo: 'LIVE', editable: false, group: 'live' },
  { key: 'live.lock.noDisableReconciliation', label: 'No disabling reconciliation safety for Live', description: 'Live reconciliation safety can never be turned off.', level: 'RED', appliesTo: 'LIVE', editable: false, group: 'live' },
  { key: 'live.lock.noLossRecoveryEscalation', label: 'No loss-recovery risk escalation', description: 'Live risk is never escalated to recover a loss.', level: 'RED', appliesTo: 'LIVE', editable: false, group: 'live' },

  // ---------- Security / Session (Phase 7; GREEN/AMBER editable, RED locked) ----------
  { key: 'security.lockTerminal', label: 'Lock terminal', description: 'Lock the terminal security gate now.', level: 'GREEN', appliesTo: 'SECURITY', editable: true, group: 'security' },
  { key: 'security.changePassword', label: 'Change terminal password/PIN', description: 'Change the terminal PIN if the current stack supports it.', level: 'AMBER', appliesTo: 'SECURITY', editable: true, group: 'security' },
  { key: 'security.sessionTimeoutMin', label: 'Session timeout (min)', description: 'Idle minutes before the terminal auto-locks.', level: 'GREEN', appliesTo: 'SECURITY', editable: true, group: 'security' },
  { key: 'security.requireUnlockBeforeLive', label: 'Require unlock before Live order', description: 'Require terminal unlock before any Live order.', level: 'AMBER', appliesTo: 'SECURITY', editable: true, group: 'security' },
  { key: 'security.requireUnlockBeforeExport', label: 'Require unlock before exporting data', description: 'Require terminal unlock before exporting data.', level: 'AMBER', appliesTo: 'SECURITY', editable: true, group: 'security' },
  { key: 'security.clearSessionSecrets', label: 'Clear session secrets', description: 'Clear in-session broker secrets (session-storage only).', level: 'AMBER', appliesTo: 'SECURITY', editable: true, group: 'security' },
  { key: 'security.reconnectZerodha', label: 'Reconnect Zerodha', description: 'Trigger a Zerodha Kite reconnect.', level: 'GREEN', appliesTo: 'SECURITY', editable: true, group: 'security' },
  { key: 'security.showServerIp', label: 'Show server IP for Zerodha', description: 'Show the registered broker egress IP (broker allowlist).', level: 'GREEN', appliesTo: 'SECURITY', editable: true, group: 'security' },

  // Locked Security constitutional rules (red)
  { key: 'security.lock.noShowApiSecret', label: 'Never show API secret after entry', description: 'The broker API secret is never shown once entered.', level: 'RED', appliesTo: 'SECURITY', editable: false, group: 'security' },
  { key: 'security.lock.noBrokerSecretLocalStorage', label: 'Never store broker secret in localStorage', description: 'Broker secrets are never persisted to localStorage.', level: 'RED', appliesTo: 'SECURITY', editable: false, group: 'security' },
  { key: 'security.lock.noExposeTerminalToken', label: 'Never expose terminal auth token', description: 'The terminal auth token is never exposed in the UI.', level: 'RED', appliesTo: 'SECURITY', editable: false, group: 'security' },
  { key: 'security.lock.noExposeBrokerToken', label: 'Never expose broker access token', description: 'The broker access token is never exposed in the UI.', level: 'RED', appliesTo: 'SECURITY', editable: false, group: 'security' },

  // ---------- Storage / Free Tier (Phase 8; GREEN editable, RED locked) ----------
  { key: 'storage.useLocalStorage', label: 'Use local browser storage', description: 'Persist safe, non-secret preferences and data locally.', level: 'GREEN', appliesTo: 'STORAGE', editable: true, group: 'storage' },
  { key: 'storage.useServerSqlite', label: 'Use server SQLite/evidence store', description: 'Use the server-side SQLite evidence store.', level: 'GREEN', appliesTo: 'STORAGE', editable: true, group: 'storage' },
  { key: 'storage.useFirestore', label: 'Use Firestore if signed in', description: 'Use Firestore for durable cloud persistence when signed in.', level: 'GREEN', appliesTo: 'STORAGE', editable: true, group: 'storage' },
  { key: 'storage.retryFailedCloudWrites', label: 'Retry failed cloud writes', description: 'Retry failed cloud writes via the bounded outbox.', level: 'GREEN', appliesTo: 'STORAGE', editable: true, group: 'storage' },
  { key: 'storage.maxJournalRecords', label: 'Max journal records retained', description: 'Bounded journal record retention.', level: 'GREEN', appliesTo: 'STORAGE', editable: true, group: 'storage' },
  { key: 'storage.maxRejectedRecords', label: 'Max rejected trade records retained', description: 'Bounded rejected-trade record retention.', level: 'GREEN', appliesTo: 'STORAGE', editable: true, group: 'storage' },
  { key: 'storage.maxTelemetryRecords', label: 'Max telemetry/regression records retained', description: 'Bounded telemetry and regression record retention.', level: 'GREEN', appliesTo: 'STORAGE', editable: true, group: 'storage' },
  { key: 'storage.exportBeforeCleanup', label: 'Export before cleanup', description: 'Prompt to export before clearing retained records.', level: 'AMBER', appliesTo: 'STORAGE', editable: true, group: 'storage' },
  { key: 'storage.telemetryEnabled', label: 'Telemetry enabled', description: 'Enable telemetry capture (bounded, no secrets).', level: 'GREEN', appliesTo: 'STORAGE', editable: true, group: 'storage' },
  { key: 'storage.localDiagnosticsEnabled', label: 'Local diagnostics enabled', description: 'Enable local diagnostics capture.', level: 'GREEN', appliesTo: 'STORAGE', editable: true, group: 'storage' },
  { key: 'storage.regressionCaptureEnabled', label: 'Regression error capture enabled', description: 'Enable regression error capture.', level: 'GREEN', appliesTo: 'STORAGE', editable: true, group: 'storage' },
  { key: 'storage.exportDiagnostics', label: 'Export diagnostics', description: 'Export captured diagnostics (requires confirmation).', level: 'AMBER', appliesTo: 'STORAGE', editable: true, group: 'storage' },
  { key: 'storage.clearOldDiagnostics', label: 'Clear old diagnostics', description: 'Clear old diagnostics records (requires confirmation).', level: 'AMBER', appliesTo: 'STORAGE', editable: true, group: 'storage' },
  { key: 'observability.showWebSocketHealth', label: 'Show WebSocket health', description: 'Show WebSocket health status.', level: 'GREEN', appliesTo: 'OBSERVABILITY', editable: true, group: 'observability' },

  // Locked Storage constitutional rules (red)
  { key: 'storage.lock.noHighFreqTickFirestore', label: 'No high-frequency tick storage to Firestore', description: 'High-frequency ticks are never written to Firestore.', level: 'RED', appliesTo: 'STORAGE', editable: false, group: 'storage' },
  { key: 'storage.lock.boundedRetention', label: 'Bounded retention required', description: 'All retained records must be bounded.', level: 'RED', appliesTo: 'STORAGE', editable: false, group: 'storage' },
  { key: 'storage.lock.cloudFailureNoBlock', label: 'Cloud failure must not block trading', description: 'Cloud failure never blocks trading execution.', level: 'RED', appliesTo: 'STORAGE', editable: false, group: 'storage' },
  { key: 'storage.lock.observabilityNoEffect', label: 'Observability cannot affect trading', description: 'Observability capture never changes trading behavior.', level: 'RED', appliesTo: 'STORAGE', editable: false, group: 'storage' },
  { key: 'storage.lock.noSecretsInTelemetry', label: 'No secrets in telemetry', description: 'Secret fields are never captured in telemetry.', level: 'RED', appliesTo: 'STORAGE', editable: false, group: 'storage' }
];

export const SETTINGS_BY_GROUP: Record<string, TerminalSettingMeta[]> = TERMINAL_SETTINGS.reduce<Record<string, TerminalSettingMeta[]>>((acc, s) => {
  (acc[s.group] ||= []).push(s);
  return acc;
}, {});

/**
 * Settings whose value is actually read by UI code this release. Everything
 * else is a safely-stored preference (config plumbing) that no execution path
 * consumes yet — surfaced so the user understands the app's planned surface,
 * never applied to trading. `isWiredSetting` drives the WIRED/STAGED badge.
 */
export const WIRED_UI_SETTING_KEYS: readonly string[] = [
  'ui.compactMode',
  'ui.mobileCompactMode',
  'ui.notificationPosition',
  'ui.showQuantLab',
  'ui.showOptionChainMatrix',
  'ui.showLearningHealth',
  'diag.showAutoTraderPanel',
  'diag.showCapacityReport',
  'diag.blockedReasonToast'
];

export function isWiredSetting(key: string): boolean {
  return WIRED_UI_SETTING_KEYS.includes(key);
}
