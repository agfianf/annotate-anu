/** A thin line below the name of a filter: how many of the images found it applies to. Every line of the panel has the same length for "all of them", so that one sees which is common and which is rare without reading a number. */

import { shareOf } from '@/lib/share';
import { cn } from '@/lib/utils';

interface ShareBarProps {
  count?: number;
  /** The images found. */
  of?: number;
  /** Of the label or the tag. Without one it is blue, or what the class says. */
  color?: string;
  barClass?: string;
}

export function ShareBar({ count, of, color, barClass = 'bg-brand-500' }: ShareBarProps) {
  const share = shareOf(count, of);
  if (share === null) return null;
  return (
    <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-[3px] overflow-hidden rounded-xs bg-rule/60">
      <span className={cn('block h-full origin-left transition-transform duration-200 ease-out motion-reduce:transition-none', !color && barClass)} style={{ backgroundColor: color, transform: `scaleX(${share})` }} />
    </span>
  );
}
