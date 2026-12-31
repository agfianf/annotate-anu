/** How many annotations were made on each day, by the user and by everybody else in their projects. */

import { useState } from 'react';
import { Panel } from '@/components/ui/Panel';
import { ACTIVITY_WEEKS } from '@/lib/activity';
import { plural } from '@/lib/format';
import { axisSteps, dateOf, weekFinding, type DayCount } from '@/lib/home-figures';
import { cn } from '@/lib/utils';
import { Finding, MarkTip, PanelError, type Failed } from './parts';

const HEIGHT = 168;
const YOU = 'bg-brand-500 dark:bg-(--brand-edge)';
const OTHERS = 'bg-others';

const shortDate = (date: string) => dateOf(date).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

function Plot({ days }: { days: DayCount[] }) {
  const [shown, setShown] = useState<number | null>(null);
  const steps = axisSteps(Math.max(...days.map(({ mine, others }) => mine + others)));
  const top = steps[steps.length - 1];
  const height = (count: number) => (count > 0 ? Math.max(2, (count / top) * HEIGHT) : 0);
  const day = shown === null ? undefined : days[shown];
  const weeks = Array.from({ length: Math.ceil(days.length / 7) }, (_, week) => days.slice(week * 7, week * 7 + 7));
  const sum = (part: DayCount[], who: 'mine' | 'others') => part.reduce((count, each) => count + each[who], 0).toLocaleString();

  return (
    <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 pt-1">
      <div aria-hidden="true" className="type-figure relative min-w-8 text-right text-gray-600">
        {/* Keeps the room for the widest number, the others stand on top of it */}
        <span className="invisible">{top.toLocaleString()}</span>
        {steps.map((step) => (
          <span key={step} className="absolute right-0 translate-y-1/2" style={{ bottom: (step / top) * HEIGHT }}>
            {step.toLocaleString()}
          </span>
        ))}
      </div>
      <div className="dotted-paper relative border-b border-gray-600" onPointerLeave={() => setShown(null)}>
        <div aria-hidden="true" className="flex items-end" style={{ height: HEIGHT }}>
          {days.map(({ date, mine, others }, index) => (
            <div key={date} onPointerEnter={() => setShown(index)} className={cn('flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-0.5', shown === index && 'bg-brand-500/10')}>
              {others > 0 && <span className={cn('w-3/4 shrink rounded-t-xs', OTHERS)} style={{ height: height(others) }} />}
              {mine > 0 && <span className={cn('w-3/4 shrink-0', others === 0 && 'rounded-t-xs', YOU)} style={{ height: height(mine) }} />}
            </div>
          ))}
        </div>
        {day && shown !== null && (
          <MarkTip x={(shown + 0.5) / days.length} bottom={Math.min(height(day.mine + day.others), HEIGHT - 32) + 8}>
            {shortDate(day.date)}: you {day.mine.toLocaleString()}, others {day.others.toLocaleString()}
          </MarkTip>
        )}
        {/* Around the table, because a table does not shrink to one pixel: its rows would make the page longer */}
        <div className="sr-only">
          <table>
            <caption>Annotations per week</caption>
            <thead>
              <tr>
                <th scope="col">Week from</th>
                <th scope="col">You</th>
                <th scope="col">Others</th>
              </tr>
            </thead>
            <tbody>
              {weeks.map((week) => (
                <tr key={week[0].date}>
                  <th scope="row">{shortDate(week[0].date)}</th>
                  <td>{sum(week, 'mine')}</td>
                  <td>{sum(week, 'others')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div aria-hidden="true" className="type-figure relative col-start-2 h-[22px] pt-1.5 text-gray-600">
        {days.map(({ date }, index) =>
          index % 14 === 0 ? (
            <span key={date} className="absolute whitespace-nowrap" style={{ left: `${(100 * index) / days.length}%` }}>
              {shortDate(date)}
            </span>
          ) : null
        )}
      </div>
    </div>
  );
}

export function ActivityPanel({ days, failed, className }: { /** Missing while they load. */ days: DayCount[] | undefined; failed?: Failed; className?: string }) {
  const isEmpty = !!days && days.every(({ mine, others }) => mine + others === 0);
  return (
    <Panel id="activity-heading" title="Annotations per day" className={className} isPadded={!failed} end={<span className="type-figure text-gray-600">{plural(ACTIVITY_WEEKS, 'week')}</span>}>
      {failed ? (
        <PanelError title="Could not load the annotations per day" query={failed} />
      ) : !days ? (
        <div role="status" aria-label="Loading">
          <div className="skeleton mb-4 h-6 w-80 max-w-full" />
          <div className="skeleton" style={{ height: HEIGHT + 27 }} />
        </div>
      ) : isEmpty ? (
        <h3 className="type-finding text-gray-900">Nobody has made an annotation in the last {plural(ACTIVITY_WEEKS, 'week')}</h3>
      ) : (
        <>
          <Finding
            legend={[
              { label: 'You', mark: YOU },
              { label: 'Others', mark: OTHERS },
            ]}
          >
            {weekFinding(days)}
          </Finding>
          <Plot days={days} />
        </>
      )}
    </Panel>
  );
}
