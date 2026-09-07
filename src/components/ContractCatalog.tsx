import React, { useState, useEffect, useMemo, useRef } from 'react';
import { TradeableContract, LiveTradeSignal, ActivePosition } from '../types';
import { ContractSparkline } from './ContractSparkline';
import { Zap, PlusCircle, Zap as ZapIcon } from 'lucide-react';
import { lookupLiveQuote } from '../utils/quoteLookup';
import { generateLiveSignals } from '../utils/quantEngine';

const allCategories = ['ALL', 'SPY_FNO', 'QQQ_FNO', 'DIA_FNO', 'IWM_FNO', 'STOCK_FNO', 'EQUITY_INTRADAY'] as const;

// Feed badge component
const FeedBadge: React.FC<{ quote: any }> = ({ quote }) => {
  if (!quote || !quote.isLtpAvailable || !quote.timestampMs) {
    return <span className="text-[8px] bg-gray-800 text-gray-500 px-1 py-0.5 rounded font-bold border border-gray-700">NO FEED</span>;
  }
  const ageSec = (Date.now() - quote.timestampMs) / 1000;
  if (ageSec <= 45) {
    return <span className="text-[8px] bg-emerald-950 text-emerald-300 px-1 py-0.5 rounded font-bold border border-emerald-500/40">ACTIVE</span>;
  } else if (ageSec <= 60) {
    return <span className="text-[8px] bg-amber-950 text-amber-300 px-1 py-0.5 rounded font-bold border border-amber-500/40">STALE</span>;
  } else {
    return <span className="text-[8px] bg-gray-800 text-gray-400 px-1 py-0.5 rounded font-bold border border-gray-600">PAUSED</span>;
  }
};

interface ContractCatalogProps {
  contracts: TradeableContract[];
  liveQuotes: Record<string, any>;
  spotIndices: Record<string, number>;
  positions: ActivePosition[];
  liveSignals: LiveTradeSignal[];
  onSelectContract: (symbol: string) => void;
  onScanSignalsForContract: (symbol: string, category: string) => Promise<void>;
  triggerFeedback: (msg: string) => void;
  isScanning: boolean;
  isAiScanning: boolean;
}

export const ContractCatalog: React.FC<ContractCatalogProps> = ({
  contracts,
  liveQuotes,
  spotIndices,
  positions,
  liveSignals,
  onSelectContract,
  onScanSignalsForContract,
  triggerFeedback,
  isScanning,
  isAiScanning
}) => {
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | keyof typeof contracts[0]['category']>('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedContractSymbol, setSelectedContractSymbol] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(120);
  const [isSearchFocused, setIsSearchFocused] = useState(false);

  // Categories derived from contracts
  const allCategories = useMemo(() => {
    const cats = new Set(contracts.map(c => c.category));
    return ['ALL', ...Array.from(cats).sort()] as const;
  }, [contracts]);

  // Filter and sort contracts
  const displayedContracts = useMemo(() => {
    let filtered = [...contracts];

    // Category filter
    if (categoryFilter !== 'ALL') {
      filtered = filtered.filter(c => c.category === categoryFilter);
    }

    // Search filter
    if (searchTerm.trim()) {
      const term = searchTerm.toLowerCase().trim();
      filtered = filtered.filter(c => 
        c.symbol.toLowerCase().includes(term) || 
        c.tradingsymbol.toLowerCase().includes(term) ||
        c.category.toLowerCase().includes(term)
      );
    }

    // Sort: options first by moneyness, then equities
    return filtered.sort((a, b) => {
      const aIsOption = a.optionType === 'CE' || a.optionType === 'PE';
      const bIsOption = b.optionType === 'CE' || b.optionType === 'PE';
      if (aIsOption !== bIsOption) return aIsOption ? -1 : 1;
      if (a.moneyness && b.moneyness) {
        const moneynessOrder = { 'ITM': 0, 'ATM': 1, 'OTM': 2 };
        return (moneynessOrder[a.moneyness as keyof typeof moneynessOrder] ?? 3) - (moneynessOrder[b.moneyness as keyof typeof moneynessOrder] ?? 3);
      }
      return a.symbol.localeCompare(b.symbol);
    });
  }, [contracts, categoryFilter, searchTerm]);

  // Debounced search input handler
  const handleSearchChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setSearchTerm(e.target.value);
    setVisibleCount(120); // Reset visible count on new search
  };

  return (
    <div className="bg-[#111827] border border-[#1F2937] flex flex-col h-full min-h-0">
      {/* Header with Search & Category Filter */}
      <div className="flex flex-col gap-2 p-3 border-b border-[#1F2937] bg-[#0B0F19]">
        {/* Search Bar */}
        <div className="relative">
          <input
            type="text"
            value={searchTerm}
            onChange={handleSearchChange}
            onFocus={() => setIsSearchFocused(true)}
            onBlur={() => setIsSearchFocused(false)}
            placeholder="Search contracts... (symbol, category, strike)"
            className={`w-full px-3 py-2 bg-[#0A0B0E] border rounded text-white text-xs font-mono placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-500/50 transition-all ${
              isSearchFocused ? 'border-blue-500/50' : 'border-[#1F2937]'
            }`}
          />
        </div>

        {/* Category Quick-Select Ribbon */}
        <div className="flex flex-wrap gap-1.5 overflow-x-auto no-scrollbar">
          {allCategories.map((cat) => (
            <button
              key={cat}
              onClick={() => {
                setCategoryFilter(cat);
                triggerFeedback(`Filtered contract universe: ${cat.replace('_', ' ')}`);
              }}
              className={`px-2 py-0.5 rounded transition-all font-bold ${
                categoryFilter === cat ? 'bg-blue-600 text-white shadow' : 'text-gray-400 hover:text-white'
              }`}
            >
              {cat === 'ALL'
                ? 'ALL'
                : cat === 'SPY_FNO'
                ? 'SPY'
                : cat === 'QQQ_FNO'
                ? 'QQQ'
                : cat === 'DIA_FNO'
                ? 'DIA'
                : cat === 'IWM_FNO'
                ? 'IWM'
                : cat === 'STOCK_FNO'
                ? 'STOCK F&O'
                : 'EQUITIES'}
            </button>
          ))}
        </div>
      </div>

      {/* High-Density Scrollable Table/List */}
      <div className="flex-1 overflow-y-auto pr-1 space-y-1.5 scrollbar-thin scrollbar-thumb-gray-700 scrollbar-track-gray-900/40">
        {displayedContracts.length === 0 ? (
          <div className="p-8 text-center text-gray-500 text-xs">
            No matching contracts found for "{searchTerm}".
          </div>
        ) : (
          displayedContracts.map((contract) => {
            const isSelected = selectedContractSymbol === contract.symbol;
            const quote = liveQuotes[contract.symbol] || liveQuotes[contract.tradingsymbol] || liveQuotes[`NFO:${contract.tradingsymbol}`] || liveQuotes[`NSE:${contract.symbol}`];
            const liveLtp = quote?.lastPrice ?? (contract.lastPrice > 0 ? contract.lastPrice : 0);
            const changePct = quote?.changePct ?? 0;
            const isCall = contract.symbol.includes('CE') || contract.optionType === 'CE';
            const isPut = contract.symbol.includes('PE') || contract.optionType === 'PE';

            return (
              <div
                key={contract.symbol}
                onClick={() => {
                  onSelectContract(contract.symbol);
                  triggerFeedback(`Armed contract: ${contract.symbol}`);
                }}
                className={`p-2 rounded-lg border cursor-pointer transition-all duration-150 relative ${
                  isSelected
                    ? 'bg-[#1E293B] border-blue-400 ring-2 ring-blue-500/50 shadow-md shadow-blue-500/10'
                    : 'bg-[#0A0B0E] border-[#1F2937] hover:border-gray-600 hover:bg-[#131B2E]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center space-x-1.5 min-w-0">
                    {/* Type indicator badge */}
                    <span className={`px-1.5 py-0.5 rounded text-[9.5px] font-black uppercase shrink-0 ${
                      isCall
                        ? 'bg-emerald-950 text-emerald-300 border border-emerald-500/40'
                        : isPut
                        ? 'bg-rose-950 text-rose-300 border border-rose-500/40'
                        : 'bg-blue-950 text-blue-300 border border-blue-500/40'
                    }`}>
                      {isCall ? 'CE' : isPut ? 'PE' : 'EQ'}
                    </span>

                    <div className="truncate">
                      <span className={`font-bold text-[11.5px] truncate block ${isSelected ? 'text-blue-300' : 'text-white'}`}>
                        {contract.symbol}
                      </span>
                      <span className="text-[9.5px] text-gray-400 block truncate">
                        {contract.category.replace(/_/g, ' ')} • Lot: {contract.lotSize}
                      </span>
                    </div>
                  </div>

                  {/* Center: Mini Sparkline with AutoTrader Execution Markers */}
                  <div className="hidden sm:block shrink-0 px-1">
                    <ContractSparkline
                      symbol={contract.symbol}
                      currentLtp={liveLtp}
                      positions={positions}
                      liveSignals={liveSignals}
                      width={90}
                      height={28}
                      showTooltip={true}
                    />
                  </div>

                  {/* Right side: Live LTP & Quick Action */}
                  <div className="text-right shrink-0 space-y-0.5">
                    <div className="flex items-center justify-end space-x-1">
                      <span className="text-xs font-black text-white font-mono">
                        {liveLtp > 0 ? `$${liveLtp.toFixed(2)}` : '$--'}
                      </span>
                      {changePct !== 0 && (
                        <span className={`text-[9.5px] font-bold flex items-center ${changePct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {changePct >= 0 ? '+' : ''}{changePct.toFixed(1)}%
                        </span>
                      )}
                      {/* MD-DATA-03: Honest feed badge */}
                      <FeedBadge quote={quote} />
                    </div>

                    <div className="flex items-center justify-end space-x-1">
                      {contract.moneyness && (
                        <span className={`text-[8.5px] font-extrabold px-1 rounded border ${
                          contract.moneyness === 'ATM'
                            ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                            : contract.moneyness === 'ITM'
                            ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                            : 'bg-blue-500/20 text-blue-300 border-blue-500/40'
                        }`}>
                          {contract.moneyness}
                        </span>
                      )}

                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          triggerFeedback(`Scanning AI quant models for ${contract.symbol}...`);
                          onScanSignalsForContract(contract.symbol, contract.category);
                        }}
                        disabled={isScanning || (quote && quote.timestampMs && (Date.now() - quote.timestampMs) > 60000)}
                        className={`text-[9px] bg-indigo-600/40 hover:bg-indigo-600 text-indigo-200 px-1.5 py-0.5 rounded font-bold border border-indigo-500/40 flex items-center space-x-0.5 transition-colors ${(quote && quote.timestampMs && (Date.now() - quote.timestampMs) > 60000) ? 'opacity-40 cursor-not-allowed' : ''}`}
                        title="Generate instant AI quant signal for this contract"
                      >
                        <Zap className="w-2.5 h-2.5" />
                        <span>SCAN</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
        )}

        {/* Load More Button */}
        {filteredContracts.length > visibleCount && (
          <div className="pt-2 text-center pb-2">
            <button
              onClick={() => {
                setVisibleCount((prev) => prev + 30);
                triggerFeedback(`Expanded catalog to show ${visibleCount + 30} assets.`);
              }}
              className="bg-gray-800 hover:bg-gray-700 text-gray-300 hover:text-white font-bold px-3 py-1.5 rounded text-[10.5px] border border-gray-700 inline-flex items-center space-x-1.5 cursor-pointer shadow"
            >
              <PlusCircle className="w-3.5 h-3.5 text-blue-400" />
              <span>SHOW MORE ({filteredContracts.length - visibleCount} MORE)</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

const allCategories = ['ALL', 'SPY_FNO', 'QQQ_FNO', 'DIA_FNO', 'IWM_FNO', 'STOCK_FNO', 'EQUITY_INTRADAY'] as const;

export default ContractCatalog;