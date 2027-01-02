/** The history with its tabs. It scrolls by itself and reads on when its end comes near. */

import { PanelError } from '@/components/home/parts';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/button';
import { tabClass } from '@/components/ui/tab-class';
import { historyQuery, type HistoryEntry, type HistoryKind } from '@/lib/history-client';
import { byDayOf, placeOf, sentenceOf, sentenceText } from '@/lib/overview-work';
import { cn } from '@/lib/utils';
import { useOverview } from '../actions';
import { Found } from './WorkParts';
import { PADDED } from './work-parts';

const YOURS = { name: 'Yours', filter: { mine: true } };
const TABS: { name: string; filter: { kind?: HistoryKind; mine?: boolean } }[] = [
  { name: 'Everything', filter: {} },
  { name: 'Tasks and jobs', filter: { kind: 'work' } },
  { name: 'Annotations', filter: { kind: 'annotations' } },
  { name: 'Data and labels', filter: { kind: 'data' } },
];

const ENTRY = 'grid grid-cols-[40px_24px_minmax(0,1fr)] gap-x-3 px-4 py-1.5 sm:px-6';
/** Always 24 hours, so that the times stand below each other in a narrow column. */
const timeOf = (moment: string) => new Date(moment).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

function Thing({ entry, projectId, children }: { entry: HistoryEntry; projectId: string; children: ReactNode }) {
  const { peekJob } = useOverview();
  const place = placeOf(entry);
  const link = 'text-left font-medium text-brand-700 hover:underline';
  if (!place) return <span className="font-medium">{children}</span>;
  if (place.to === 'job') {
    return (
      <button type="button" onClick={() => peekJob(place.id)} className={cn(link, 'inline')}>
        {children}
      </button>
    );
  }
  return place.to === 'task' ? (
    <Link to="/dashboard/projects/$projectId/tasks/$taskId" params={{ projectId, taskId: String(place.id) }} className={link}>
      {children}
    </Link>
  ) : (
    <Link to="/dashboard/projects/$projectId" params={{ projectId }} search={place.search} className={link}>
      {children}
    </Link>
  );
}

function Entry({ entry, projectId }: { entry: HistoryEntry; projectId: string }) {
  const sentence = sentenceOf(entry);
  const { actor, before, thing, after } = sentence;
  return (
    <li className={cn(ENTRY, 'hover:bg-band')}>
      <time dateTime={entry.at} title={new Date(entry.at).toLocaleString()} className="type-figure pt-1 text-gray-600">
        {timeOf(entry.at)}
      </time>
      <Avatar name={actor} />
      <p title={sentenceText(sentence)} className="line-clamp-4 self-center text-sm text-gray-900 [overflow-wrap:anywhere]">
        <span className="font-semibold">{actor}</span> {before}
        {thing && (
          <>
            {' '}
            <Thing entry={entry} projectId={projectId}>
              {thing}
            </Thing>
          </>
        )}
        {after}
      </p>
    </li>
  );
}

const Skeleton = () => (
  <div role="status" aria-label="Loading" className="pt-3">
    {Array.from({ length: 8 }, (_, index) => (
      <div key={index} className={ENTRY}>
        <div className="skeleton my-1 h-4" />
        <div className="skeleton size-6 rounded-full" />
        <div className="skeleton my-1 h-4 max-w-96" />
      </div>
    ))}
  </div>
);

export function HistoryList({ projectId, hasYours, className }: { projectId: number; hasYours: boolean; /** Of the part that scrolls: how high it gets. */ className?: string }) {
  const id = useId();
  const tabs = hasYours ? [YOURS, ...TABS] : TABS;
  const [chosen, setChosen] = useState(tabs[0].name);
  const tab = tabs.find(({ name }) => name === chosen) ?? tabs[0];
  const query = useInfiniteQuery(historyQuery(projectId, tab.filter));
  const { data, hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = query;
  const scroller = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  // After a failure it waits for the button, or it would ask again and again
  const readsOn = hasNextPage && !isFetchingNextPage && !isFetchNextPageError;

  useEffect(() => {
    if (!readsOn) return;
    const observer = new IntersectionObserver(([{ isIntersecting }]) => isIntersecting && void fetchNextPage(), { root: scroller.current, rootMargin: '0px 0px 200px 0px' });
    observer.observe(end.current!);
    return () => observer.disconnect();
  }, [readsOn, fetchNextPage]);

  const choose = (name: string) => {
    setChosen(name);
    scroller.current?.scrollTo(0, 0);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const at = tabs.indexOf(tab);
    const to = { ArrowRight: (at + 1) % tabs.length, ArrowLeft: (at - 1 + tabs.length) % tabs.length, Home: 0, End: tabs.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    choose(tabs[to].name);
    event.currentTarget.querySelectorAll<HTMLElement>('[role=tab]')[to].focus();
  };

  // An entry that moved on while pages were read would be there twice
  const entries = data && [...new Map(data.pages.flatMap((page) => page.entries).map((entry) => [entry.id, entry])).values()];
  return (
    <>
      <div role="tablist" aria-label="History" onKeyDown={onKeyDown} className="flex h-10 shrink-0 gap-5 overflow-x-auto border-b border-rule px-4 [scrollbar-width:none] sm:px-6 [&::-webkit-scrollbar]:hidden">
        {tabs.map(({ name }) => (
          <button key={name} type="button" role="tab" aria-selected={name === tab.name} aria-controls={id} tabIndex={name === tab.name ? 0 : -1} onClick={() => choose(name)} className={tabClass(name === tab.name)}>
            {name}
          </button>
        ))}
      </div>
      <div ref={scroller} id={id} role="tabpanel" aria-label={tab.name} tabIndex={0} className={cn('relative overflow-y-auto pb-2 focus-visible:-outline-offset-2', className)}>
        {!entries && query.error ? (
          <PanelError title="Could not load the history" query={query} />
        ) : !entries ? (
          <Skeleton />
        ) : entries.length === 0 ? (
          <Found className={PADDED} detail={`What ${tab.filter.mine ? 'you do' : 'people do'} in this project is recorded from now on.`}>
            Nothing is recorded yet
          </Found>
        ) : (
          byDayOf(entries, new Date(query.dataUpdatedAt)).map((day) => (
            <section key={day.title} aria-label={day.title}>
              <h4 className="px-4 pb-1 pt-3 text-xs font-medium text-gray-600 sm:px-6">{day.title}</h4>
              <ul>
                {day.entries.map((entry) => (
                  <Entry key={entry.id} entry={entry} projectId={String(projectId)} />
                ))}
              </ul>
            </section>
          ))
        )}
        {isFetchNextPageError && (
          <p role="alert" className="flex items-center gap-4 px-4 py-2 text-sm text-gray-900 sm:px-6">
            Could not load what was before.
            <Button variant="outline" size="sm" onClick={() => void fetchNextPage()}>
              Try again
            </Button>
          </p>
        )}
        {isFetchingNextPage && (
          <p role="status" className="px-4 py-2 text-xs text-gray-600 sm:px-6">
            Loading more
          </p>
        )}
        <div ref={end} />
      </div>
    </>
  );
}
