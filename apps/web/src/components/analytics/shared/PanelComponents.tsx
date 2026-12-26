/** The parts the analytics panels are made of. */

import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Info } from '@/components/ui/icons';

/** Room around the content of a panel. Space keeps its groups apart, so they need no boxes. */
export const PanelContainer = ({ children }: { children: ReactNode }) => <div className="space-y-7 p-4">{children}</div>;

/** A titled group of a panel. */
export function Section({ title, info, action, children }: { title: string; info?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section>
      {/* As high as the buttons that can appear in it, so nothing moves when they do. */}
      <div className="mb-2 flex min-h-7 items-center gap-1.5">
        <h3 className="truncate text-sm font-semibold text-gray-900">{title}</h3>
        {info && <InfoTip label={`About ${title.toLowerCase()}`}>{info}</InfoTip>}
        {action && <div className="ml-auto flex shrink-0 items-center gap-1">{action}</div>}
      </div>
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
      <button ref={anchor} type="button" aria-label={label} aria-describedby={position ? id : undefined} onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide} className="shrink-0 cursor-help rounded text-gray-500 hover:text-gray-900">
        <Info className="h-3.5 w-3.5" />
      </button>
      {position &&
        createPortal(
          <div id={id} role="tooltip" style={position} className="pointer-events-none fixed z-[99999] w-[280px] -translate-x-1/2 -translate-y-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs text-gray-700 shadow-lg">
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
    <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1.5 text-sm">
      {rows.map(([name, value]) => (
        <div key={name} className="contents">
          <dt className="text-gray-600">{name}</dt>
          <dd className="text-right font-medium tabular-nums text-gray-900">{typeof value === 'number' ? value.toLocaleString() : value}</dd>
        </div>
      ))}
    </dl>
  );
}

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
