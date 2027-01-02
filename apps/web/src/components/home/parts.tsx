/** What the panels of Home share: how they fail, what their charts found and the words on a mark. */

import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { ErrorState } from '@/components/ui/PageState';
import { cn } from '@/lib/utils';

/** What a panel needs of a query to offer another try. */
export interface Failed {
  error: unknown;
  isFetching: boolean;
  refetch: () => unknown;
}

/** Somebody who is limited to some tasks or jobs may not see what covers the whole project. That is no failure, and another try would not help. */
const isClosed = (error: unknown) => (error as { response?: { status?: number } } | null)?.response?.status === 403;

export const PanelError = ({ title, query }: { title: string; query: Failed }) =>
  isClosed(query.error) ? (
    <p className="p-4 text-sm text-gray-600 sm:px-6 sm:py-5">This covers the whole project, and you work on a part of it.</p>
  ) : (
    <ErrorState title={title} error={query.error} onRetry={() => void query.refetch()} isRetrying={query.isFetching} className="py-8" />
  );

/** What a chart found, with its legend at the end. */
export function Finding({ children, legend }: { children: ReactNode; legend?: { label: string; mark: string }[] }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <h3 className="type-finding min-w-0 text-gray-900">{children}</h3>
      {legend && (
        <ul className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-gray-900">
          {legend.map(({ label, mark }) => (
            <li key={label} className="flex items-center gap-2">
              <span aria-hidden="true" className={cn('size-2.5 rounded-xs', mark)} />
              {label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The words on the mark under the pointer. It stays between the sides of the chart, whose element has to be positioned. `x` is a share of its width, `bottom` in pixels. */
export function MarkTip({ x, bottom, children }: { x: number; bottom: number; children: ReactNode }) {
  const element = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const tip = element.current!;
    const room = tip.parentElement!.clientWidth;
    tip.style.left = `${Math.max(0, Math.min(x * room - tip.offsetWidth / 2, room - tip.offsetWidth))}px`;
  });
  return (
    <div ref={element} aria-hidden="true" style={{ bottom }} className="pointer-events-none absolute z-10 w-max max-w-full rounded-xs bg-primary px-2 py-1.5 text-xs text-primary-foreground">
      {children}
    </div>
  );
}
