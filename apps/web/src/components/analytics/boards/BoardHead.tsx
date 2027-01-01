import type { ReactNode } from 'react';

/** Above the charts: how much they count, and what the colours mean. */
export function BoardHead({ count, isUpdating, children }: { count: string; isUpdating: boolean; children: ReactNode }) {
  return (
    <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-5 gap-y-1 border-b border-rule px-4 py-2 text-xs text-gray-600 @min-[560px]:px-5">
      <span role="status" className="type-figure text-gray-900">{isUpdating ? 'Updating' : count}</span>
      <span className="flex flex-wrap gap-x-4 gap-y-1">{children}</span>
    </div>
  );
}

export const Swatch = ({ color, className, children }: { color?: string; className?: string; children: string }) => (
  <span className="flex items-center gap-1.5 whitespace-nowrap">
    <span aria-hidden="true" className={`size-2.5 rounded-[2px] ${className ?? ''}`} style={{ background: color }} />
    {children}
  </span>
);
