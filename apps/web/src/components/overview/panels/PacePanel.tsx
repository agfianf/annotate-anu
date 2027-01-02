/** Images annotated by the end of each week, and when all will be if it goes on like this. */

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { MarkTip } from '@/components/home/parts';
import { axisSteps, dateOf } from '@/lib/home-figures';
import { paceQuery, type Pace } from '@/lib/overview-client';
import { dayAndMonth, paceOutlook, type PaceOutlook } from '@/lib/overview-work';
import { cn } from '@/lib/utils';
import type { PanelProps } from '../panel';
import { Axis, Found, PanelFailure } from './WorkParts';
import { PADDED } from './work-parts';

const HEIGHT = 150;
const WEEKS = 8;

export const PaceEnd = () => <span className="type-figure text-gray-600">{WEEKS} weeks</span>;

function Plot({ pace, end, now }: { pace: Pace; end: PaceOutlook['end']; now: Date }) {
  const [shown, setShown] = useState<number | null>(null);
  const { total_images: total, weeks } = pace;
  // A week is one wide. After the day on which all are done there is room for half its date
  const today = weeks.length;
  const width = today + (end ? end.weeks * 1.12 + 0.3 : 0);
  const x = (week: number) => `${(100 * week) / width}%`;
  const y = (images: number) => (Math.min(images, total) / total) * HEIGHT;
  // The line of all images is the top, and a number too close to it would lie on its own
  const steps = [...axisSteps(total).filter((step) => step < total * 0.88), total];
  const week = shown === null ? undefined : weeks[shown];
  const name = (date: Date) => dayAndMonth(date, now, 'short');
  const last = weeks[weeks.length - 1];
  const words = ({ start, images, by_people }: Pace['weeks'][number]) => `Week from ${name(dateOf(start))}: ${images.toLocaleString()} in all, ${by_people.toLocaleString()} of them that week by people`;
  return (
    <div className="mt-4 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2">
      <Axis steps={steps} height={HEIGHT} />
      <div className="relative border-b border-gray-600" style={{ height: HEIGHT + 1 }} onPointerLeave={() => setShown(null)}>
        {steps.slice(1).map((step) => (
          <span key={step} aria-hidden="true" className={cn('absolute inset-x-0 border-t', step === total ? 'border-tint' : 'border-rule')} style={{ bottom: y(step) }} />
        ))}
        {weeks.map(({ start, images }, index) => (
          <span key={start} aria-hidden="true" onPointerEnter={() => setShown(index)} className="group absolute inset-y-0 flex items-end justify-center" style={{ left: x(index), width: x(1) }}>
            <span className="w-3/4 rounded-t-xs bg-brand-500 group-hover:opacity-70 dark:bg-(--brand-edge)" style={{ height: images > 0 ? Math.max(2, y(images)) : 0 }} />
          </span>
        ))}
        {end && (
          <>
            <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-y-0 overflow-visible text-brand-500" style={{ left: x(today), width: x(end.weeks), height: HEIGHT }}>
              <line x1="0" y1={100 - (100 * y(last.images)) / HEIGHT} x2="100" y2="0" stroke="currentColor" strokeWidth="2" strokeDasharray="3 5" vectorEffect="non-scaling-stroke" />
            </svg>
            <span aria-hidden="true" className="absolute size-2.5 -translate-x-1/2 translate-y-1/2 rounded-full border-2 border-brand-500 bg-white" style={{ left: x(today + end.weeks), bottom: HEIGHT }} />
          </>
        )}
        {week && shown !== null && (
          <MarkTip x={(shown + 0.5) / width} bottom={Math.min(y(week.images), HEIGHT - 32) + 8}>
            {words(week)}
          </MarkTip>
        )}
        <ul className="sr-only">
          {weeks.map((each) => (
            <li key={each.start}>{words(each)}</li>
          ))}
        </ul>
      </div>
      <div aria-hidden="true" className="type-figure relative col-start-2 h-[22px] pt-1.5 text-gray-600">
        <span>{name(dateOf(weeks[0].start))}</span>
        {today / width > 0.35 && (
          <span className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: x(today - 0.5) }}>
            {name(dateOf(last.start))}
          </span>
        )}
        {end && end.weeks / width > 0.2 && (
          <span className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: x(today + end.weeks) }}>
            {name(end.date)}
          </span>
        )}
      </div>
    </div>
  );
}

export function PacePanel({ project }: PanelProps) {
  const query = useQuery(paceQuery(project.id, WEEKS));
  if (!query.data && query.error) return <PanelFailure title="Could not load the pace" query={query} />;
  if (!query.data) {
    return (
      <div role="status" aria-label="Loading" className={PADDED}>
        <div className="skeleton h-[26px] w-96 max-w-full" />
        <div className="skeleton mt-1.5 h-4 w-64 max-w-full" />
        <div className="skeleton mt-4" style={{ height: HEIGHT + 23 }} />
      </div>
    );
  }
  const now = new Date(query.dataUpdatedAt);
  const { finding, detail, end } = paceOutlook(query.data, now);
  const { total_images: total, weeks } = query.data;
  return (
    <div className={PADDED}>
      <Found detail={detail}>{finding}</Found>
      {total > 0 && weeks.length > 0 && <Plot pace={query.data} end={end} now={now} />}
    </div>
  );
}
