/** The parts the analytics panels are made of. */

import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, Info } from '@/components/ui/icons';

/** The content of a panel: parts with a line between them. */
export const PanelContainer = ({ children }: { children: ReactNode }) => <div className="divide-y divide-rule">{children}</div>;

/** A part of a panel. */
export function Section({ title, info, action, children }: { title?: string; info?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="px-4 py-4 sm:px-6">
      {title && (
        // As high as the buttons that can appear in it, so nothing moves when they do
        <div className="mb-2 flex min-h-7 items-center gap-1.5">
          <h3 className="type-column truncate text-gray-600">{title}</h3>
          {info && <InfoTip label={`About ${title.toLowerCase()}`}>{info}</InfoTip>}
          {action && <div className="ml-auto flex shrink-0 items-center gap-1">{action}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

/** An explanation behind an icon, for the pointer and for the keyboard. */
function InfoTip({ label, children }: { label: string; children: string }) {
  const id = useId();
  const anchor = useRef<HTMLButtonElement>(null);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const show = () => {
    const box = anchor.current?.getBoundingClientRect();
    // Half its width plus a margin, so that it stays inside the window
    if (box) setPosition({ top: box.top - 8, left: Math.min(box.left + box.width / 2, window.innerWidth - 148) });
  };
  const hide = () => setPosition(null);
  return (
    <>
      <button ref={anchor} type="button" aria-label={label} aria-describedby={position ? id : undefined} onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide} className="shrink-0 cursor-help rounded-xs text-gray-600 hover:text-gray-900">
        <Info className="size-3.5" />
      </button>
      {position &&
        createPortal(
          <div id={id} role="tooltip" style={position} className="pointer-events-none fixed z-[99999] w-[280px] -translate-x-1/2 -translate-y-full rounded-xs border border-rule bg-white px-3 py-2 text-xs text-gray-900 shadow-xl">
            {children}
          </div>,
          document.body
        )}
    </>
  );
}

/** Names with their values, one a line. */
export function Facts({ rows }: { rows: [name: string, value: string | number][] }) {
  return (
    <dl className="grid grid-cols-[1fr_auto] items-baseline gap-x-4 gap-y-2 text-sm">
      {rows.map(([name, value]) => (
        <div key={name} className="contents">
          <dt className="text-gray-600">{name}</dt>
          <dd className="type-figure text-right text-gray-900">{typeof value === 'number' ? value.toLocaleString() : value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A row that shows its images in the gallery. It reaches both edges of the panel. */
export const FilterRow = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => (
  <li>
    <button type="button" onClick={onClick} className="flex h-9 w-full items-center gap-3 px-4 text-left text-sm text-gray-900 transition-colors hover:bg-band focus-visible:-outline-offset-2 sm:px-6">
      {children}
      <ChevronRight className="size-3.5 shrink-0 text-gray-600" />
    </button>
  </li>
);

/**
 * The room of a chart. Recharts warns when it is drawn without a size, which a panel in a closed tab does not have.
 */
export function ChartArea({ height, children }: { height: number; children: ReactNode }) {
  const area = useRef<HTMLDivElement>(null);
  const [hasSize, setHasSize] = useState(false);

  useEffect(() => {
    if (!area.current) return;
    const observer = new ResizeObserver(([entry]) => setHasSize(entry.contentRect.width > 0));
    observer.observe(area.current);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={area} style={{ height }}>
      {hasSize && children}
    </div>
  );
}
