import React from 'react';
import { TradingPerformanceSummary } from '../components/TradingPerformanceSummary.js';
import { PositionsTracker } from '../components/PositionsTracker.js';
import { ActivePosition, TradeOrder } from '../types.js';
import { ToastNotification } from '../components/ToastContainer.js';
import { AutomationHealthPanel } from '../components/AutomationHealthPanel.js';

interface PositionsDeskScreenProps {
  positions: ActivePosition[];
  setPositions: React.Dispatch<React.SetStateAction<ActivePosition[]>>;
  orderHistory: TradeOrder[];
  quotes: Record<string, any>;
  isFetchingQuotes: boolean;
  isSyncingZerodha: boolean;
  triggerUserFeedback: (msg: string) => void;
  addToast: (type: ToastNotification['type'], title: string, message: string) => void;
  handleExitPosition: (posId: string, exitPrice?: number, exitReason?: string) => Promise<void>;
  handleForceRemovePosition: (posId: string) => void;
  handleFetchLiveQuotes: (silent?: boolean) => Promise<void>;
  handleSyncZerodhaPositionsAndOrders: () => Promise<void>;
}

export const PositionsDeskScreen: React.FC<PositionsDeskScreenProps> = ({
  positions,
  setPositions,
  orderHistory,
  quotes,
  isFetchingQuotes,
  isSyncingZerodha,
  triggerUserFeedback,
  addToast,
  handleExitPosition,
  handleForceRemovePosition,
  handleFetchLiveQuotes,
  handleSyncZerodhaPositionsAndOrders,
}) => {
  return (
    <div className="space-y-5 animate-in fade-in duration-200">
      <AutomationHealthPanel positions={positions} />
      {/* Trading Performance & Realized P&L Summary */}
      <TradingPerformanceSummary
        positions={positions}
        orderHistory={orderHistory}
        onTriggerFeedback={triggerUserFeedback}
      />

      {/* Active Positions Desk */}
      <PositionsTracker
        positions={positions}
        orders={orderHistory}
        quotes={quotes}
        onExitPosition={handleExitPosition}
        onForceRemovePosition={handleForceRemovePosition}
        onRefreshQuotes={() => handleFetchLiveQuotes(false)}
        isFetchingQuotes={isFetchingQuotes}
        onSyncZerodhaPositions={handleSyncZerodhaPositionsAndOrders}
        isSyncingZerodha={isSyncingZerodha}
        onUpdatePositionParams={(posId, updates) => {
          setPositions((prev) => prev.map((p) => (p.id === posId ? { ...p, ...updates } : p)));
          triggerUserFeedback(`Updated position risk parameters.`);
        }}
        onClearAllPositions={() => {
          setPositions([]);
          localStorage.removeItem('marinedrive_positions');
          triggerUserFeedback('Cleared all local positions from tracking desk.');
          addToast('INFO', 'Tracking Desk Cleared', 'All open positions removed from tracking desk.');
        }}
      />
    </div>
  );
};
