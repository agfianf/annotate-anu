/** How long the jobs of the user have waited: one square for each, in the column of its day. */

import { Link } from '@tanstack/react-router';
import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useWidth } from '@/components/qc/useWidth';
import { Panel } from '@/components/ui/Panel';
import { fitSquares, moveSquare, type Place } from '@/lib/home-figures';
import { byDay, jobName, LAST_DAY, oldestOf, waitedText, waitingFinding, WEEK, type WaitingJob } from '@/lib/my-work';
import { cn } from '@/lib/utils';
import { reviewPlace, WAITING, workPlace } from './home';
import { Finding, MarkTip } from './parts';

const DAYS = Array.from({ length: LAST_DAY + 1 }, (_, day) => day);
const dayName = (day: number) => (day === 0 ? 'today' : day === LAST_DAY ? `${day}+` : String(day));
const spokenDay = (day: number) => (day === 0 ? 'today' : day === LAST_DAY ? `${day} days or more` : day === 1 ? '1 day' : `${day} days`);

const KINDS = ['todo', 'returned', 'review'] as const;

const PLOT_HEIGHT = 136;
/** Room on top for "over a week" and for how many squares did not fit. */
const SQUARES_HEIGHT = 112;
const FLOOR = 3;

const placeOf = ({ item, kind }: WaitingJob) => (kind === 'review' ? reviewPlace(item) : workPlace(item));
const nameOf = ({ item: { project, task } }: WaitingJob) => `${project.name}, ${task.name}`;

function Squares({ jobs, columnWidth }: { jobs: WaitingJob[]; columnWidth: number }) {
  const days = useMemo(() => byDay(jobs), [jobs]);
  const { size, gap, perRow, most } = fitSquares(Math.max(...days.map(({ length }) => length)), columnWidth, SQUARES_HEIGHT);
  const drawn = days.map((day) => day.slice(0, most));
  const counts = drawn.map(({ length }) => length);
  // Only one square is a stop of the Tab key, the arrow keys go on from there
  const [stop, setStop] = useState<Place | null>(null);
  const [shown, setShown] = useState<Place | null>(null);
  const start = { day: counts.findIndex((count) => count > 0), index: 0 };
  const current = stop && drawn[stop.day][stop.index] ? stop : start;
  const tip = shown && drawn[shown.day][shown.index];
  const list = useRef<HTMLUListElement>(null);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const next = moveSquare(counts, perRow, current, event.key);
    if (next === current) return;
    event.preventDefault();
    setStop(next);
    list.current?.querySelector<HTMLElement>(`[data-place="${next.day}-${next.index}"]`)?.focus();
  };

  return (
    <>
      {/* The list is a group of links with one stop, so it says itself how to go through it */}
      <ul ref={list} aria-label="Your jobs by how long they have waited. The arrow keys go from job to job." onKeyDown={onKeyDown} className="absolute inset-0 flex items-end">
        {drawn.map((day, column) => {
          const hidden = days[column].length - day.length;
          return (
            <li key={column} className="relative min-w-0 flex-1" style={{ paddingBottom: FLOOR }}>
              {hidden > 0 && <span className="type-figure block pb-1 text-center text-gray-600">+{hidden}</span>}
              {day.length > 0 && (
                <span className="mx-auto flex flex-wrap-reverse content-start justify-center" style={{ gap, width: perRow * (size + gap) - gap }}>
                  {day.map((job, index) => {
                    const place = { day: column, index };
                    return (
                      <Link
                        key={job.item.job.id}
                        {...placeOf(job)}
                        data-place={`${column}-${index}`}
                        tabIndex={current.day === column && current.index === index ? 0 : -1}
                        aria-label={`${nameOf(job)}. ${jobName(job.item.job)}, ${WAITING[job.kind].label.toLowerCase()}, ${waitedText(job.days)}`}
                        onPointerEnter={() => setShown(place)}
                        onPointerLeave={() => setShown(null)}
                        onFocus={() => {
                          setStop(place);
                          setShown(place);
                        }}
                        onBlur={() => setShown(null)}
                        style={{ width: size, height: size }}
                        className={cn('shrink-0 rounded-xs transition-opacity duration-150 hover:opacity-70 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-600', WAITING[job.kind].mark)}
                      />
                    );
                  })}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {shown && tip && (
        <MarkTip x={(shown.day + 0.5) / DAYS.length} bottom={FLOOR + (Math.floor(shown.index / perRow) + 1) * (size + gap) + 4}>
          <p className="font-semibold">{nameOf(tip)}</p>
          <p>
            {jobName(tip.item.job)}, {waitedText(tip.days)}
          </p>
        </MarkTip>
      )}
    </>
  );
}

export function WaitingPanel({ jobs, hasMore, className }: { /** Missing while they load. */ jobs: WaitingJob[] | undefined; hasMore: boolean; className?: string }) {
  const plot = useRef<HTMLDivElement>(null);
  const width = useWidth(plot);
  const oldest = jobs && jobs.length > 1 ? oldestOf(jobs) : undefined;
  return (
    <Panel
      id="waiting-heading"
      title="Waiting time"
      className={className}
      isPadded
      end={
        oldest && (
          <Link {...placeOf(oldest)} className="hover:underline">
            Open the oldest
          </Link>
        )
      }
    >
      {jobs ? (
        <Finding legend={KINDS.filter((kind) => jobs.some((job) => job.kind === kind)).map((kind) => WAITING[kind])}>{waitingFinding(jobs.map(({ days }) => days), hasMore)}</Finding>
      ) : (
        <div className="mb-4 flex h-[26px] max-sm:h-20" role="status" aria-label="Loading">
          <div className="skeleton h-[26px] w-80 max-w-full" />
        </div>
      )}
      <div ref={plot} className="dotted-paper relative border-b border-gray-600" style={{ height: PLOT_HEIGHT + 1 }}>
        <div className="absolute inset-y-0 right-0 border-l border-rule bg-brand-500/7" style={{ width: `${(100 * (LAST_DAY - WEEK)) / DAYS.length}%` }}>
          <span className="type-figure absolute left-2.5 top-2 text-gray-600">over a week</span>
        </div>
        {jobs && width > 0 && <Squares jobs={jobs} columnWidth={width / DAYS.length} />}
      </div>
      <div aria-hidden="true" className="type-figure flex pt-1.5 text-gray-600">
        {DAYS.map((day) => (
          <span key={day} className="flex w-0 flex-1 justify-center whitespace-nowrap max-sm:first:justify-end">
            {dayName(day)}
          </span>
        ))}
      </div>
      {jobs && (
        <p className="sr-only">
          Jobs by days waited:{' '}
          {byDay(jobs)
            .flatMap(({ length }, day) => (length > 0 ? [`${spokenDay(day)}: ${length}`] : []))
            .join(', ')}
          .
        </p>
      )}
    </Panel>
  );
}
