/** The jobs of the user besides the next one: what is to do and what is to review, five at first. */

import { Link } from '@tanstack/react-router';
import { useDeferredValue, useRef, useState, type KeyboardEvent } from 'react';
import { ProjectShape } from '@/components/projects/ProjectShape';
import { buttonVariants } from '@/components/ui/button-variants';
import { PanelStrip } from '@/components/ui/Panel';
import { ProgressLine } from '@/components/ui/ProgressBar';
import { SearchField } from '@/components/ui/SearchField';
import { StatusDot } from '@/components/ui/StatusDot';
import { tabClass } from '@/components/ui/tab-class';
import { daysWaited, findJobs, jobName, nextStep, waitedText, type WorkItem } from '@/lib/my-work';
import { isReturned } from '@/lib/status';
import { cn } from '@/lib/utils';
import { reviewPlace, workPlace } from './home';

const JOB_ROWS = 5;

export interface JobsTab {
  id: 'todo' | 'review';
  title: string;
  /** In their order, without the job that is next. */
  items: WorkItem[];
  /** Of all, with the one that is next. */
  count: number;
  hasMore: boolean;
}

const rowClass = 'grid grid-cols-[36px_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-4 py-2.5 sm:px-6 @min-[640px]:h-full @min-[640px]:min-h-[70px] @min-[640px]:grid-cols-[36px_minmax(0,1fr)_108px_160px_96px]';

function JobRow({ item, isReview, now }: { item: WorkItem; isReview: boolean; now: Date }) {
  const { job, task, project } = item;
  const isBack = isReturned(job);
  const name = `${project.name}, ${task.name}`;
  const person = isReview && (job.assignee?.full_name || job.assignee?.username);
  const detail = [jobName(job), person, waitedText(daysWaited(job, now))].filter(Boolean).join(', ') + (isBack ? `: “${job.rejection_reason}”` : '');
  return (
    <Link {...(isReview ? reviewPlace(item) : workPlace(item))} className={cn(rowClass, 'group hover:bg-band focus-visible:-outline-offset-2')}>
      <ProjectShape id={project.id} className="size-9" />
      <span className="min-w-0">
        <span title={name} className="type-name block truncate text-gray-900">
          {name}
        </span>
        <span title={detail} className={cn('block text-xs text-gray-600', isBack ? 'line-clamp-3 @min-[640px]:line-clamp-2' : 'truncate')}>
          {detail}
        </span>
      </span>
      <span className="col-span-2 col-start-2 flex items-center gap-4 @min-[640px]:contents">
        <StatusDot status={isBack ? 'rejected' : job.status} className="w-27 shrink-0" />
        <ProgressLine done={job.annotated_images} total={job.total_images} className="flex-1" />
      </span>
      <span className={cn(buttonVariants({ variant: 'open', size: 'sm' }), 'col-start-3 row-start-1 min-w-22 group-hover:bg-brand-50 @min-[640px]:col-start-5')}>{isReview ? 'Review' : nextStep(job)}</span>
    </Link>
  );
}

export function JobsSkeleton({ className }: { className?: string }) {
  return (
    <div role="status" aria-label="Loading" className={cn('flex min-w-0 flex-col bg-white', className)}>
      <PanelStrip>
        <div className="skeleton h-4 w-20" />
      </PanelStrip>
      {Array.from({ length: JOB_ROWS }, (_, index) => (
        <div key={index} className="flex h-[97px] items-center gap-4 border-b border-rule px-4 last:border-b-0 sm:px-6 xl:h-auto xl:min-h-[70px] xl:flex-1">
          <div className="skeleton size-9 shrink-0" />
          <div className="flex-1 space-y-2">
            <div className="skeleton h-4 w-48 max-w-full" />
            <div className="skeleton h-3 w-32 max-w-full" />
          </div>
          <div className="skeleton h-9 w-24" />
        </div>
      ))}
    </div>
  );
}

/** `tabs` are the kinds of which there is at least one. With only one kind, its name takes the place of the tabs. */
export function JobsPanel({ tabs, now, className }: { tabs: JobsTab[]; now: Date; className?: string }) {
  const [chosen, setChosen] = useState<JobsTab['id'] | null>(null);
  const [showsAll, setShowsAll] = useState(false);
  const [text, setText] = useState('');
  const query = useDeferredValue(text);
  const list = useRef<HTMLDivElement>(null);
  const tab = tabs.find(({ id }) => id === chosen) ?? tabs.find(({ items }) => items.length > 0) ?? tabs[0];
  const { items } = tab;
  const canShowMore = items.length > JOB_ROWS;
  const isLong = showsAll && canShowMore;
  const found = isLong ? findJobs(items, query) : items.slice(0, JOB_ROWS);
  const hasTabs = tabs.length > 1;
  const countOf = ({ count, hasMore }: JobsTab) => `${count.toLocaleString()}${hasMore ? '+' : ''}`;

  const choose = (id: JobsTab['id']) => {
    setChosen(id);
    setText('');
    list.current?.scrollTo(0, 0);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const at = tabs.indexOf(tab);
    const to = { ArrowRight: (at + 1) % tabs.length, ArrowLeft: (at - 1 + tabs.length) % tabs.length, Home: 0, End: tabs.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    choose(tabs[to].id);
    event.currentTarget.querySelectorAll<HTMLElement>('[role=tab]')[to].focus();
  };

  return (
    <section aria-label="Your jobs" className={cn('flex min-w-0 flex-col bg-white', className)}>
      <PanelStrip>
        {hasTabs ? (
          <div role="tablist" aria-label="Your jobs" onKeyDown={onKeyDown} className="-mb-px flex h-10 gap-5">
            {tabs.map((each) => (
              <button key={each.id} type="button" role="tab" id={`jobs-tab-${each.id}`} aria-selected={each === tab} aria-controls="jobs-list" tabIndex={each === tab ? 0 : -1} onClick={() => choose(each.id)} className={tabClass(each === tab)}>
                {each.title} <span className="type-figure text-gray-600">{countOf(each)}</span>
              </button>
            ))}
          </div>
        ) : (
          <h2 className="type-column text-gray-600">
            {tab.title} {countOf(tab)}
          </h2>
        )}
        {canShowMore && (
          <button
            type="button"
            aria-expanded={showsAll}
            onClick={() => {
              setShowsAll(!showsAll);
              setText('');
            }}
            className="ml-auto text-sm font-medium text-brand-700 hover:underline"
          >
            {showsAll ? 'Show fewer' : 'Show all'}
          </button>
        )}
      </PanelStrip>
      {isLong && (
        <div className="border-b border-rule px-4 py-3 sm:px-6">
          <SearchField label="Find a job" value={text} onChange={setText} className="block w-full sm:w-72" />
        </div>
      )}
      {/* All of them scroll by themselves on a wide window, so that the charts below stay within reach */}
      <div ref={list} {...(hasTabs && { role: 'tabpanel', id: 'jobs-list', 'aria-labelledby': `jobs-tab-${tab.id}` })} className={cn('@container flex-1', isLong && 'lg:h-[568px] lg:flex-none lg:overflow-y-auto')}>
        {found.length > 0 ? (
          // The last line lies on the one between the panels, or closes the list where the panel is taller
          <ul className={cn(!isLong && '@min-[640px]:flex @min-[640px]:h-full @min-[640px]:flex-col')}>
            {found.map((item) => (
              <li key={item.job.id} className={cn('border-b border-rule last:-mb-px', !isLong && '@min-[640px]:max-h-[76px] @min-[640px]:flex-1')}>
                <JobRow item={item} isReview={tab.id === 'review'} now={now} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-4 py-5 text-sm text-gray-600 sm:px-6">{isLong ? 'No job has these words.' : tab.id === 'review' ? 'No other job waits for your review.' : 'Your only open job is the next one.'}</p>
        )}
        {isLong && tab.hasMore && !query && <p className="border-t border-rule px-4 py-3 text-xs text-gray-600 sm:px-6">Home lists {tab.count.toLocaleString()} jobs at most. The others are in their tasks.</p>}
      </div>
    </section>
  );
}
