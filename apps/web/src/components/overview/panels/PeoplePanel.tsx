/** Who works in the project: now, last, and how much in the last two weeks. For maintainers. */

import { PanelError } from '@/components/home/parts';
import { useQuery } from '@tanstack/react-query';
import { Avatar } from '@/components/ui/Avatar';
import { formatRelativeTime, plural } from '@/lib/format';
import { peopleQuery, type PersonAtWork } from '@/lib/overview-client';
import { dayAndMonth, jobTitle, lastDayOf, lastWeek, peopleFinding, peopleInOrder } from '@/lib/overview-work';
import { cn } from '@/lib/utils';
import { useOverview } from '../actions';
import type { PanelProps } from '../panel';
import { DayBars, Found, MoreButton, StripLink } from './WorkParts';
import { PADDED, ROW, useSome } from './work-parts';

const PEOPLE = 6;
const BARS = 24;
const COLUMNS = 'relative grid min-h-[53px] items-center gap-x-3 py-2 grid-cols-[28px_minmax(0,1fr)_72px_auto] @min-[480px]:grid-cols-[28px_minmax(0,1fr)_112px_auto] @min-[480px]:gap-x-4 @min-[800px]:grid-cols-[28px_minmax(0,1fr)_240px_auto]';

export const PeopleEnd = ({ project }: PanelProps) => (
  <StripLink to="/dashboard/projects/$projectId" params={{ projectId: String(project.id) }} search={{ tab: 'configuration', part: 'members' }}>
    Members
  </StripLink>
);

function Person({ person, top, today }: { person: PersonAtWork; top: number; today: Date }) {
  const { peekJob } = useOverview();
  const { name, is_me, is_now, last_at, last_job, days } = person;
    const dayOf = (index: number) => dayAndMonth(new Date(today.getFullYear(), today.getMonth(), today.getDate() - (days.length - 1 - index)), today, 'short');
  // What was drawn before the history began has a day, but no job and no time
  const lastDay = lastDayOf(person);
  const when = is_now ? 'now' : last_at ? formatRelativeTime(last_at) : lastDay === days.length - 1 ? 'Drew today' : lastDay >= 0 && `Drew on ${dayOf(lastDay)}`;
  const job = last_job && jobTitle(last_job.id, last_job.task_name);
  const objects = lastWeek(days);
  return (
    <li className={cn(ROW, COLUMNS)}>
      <span className="relative">
        <Avatar name={name} className="size-7 text-[11px]" />
        {is_now && <span aria-hidden="true" className="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full border-2 border-[hsl(var(--background))] bg-success-600" />}
      </span>
      <span className="min-w-0">
        <span title={name} className="type-name block truncate text-gray-900">
          {name}
          {is_me && ' (you)'}
        </span>
        <span className="flex text-xs text-gray-600">
          {job && (
            <button type="button" title={job} aria-label={`Peek at ${job}`} onClick={() => peekJob(last_job.id)} className="truncate hover:text-gray-900 hover:underline">
              {job}
            </button>
          )}
          <span className="shrink-0 whitespace-pre">{when ? `${job ? ', ' : ''}${when}` : 'No recent work'}</span>
        </span>
      </span>
      <DayBars counts={days} top={top} height={BARS} words={(index) => `${dayOf(index)}: ${plural(days[index], 'object')}`} className="border-b border-rule" />
      <span title="Objects in the last 7 days" className="type-figure min-w-9 text-right text-gray-900">
        {objects.toLocaleString()}
        <span className="sr-only"> objects in the last 7 days</span>
      </span>
    </li>
  );
}

export function PeoplePanel({ project }: PanelProps) {
  const query = useQuery(peopleQuery(project.id));
  const people = query.data && peopleInOrder(query.data.people);
  const { some, more } = useSome(people ?? [], PEOPLE);
  if (!people && query.error) return <PanelError title="Could not load who is working" query={query} />;
  if (!people) {
    return (
      <div role="status" aria-label="Loading" className="pt-4 sm:pt-5">
        <div className="skeleton mx-4 h-[26px] w-64 sm:mx-6" />
        <div className="skeleton mx-4 mb-2 mt-1.5 h-4 w-72 max-w-[80%] sm:mx-6" />
        {Array.from({ length: 5 }, (_, index) => (
          <div key={index} className={cn(ROW, 'flex h-[53px] items-center gap-4')}>
            <div className="skeleton size-7 rounded-full" />
            <div className="skeleton h-4 w-32" />
            <div className="skeleton ml-auto h-6 w-28" />
          </div>
        ))}
      </div>
    );
  }
  const top = Math.max(1, ...people.flatMap(({ days }) => days));
  const isQuiet = people.every(({ last_at, days }) => !last_at && days.every((count) => count === 0));
  if (isQuiet) return <Found className={PADDED} detail="From now on everybody who annotates is here, with what they did.">Nobody has annotated lately</Found>;
  return (
    <div className="@container pt-4 sm:pt-5">
      <Found className="px-4 pb-1.5 sm:px-6" detail="Objects by day, and how many in the last 7 days.">{peopleFinding(people)}</Found>
      <ul>
        {some.map((person) => (
          <Person key={person.id} person={person} top={top} today={new Date(query.dataUpdatedAt)} />
        ))}
      </ul>
      <MoreButton {...more} noun="person" many="people" className="border-t border-rule px-4 py-2.5 sm:px-6" />
    </div>
  );
}
