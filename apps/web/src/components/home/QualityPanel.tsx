/** What reviewers said about all annotations they checked. */

import { Link } from '@tanstack/react-router';
import { useMemo } from 'react';
import { reviewSearch } from '@/components/qc/links';
import { Panel } from '@/components/ui/Panel';
import { qualityFinding, type Checked } from '@/lib/home-figures';
import { VERDICTS, type ListedVerdict, type QCSession } from '@/lib/qc-client';
import { countOf, VERDICT_ORDER } from '@/lib/review-list';
import { cn } from '@/lib/utils';
import { mostDisputed } from './home';
import { PanelError, type Failed } from './parts';

const colorOf = (verdict: ListedVerdict) => cn(VERDICTS[verdict].full, verdict === 'bad' && 'dark:bg-[#f0605c]');

interface QualityPanelProps {
  /** Missing while they load. */
  reviews: QCSession[] | undefined;
  failed?: Failed;
  /** The panel has the whole width, so the numbers stand next to what they say. */
  isWide?: boolean;
  className?: string;
}

export function QualityPanel({ reviews, failed, isWide, className }: QualityPanelProps) {
  const checked = useMemo(() => {
    const sum = (verdict: ListedVerdict) => (reviews ?? []).reduce((count, { stats }) => count + countOf(stats, verdict), 0);
    return Object.fromEntries(VERDICT_ORDER.map((verdict) => [verdict, sum(verdict)])) as unknown as Checked;
  }, [reviews]);
  const disputed = reviews && mostDisputed(reviews);
  const found = VERDICT_ORDER.filter((verdict) => checked[verdict] > 0);

  return (
    <Panel
      id="quality-heading"
      title="Quality"
      className={className}
      isPadded={!failed}
      end={
        disputed ? (
          <Link to="/dashboard/qc" search={reviewSearch(disputed.id, { show: 'disputed' })} className="hover:underline">
            Settle the disputed
          </Link>
        ) : (
          <Link to="/dashboard/qc" className="hover:underline">
            All reviews
          </Link>
        )
      }
    >
      {failed ? (
        <PanelError title="Could not load the reviews" query={failed} />
      ) : !reviews ? (
        <div role="status" aria-label="Loading" className={cn('space-y-5', !isWide && 'min-h-[227px]')}>
          <div className="skeleton h-6 w-72 max-w-full" />
          <div className="skeleton h-2.5 w-full" />
        </div>
      ) : (
        <div className={cn(isWide && 'lg:grid lg:grid-cols-[384px_minmax(0,1fr)] lg:gap-x-12')}>
          <div>
            <h3 className="type-finding text-gray-900">{qualityFinding(checked)}</h3>
            {found.length === 0 && <p className="mt-1.5 text-sm text-gray-600">In a review, people look at annotations and say which are good.</p>}
          </div>
          {found.length > 0 && (
            <div className={cn('mt-5', isWide && 'lg:mt-2')}>
              <div aria-hidden="true" className="flex h-2.5 gap-0.5">
                {found.map((verdict) => (
                  <span key={verdict} style={{ flexGrow: checked[verdict] }} className={cn('min-w-1 basis-0 rounded-xs', colorOf(verdict))} />
                ))}
              </div>
              <dl className={cn('mt-4 divide-y divide-rule', isWide && 'lg:grid lg:grid-cols-4 lg:gap-x-6 lg:divide-y-0')}>
                {VERDICT_ORDER.map((verdict) => (
                  <div key={verdict} className="flex items-center gap-2 py-[9px] text-sm text-gray-900">
                    <span aria-hidden="true" className={cn('size-2.5 rounded-xs', colorOf(verdict))} />
                    <dt className="flex-1">{VERDICTS[verdict].label}</dt>
                    <dd className="type-figure">{checked[verdict].toLocaleString()}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}
