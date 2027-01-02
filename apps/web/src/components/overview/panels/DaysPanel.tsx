/** How many objects were drawn on each of the last 14 days, by everybody or by the user. */

import { PanelError } from '@/components/home/parts';
import { useQuery } from '@tanstack/react-query';
import { plural } from '@/lib/format';
import { axisSteps, dateOf } from '@/lib/home-figures';
import { objectsByDayQuery } from '@/lib/overview-client';
import { dayAndMonth, daysFinding } from '@/lib/overview-work';
import type { PanelProps } from '../panel';
import { Axis, DayBars, Found } from './WorkParts';
import { PADDED } from './work-parts';

const HEIGHT = 132;

function Days({ project, isMine }: PanelProps & { isMine: boolean }) {
  const query = useQuery(objectsByDayQuery(project.id));
  if (!query.data && query.error) return <PanelError title="Could not load the objects by day" query={query} />;
  if (!query.data) {
    return (
      <div role="status" aria-label="Loading" className={PADDED}>
        <div className="skeleton mb-4 h-[26px] w-80 max-w-full" />
        <div className="skeleton" style={{ height: HEIGHT + 23 }} />
      </div>
    );
  }
  const { days, mine, all } = query.data;
  const counts = isMine ? mine : all;
  const finding = <Found>{daysFinding(counts, isMine)}</Found>;
  if (counts.every((count) => count === 0)) return <div className={PADDED}>{finding}</div>;
  const today = dateOf(days[days.length - 1]);
  const name = (day: string) => dayAndMonth(dateOf(day), today, 'short');
  const steps = axisSteps(Math.max(...counts));
  return (
    <div className={PADDED}>
      {finding}
      <div className="mt-4 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2">
        <Axis steps={steps} height={HEIGHT} />
        <div className="dotted-paper relative border-b border-gray-600">
          <DayBars counts={counts} top={steps[steps.length - 1]} height={HEIGHT} words={(index) => `${name(days[index])}: ${plural(counts[index], 'object')}`} />
          <ul className="sr-only">
            {days.map((day, index) => (
              <li key={day}>
                {name(day)}: {plural(counts[index], 'object')}
              </li>
            ))}
          </ul>
        </div>
        <div aria-hidden="true" className="type-figure col-start-2 flex justify-between pt-1.5 text-gray-600">
          <span>{name(days[0])}</span>
          <span>{name(days[days.length - 1])}</span>
        </div>
      </div>
    </div>
  );
}

export const DaysPanel = (props: PanelProps) => <Days {...props} isMine={false} />;
export const MyDaysPanel = (props: PanelProps) => <Days {...props} isMine />;
