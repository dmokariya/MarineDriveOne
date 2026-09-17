// src/utils/evidenceConfigFreeze.ts
// MarineDrive US/Alpaca — evidence-period configuration freeze/versioning
// (research/audit only). Ported from GoldenGate (GG-EVID-02).
//
// Purpose: make historical evidence attributable to the EXACT strategy/learning
// configuration generation that produced it. A single freeze record is created once
// per browser and stamped on every closed-trade record as `evidenceConfigVersion`.
//
// Read-only with respect to trading: this module never changes entries, exits,
// targets, stops, ranking, sizing or AutoTrader behaviour. It only records versions.
//
// Cycle-safety: imports only leaf config/version modules (no trading engine, no
// quantMemory) so it can be safely imported by the journal recorder.

import { TRADING_PHILOSOPHY_VERSION } from '../config/tradingPhilosophy';
import { STRATEGY_MANDATE_VERSION } from '../config/strategyMandates';
import {
  INSTRUMENT_EXPRESSION_VERSION,
  EXIT_POLICY_VERSION,
  ALLOCATION_MODEL_VERSION,
  REGIME_CONTEXT_VERSION,
  EVIDENCE_CONFIG_FREEZE_VERSION
} from './outcomeProvenance';

export { EVIDENCE_CONFIG_FREEZE_VERSION };

// GoldenGate sources these from `exitRetentionStudy.ts` (not yet ported). The
// threshold list is a stable config constant; inline it here and re-source it
// from the study module when that research port lands.
const EXIT_RETENTION_THRESHOLDS = [3, 5, 8, 10, 15, 20] as const;

const STORAGE_KEY = 'marinedrive_evidence_config_freeze';

export interface EvidenceConfigFreeze {
  configVersion: string;
  frozenAtMs: number;
  /** Version constants of the logic generations active when the evidence period began. */
  snapshot: Record<string, string | number>;
}

/** Pure snapshot builder (never reads storage). */
export function buildEvidenceConfigSnapshot(nowMs: number = Date.now()): EvidenceConfigFreeze {
  return {
    configVersion: EVIDENCE_CONFIG_FREEZE_VERSION,
    frozenAtMs: nowMs,
    snapshot: {
      tradingPhilosophy: TRADING_PHILOSOPHY_VERSION,
      strategyMandate: STRATEGY_MANDATE_VERSION,
      exitPolicy: EXIT_POLICY_VERSION,
      allocationModel: ALLOCATION_MODEL_VERSION,
      instrumentExpression: INSTRUMENT_EXPRESSION_VERSION,
      regimeContext: REGIME_CONTEXT_VERSION,
      exitRetentionThresholds: EXIT_RETENTION_THRESHOLDS.join(',')
    }
  };
}

/**
 * Returns the persisted freeze record, creating it once on first use. A malformed
 * stored value is replaced (never trusted). Never throws.
 */
export function getOrCreateEvidenceConfigFreeze(nowMs: number = Date.now()): EvidenceConfigFreeze {
  const created = buildEvidenceConfigSnapshot(nowMs);
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        try {
          const parsed = JSON.parse(raw) as EvidenceConfigFreeze | null;
          if (parsed && parsed.configVersion === EVIDENCE_CONFIG_FREEZE_VERSION && parsed.snapshot) {
            return parsed;
          }
        } catch {
          // Malformed JSON — fall through and replace below.
        }
      }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(created));
      return created;
    }
  } catch {
    // Storage unavailable — return a non-persisted snapshot; never block evidence recording.
  }
  return created;
}
