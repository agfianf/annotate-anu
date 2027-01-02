/** Jobs as squares: one square is one job. Under the pointer it says which, and a click shows its images at the side. */

import { createContext, useContext, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { MarkTip } from '@/components/home/parts';
import { jobDetail, jobTitle, markLabel, markOf, squareSize, type JobInTask } from '@/lib/overview-work';
import { statusDot } from '@/lib/status';
import { cn } from '@/lib/utils';
import { useOverview } from '../actions';
import { tipAbove, type Tip } from './work-parts';

const PAPER = 'hsl(var(--background))';

/** Each has a form of its own, so that nobody needs the colours to tell them apart. */
const FORMS: Record<string, { className: string; backgroundImage?: string }> = {
  completed: { className: 'border-2 border-brand-600 bg-white' },
  review: { className: 'border-2 border-sky-500 bg-white' },
  curate: { className: 'border-2 border-sky-500 bg-white' },
  // A window in the middle: full, but not closed
  full: { className: cn(statusDot('in_progress'), 'bg-center bg-no-repeat bg-[length:38%_38%]'), backgroundImage: `linear-gradient(${PAPER}, ${PAPER})` },
  // The bar of a road sign that says no
  rejected: { className: cn(statusDot('rejected'), 'bg-center bg-no-repeat bg-[length:62%_20%]'), backgroundImage: `linear-gradient(${PAPER}, ${PAPER})` },
  // Half of it is there: somebody has it, and the work is still to come
  assigned: { className: 'border border-purple-500', backgroundImage: 'linear-gradient(135deg, var(--color-purple-500) 50%, transparent 50%)' },
  pending: { className: 'border border-gray-400' },
};
const formOf = (mark: string) => FORMS[mark] ?? { className: statusDot(mark) };

export const MarkLegend = ({ marks, className }: { marks: readonly string[]; className?: string }) => (
  <ul className={cn('flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-900', className)}>
    {marks.map((mark) => {
      const { className: form, backgroundImage } = formOf(mark);
      return (
        <li key={mark} className="flex items-center gap-2">
          <span aria-hidden="true" className={cn('size-3 shrink-0 rounded-xs', form)} style={{ backgroundImage }} />
          {markLabel(mark)}
        </li>
      );
    })}
  </ul>
);

/** The square that the Tab key stops at. */
const StopContext = createContext<number | undefined>(undefined);

interface JobFieldProps {
  /** All jobs with a square in it, in their order. */
  jobs: readonly JobInTask[];
  children: ReactNode;
  className?: string;
}

/** The part of a panel that has squares. There can be a thousand, so they share one stop of the Tab key, and the arrow keys go on from there: left and right to the next job, up and down to the next group. */
export function JobField({ jobs, children, className }: JobFieldProps) {
  const { peekJob } = useOverview();
  const field = useRef<HTMLDivElement>(null);
  const byId = useMemo(() => new Map(jobs.map((one) => [one.job.id, one])), [jobs]);
  const [stop, setStop] = useState<number | null>(null);
  const [tip, setTip] = useState<Tip | null>(null);
  const squareOf = (target: EventTarget) => (target as Element).closest<HTMLElement>('[data-job]');

  const show = (target: EventTarget) => {
    const square = squareOf(target);
    const one = square && byId.get(Number(square.dataset.job));
    if (!one) return setTip(null);
    setTip({
      ...tipAbove(square, field.current!),
      words: (
        <>
          <p className="font-semibold [overflow-wrap:anywhere]">{jobTitle(one.job.id, one.task.name)}</p>
          <p>{jobDetail(one.job)}</p>
        </>
      ),
    });
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const square = squareOf(event.target);
    if (!square || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const squares = [...field.current!.querySelectorAll<HTMLElement>('[data-job]')];
    const firsts = squares.filter((each) => !each.previousElementSibling);
    const at = squares.indexOf(square);
    const group = firsts.findIndex((each) => each.parentElement === square.parentElement);
    const next = { ArrowRight: squares[at + 1], ArrowLeft: squares[at - 1], ArrowDown: firsts[group + 1], ArrowUp: firsts[group - 1], Home: squares[0], End: squares[squares.length - 1] }[event.key];
    if (!next) return;
    event.preventDefault();
    next.focus();
  };

  return (
    <StopContext value={stop !== null && byId.has(stop) ? stop : jobs[0]?.job.id}>
      <div
        ref={field}
        className={cn('relative', className)}
        onPointerOver={(event) => show(event.target)}
        onPointerLeave={() => setTip(null)}
        onFocus={(event) => {
          const square = squareOf(event.target);
          if (square) setStop(Number(square.dataset.job));
          show(event.target);
        }}
        onBlur={() => setTip(null)}
        onKeyDown={onKeyDown}
        onClick={(event) => {
          const square = squareOf(event.target);
          if (square) peekJob(Number(square.dataset.job));
        }}
      >
        {children}
        {tip && (
          <MarkTip x={tip.x} bottom={tip.bottom}>
            {tip.words}
          </MarkTip>
        )}
      </div>
    </StopContext>
  );
}

/** The squares of one group, inside of a `JobField`. They get smaller when there are many. */
export function JobSquares({ jobs, label, className }: { jobs: readonly JobInTask[]; label: string; className?: string }) {
  const stop = useContext(StopContext);
  const [size, gap] = squareSize(jobs.length);
  return (
    <span role="group" aria-label={label} className={cn('flex flex-wrap', className)} style={{ gap }}>
      {jobs.map(({ job, task }) => {
        const { className: form, backgroundImage } = formOf(markOf(job));
        return (
          <button
            key={job.id}
            type="button"
            data-job={job.id}
            tabIndex={job.id === stop ? 0 : -1}
            aria-label={`${jobTitle(job.id, task.name)}: ${jobDetail(job)}`}
            style={{ width: size, height: size, backgroundImage }}
            className={cn('shrink-0 rounded-xs hover:outline-2 hover:outline-offset-1 hover:outline-tint focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-600', form)}
          />
        );
      })}
    </span>
  );
}
