import type { ReviewVerdict } from '@/lib/data-management-client';
import { REVIEW_WORDS } from '@/lib/review';
import { cn } from '@/lib/utils';
import { GoodIcon, NeedsFixIcon } from './explore-icons';

/** The verdict of a review as a small square, or an empty one while there is none. */
export function VerdictMark({ verdict, className }: { verdict: ReviewVerdict | null; className?: string }) {
  return (
    <span
      title={verdict ? REVIEW_WORDS[verdict] : undefined}
      className={cn(
        'grid size-[18px] shrink-0 place-items-center rounded-xs border text-white',
        verdict === 'good' ? 'border-success-700 bg-success-700' : verdict === 'needs_fix' ? 'border-red-600 bg-red-600' : 'border-gray-300 bg-white/85 dark:border-white/80',
        className
      )}
    >
      {verdict === 'good' && <GoodIcon className="size-3.5" />}
      {verdict === 'needs_fix' && <NeedsFixIcon className="size-3.5" />}
    </span>
  );
}
