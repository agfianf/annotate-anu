import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import type { Tick } from './range-logic';

interface FrameProps {
  /** Lines across the plot, with their number on the left. From 0 at the bottom to 1. */
  lines: Tick[];
  /** Numbers below it. */
  ticks: Tick[];
  className?: string;
  children: ReactNode;
}

/** What is beside and below a plot. The range bar and everything else below it starts where the plot does, `GUTTER` from the left. */
export const GUTTER = 'ml-9';

export function Frame({ lines, ticks, className, children }: FrameProps) {
  return (
    <div className={cn('relative', GUTTER)}>
      <div className={cn('relative border-b border-gray-500', className)}>
        {lines.map(({ at, text }) => (
          <span key={at} aria-hidden="true" className="absolute inset-x-0 border-t border-rule" style={{ bottom: `${100 * at}%` }}>
            <span className="type-figure absolute right-full -translate-y-1/2 whitespace-nowrap pr-1.5 text-gray-600">{text}</span>
          </span>
        ))}
        {children}
      </div>
      {/* The letters are all equally wide, so the room of a number is known, and the first and the last one stay within the plot */}
      <div aria-hidden="true" className="type-figure relative h-5.5 text-gray-600">
        {ticks.map(({ at, text }) => (
          <span key={text}>
            {/\d/.test(text) && <span className="absolute top-0 h-1 border-l border-gray-500" style={{ left: `${100 * at}%` }} />}
            <span className="absolute top-1.5 whitespace-nowrap" style={{ left: `clamp(0px, ${(100 * at).toFixed(2)}% - ${text.length / 2}ch, 100% - ${text.length}ch)` }}>
              {text}
            </span>
          </span>
        ))}
      </div>
    </div>
  );
}
