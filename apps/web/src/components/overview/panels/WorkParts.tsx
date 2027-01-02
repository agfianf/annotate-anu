/** What the panels about the work share besides their words in `lib/overview-work.ts`. */

import { Link, type LinkProps } from '@tanstack/react-router';
import { useState, type PointerEvent, type ReactNode } from 'react';
import { MarkTip, PanelError, type Failed } from '@/components/home/parts';
import { plural } from '@/lib/format';
import { cn } from '@/lib/utils';
import { PADDED, tipAbove, type Tip } from './work-parts';

/** Who sees only a part of the project has no figures about all of it, and asking again would not change that. */
export function PanelFailure({ title, query }: { title: string; query: Failed }) {
  const status = (query.error as { response?: { status?: number } } | null)?.response?.status;
  if (status === 403) return <p className={cn(PADDED, 'text-sm text-gray-600')}>This is about the whole project, and you work on a part of it.</p>;
  return <PanelError title={title} query={query} />;
}

/** What a panel found, with a sentence about it. */
export const Found = ({ children, detail, className }: { children: ReactNode; detail?: ReactNode; className?: string }) => (
  <div className={className}>
    <h3 className="type-finding text-gray-900 [overflow-wrap:anywhere]">{children}</h3>
    {detail && <p className="mt-0.5 text-sm text-gray-600">{detail}</p>}
  </div>
);

export const StripLink = (props: LinkProps) => <Link {...props} className="whitespace-nowrap text-sm font-medium text-brand-700 hover:underline" />;

interface MoreButtonProps {
  count: number;
  showsAll: boolean;
  onToggle: () => void;
  noun: string;
  many?: string;
  className?: string;
}

/** Below the first rows of a long list. */
export const MoreButton = ({ count, showsAll, onToggle, noun, many, className }: MoreButtonProps) =>
  count > 0 && (
    <p className={className}>
      <button type="button" aria-expanded={showsAll} onClick={onToggle} className="text-sm font-medium text-brand-700 hover:underline">
        {showsAll ? 'Show fewer' : `Show ${plural(count, `more ${noun}`, `more ${many ?? `${noun}s`}`)}`}
      </button>
    </p>
  );

/** The numbers at the side of a chart, from 0 up. */
export const Axis = ({ steps, height }: { steps: readonly number[]; height: number }) => {
  const top = steps[steps.length - 1];
  return (
    <div aria-hidden="true" className="type-figure relative text-right text-gray-600">
      {/* Keeps the room for the widest number, the others stand on top of it */}
      <span className="invisible">{top.toLocaleString()}</span>
      {steps.map((step) => (
        <span key={step} className="absolute right-0 translate-y-1/2" style={{ bottom: (step / top) * height }}>
          {step.toLocaleString()}
        </span>
      ))}
    </div>
  );
};

interface BarsProps {
  /** The last one is today. */
  counts: readonly number[];
  /** The value of the full height. */
  top: number;
  height: number;
  words: (index: number) => string;
  className?: string;
}

/** A bar for each day. Those of the last seven are strong, because the finding is about them. Place it in a box with `relative`, which the words on a bar stay in. */
export function DayBars({ counts, top, height, words, className }: BarsProps) {
  const [tip, setTip] = useState<Tip | null>(null);
  const show = (event: PointerEvent, index: number) => {
    const bar = event.currentTarget.lastElementChild ?? event.currentTarget;
    const box = event.currentTarget.closest('.relative');
    if (box) setTip({ ...tipAbove(bar, box), words: words(index) });
  };
  return (
    <>
      <div aria-hidden="true" className={cn('flex items-end', className)} style={{ height }} onPointerLeave={() => setTip(null)}>
        {counts.map((count, index) => (
          <span key={index} onPointerEnter={(event) => show(event, index)} className="group flex h-full min-w-0 flex-1 items-end justify-center">
            <span className={cn('w-[calc(100%-2px)] rounded-t-xs group-hover:opacity-70', index < counts.length - 7 ? 'bg-brand-300 dark:bg-brand-800' : 'bg-brand-500 dark:bg-(--brand-edge)')} style={{ height: count > 0 ? Math.max(2, (count / top) * height) : 0 }} />
          </span>
        ))}
      </div>
      {tip && (
        <MarkTip x={tip.x} bottom={tip.bottom}>
          {tip.words}
        </MarkTip>
      )}
    </>
  );
}
