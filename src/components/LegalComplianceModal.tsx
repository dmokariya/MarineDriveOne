import React, { useState } from 'react';
import { X, AlertTriangle, Scale, Info } from 'lucide-react';

interface LegalModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function LegalComplianceModal({ isOpen, onClose }: LegalModalProps) {
  const [activeLegalTab, setActiveLegalTab] = useState<'DISCLAIMER' | 'TERMS' | 'PRIVACY'>('DISCLAIMER');

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/90 backdrop-blur-sm p-4 overflow-y-auto">
      <div className="w-full max-w-3xl bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="bg-slate-950 border-b border-slate-800 p-4 sm:p-5 flex items-center justify-between">
          <div className="flex items-center space-x-3">
            <div className="p-2 bg-amber-500/10 border border-amber-500/30 rounded-lg text-amber-400">
              <Scale className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-slate-100 flex items-center gap-2">
                MarineDrive Terminal — Legal & Regulatory Compliance
              </h3>
              <p className="text-xs text-slate-400">
                Proprietary Software Architecture & Risk Disclosures
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-100 hover:bg-slate-800 rounded-lg transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab Buttons */}
        <div className="flex border-b border-slate-800 bg-slate-950/50 px-4 pt-2 gap-2 text-xs font-semibold">
          <button
            onClick={() => setActiveLegalTab('DISCLAIMER')}
            className={`px-4 py-2.5 rounded-t-lg border-b-2 transition-all ${
              activeLegalTab === 'DISCLAIMER'
                ? 'border-amber-500 text-amber-400 bg-slate-900'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            ⚠️ SEBI & Risk Disclaimers
          </button>
          <button
            onClick={() => setActiveLegalTab('TERMS')}
            className={`px-4 py-2.5 rounded-t-lg border-b-2 transition-all ${
              activeLegalTab === 'TERMS'
                ? 'border-amber-500 text-amber-400 bg-slate-900'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            📜 Terms of Use & Licensing
          </button>
          <button
            onClick={() => setActiveLegalTab('PRIVACY')}
            className={`px-4 py-2.5 rounded-t-lg border-b-2 transition-all ${
              activeLegalTab === 'PRIVACY'
                ? 'border-amber-500 text-amber-400 bg-slate-900'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            🔒 Privacy & Data Policy
          </button>
        </div>

        {/* Content Body */}
        <div className="p-6 overflow-y-auto space-y-4 text-xs sm:text-sm text-slate-300 leading-relaxed font-sans">
          {activeLegalTab === 'DISCLAIMER' && (
            <div className="space-y-4">
              <div className="p-4 bg-amber-950/30 border border-amber-500/30 rounded-xl text-amber-200 text-xs">
                <p className="font-bold mb-1 flex items-center gap-1.5 text-amber-400">
                  <AlertTriangle className="w-4 h-4" /> Derivatives Risk Disclosure
                </p>
                Futures and options trading can cause rapid and substantial loss. Historical studies and simulated results do not predict future performance; confirm current official disclosures and requirements before enabling Live trading.
              </div>

              <h4 className="text-sm font-bold text-slate-100">1. No Investment Advice / Technology Tool</h4>
              <p>
                MarineDrive Terminal is a proprietary quantitative analytical platform and execution interface designed strictly for algorithmic research, backtesting, and automated order routing. MarineDrive Terminal and its developers are NOT SEBI-registered Investment Advisers or Research Analysts. No output, probability metric, Bayesian prior, or signal constitutes financial or investment advice.
              </p>

              <h4 className="text-sm font-bold text-slate-100">2. Algorithmic Risk & Latency Disclaimer</h4>
              <p>
                Algorithmic trading involves significant risk of financial loss including, but not limited to, market volatility, execution slippage, broker API downtimes, network packet drops, and pricing misalignments. The user retains 100% sole responsibility for all live orders, risk caps, and capital allocation.
              </p>

              <h4 className="text-sm font-bold text-slate-100">3. Broker and Regulatory Requirements</h4>
              <p>
                Compliance has not been independently verified. The user must confirm current broker, exchange and regulatory requirements—including any registered static-IP requirement—before enabling Live API execution.
              </p>

              <h4 className="text-sm font-bold text-slate-100">4. Shadow and Simulated Results</h4>
              <p>
                Shadow orders are hypothetical. They may differ materially from Live fills because of liquidity, queue position, latency, slippage, rejected orders, fees and unavailable market depth. Unverified or synthetic evidence must not be presented as broker-confirmed performance.
              </p>

              <h4 className="text-sm font-bold text-slate-100">5. Broker and Service Availability</h4>
              <p>
                Zerodha, Firebase, Cloud Run, network and market-data services can fail, delay or throttle requests. The software does not guarantee continuous availability, order acceptance, cancellation or square-off.
              </p>
            </div>
          )}

          {activeLegalTab === 'TERMS' && (
            <div className="space-y-4">
              <h4 className="text-sm font-bold text-slate-100">1. Proprietary Ownership & Intellectual Property</h4>
              <p>
                Ownership and permitted use are governed by the repository licence and any written agreement supplied to the authorized user. Third-party packages and broker APIs remain subject to their respective licences and terms.
              </p>

              <h4 className="text-sm font-bold text-slate-100">2. Authorized Private Use</h4>
              <p>
                Access credentials and broker sessions are personal and must not be shared. No licence fee or commercial entitlement is represented by this screen unless confirmed in a separate written agreement.
              </p>

              <h4 className="text-sm font-bold text-slate-100">3. Limitation of Liability</h4>
              <p>
                Under no circumstances shall Swarnim Capital, MarineDrive Terminal, or its contributors be held liable for any direct, indirect, incidental, or consequential damages, loss of profits, or trading losses arising from software usage, execution failures, or market anomalies.
              </p>

              <h4 className="text-sm font-bold text-slate-100">4. Live Activation Responsibility</h4>
              <p>
                Enabling Live mode confirms that the user has reviewed account positions, available margin, order size, loss limits, connectivity and broker requirements. Emergency controls reduce risk but cannot guarantee successful cancellation or square-off.
              </p>
            </div>
          )}

          {activeLegalTab === 'PRIVACY' && (
            <div className="space-y-4">
              <h4 className="text-sm font-bold text-slate-100">1. Zero Third-Party Tracking</h4>
              <p>
                MarineDrive Terminal is intended not to sell or monetize trade telemetry. Depending on configuration, journals and calibration data may be stored in the browser, application server, SQLite files or a user-scoped Firebase Firestore collection. Access depends on the deployed authentication and Firestore rules.
              </p>

              <h4 className="text-sm font-bold text-slate-100">2. Broker Token Security</h4>
              <p>
                Never place broker secrets in client bundles, screenshots or logs. Storage encryption and token expiry depend on the deployed broker and infrastructure configuration and must be verified operationally; this screen does not certify them.
              </p>

              <h4 className="text-sm font-bold text-slate-100">3. Retention, Export and Deletion</h4>
              <p>
                Review the Data Logbook and deployed storage configuration to understand what is retained. Export required records before clearing browser data or cloud collections; deletion and retention periods are controlled by the user and deployment settings.
              </p>

              <h4 className="text-sm font-bold text-slate-100">4. Support</h4>
              <p className="text-xs text-slate-400">
                Use only a verified support address configured by the application owner. Never send passwords, API secrets or access tokens in support messages.
              </p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="bg-slate-950 border-t border-slate-800 p-4 flex items-center justify-between text-xs text-slate-400">
          <span className="flex items-center gap-1.5 text-amber-300 font-medium">
            <Info className="w-4 h-4" /> Internal disclosure • Not independent legal certification • Updated 29 Aug 2026
          </span>
          <button
            onClick={onClose}
            className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold rounded-lg transition-all"
          >
            Close Disclosures
          </button>
        </div>
      </div>
    </div>
  );
}
