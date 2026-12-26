import React from 'react';

interface Props {
  visible: boolean;
}

export const LoadingSplash: React.FC<Props> = ({ visible }) => {
  if (!visible) return null;
  return (
    <div
      className="fixed inset-0 z-[100] bg-[#070708] text-white flex flex-col items-center justify-center px-6 text-center select-none"
      role="status"
      aria-label="Loading TradingView 2.0"
    >
      <div className="space-y-3 max-w-md">
        <div className="text-3xl sm:text-4xl font-semibold tracking-tight text-white">
          TradingView 2.0
        </div>
        <div className="w-40 h-[2px] mx-auto bg-white/15 rounded-full overflow-hidden">
          <div className="h-full w-full bg-white rounded-full tv2-load-bar" />
        </div>
        <p className="text-[12.5px] leading-relaxed text-zinc-400">
          This is just a reference from the TradingView original. We do not have any license yet. This is a demo project.
        </p>
      </div>
    </div>
  );
};
