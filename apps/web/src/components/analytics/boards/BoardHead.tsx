import type { ReactNode } from 'react';

export interface Figure {
  name: string;
  value: string;
  /** What it is part of, or its unit. */
  of?: string;
  /** More about it, on hover. */
  title?: string;
}

/** The numbers of a board at a glance, next to each other. */
export const Figures = ({ figures }: { figures: Figure[] }) => (
  <dl aria-label="At a glance" className="grid grid-cols-2 gap-px overflow-hidden border-b border-rule @min-[560px]:grid-cols-3 @min-[820px]:auto-cols-fr @min-[820px]:grid-flow-col @min-[820px]:grid-cols-none">
    {figures.map(({ name, value, of, title }) => (
      <div key={name} title={title} className="min-w-0 px-4 py-2.5 outline outline-rule @min-[560px]:px-5">
        <dt className="text-xs text-gray-600">{name}</dt>
        <dd className="mt-0.5 flex flex-wrap items-baseline gap-x-1.5">
          <span className="whitespace-nowrap font-(family-name:--font-figure) text-sm font-medium tabular-nums tracking-tight text-gray-900">{value}</span>
          {of && <span className="type-figure whitespace-nowrap text-gray-600">{of}</span>}
        </dd>
      </div>
    ))}
  </dl>
);

interface LegendProps {
  /** What the grey line is, such as "all 369 images". Nothing while the charts show all of them. */
  line?: string;
  children?: ReactNode;
}

/** How to read the charts, and how to use them. Once for all of them. */
export const Legend = ({ line, children }: LegendProps) => (
  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-rule px-4 py-2 text-xs text-gray-600 @min-[560px]:px-5">
    <span>Click a bar or drag a handle to filter</span>
    {line && (
      <span className="flex items-center gap-1.5">
        <svg aria-hidden="true" viewBox="0 0 16 10" className="h-2.5 w-4 fill-none stroke-gray-500">
          <path d="M0 9.5H4V4.5H8V.5H12V6.5H16" />
        </svg>
        line: {line}, same height
      </span>
    )}
    {children}
  </div>
);

export const Swatch = ({ color, className, children }: { color?: string; className?: string; children: string }) => (
  <span className="flex items-center gap-1.5 whitespace-nowrap">
    <span aria-hidden="true" className={`size-2.5 rounded-[2px] ${className ?? ''}`} style={{ background: color }} />
    {children}
  </span>
);
