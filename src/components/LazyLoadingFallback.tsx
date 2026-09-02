import React from 'react';
import { Loader2 } from 'lucide-react';

interface LazyLoadingFallbackProps {
  label?: string;
}

export const LazyLoadingFallback: React.FC<LazyLoadingFallbackProps> = ({
  label = 'Loading Terminal Module...'
}) => (
  <div className="flex flex-col items-center justify-center min-h-[280px] p-8 bg-[#0D1117] border border-gray-800/80 rounded-xl space-y-3">
    <Loader2 className="w-8 h-8 text-amber-400 animate-spin" />
    <span className="text-xs font-mono font-bold text-gray-400 tracking-wider uppercase">
      {label}
    </span>
  </div>
);
